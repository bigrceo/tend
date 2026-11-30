// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId} from "v4-core/src/types/PoolId.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {SwapParams, ModifyLiquidityParams} from "v4-core/src/types/PoolOperation.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {SqrtPriceMath} from "v4-core/src/libraries/SqrtPriceMath.sol";
import {FullMath} from "v4-core/src/libraries/FullMath.sol";
import {FixedPoint96} from "v4-core/src/libraries/FixedPoint96.sol";

/// @title TendVault — automated liquidity for one Uniswap v4 pool on Elysium.
/// Users deposit both tokens (or one) and get shares. The vault owns a single v4 position.
/// The keeper (the Tend agent) recenters the range when price leaves it, compounding the fees.
/// The keeper can only move liquidity inside this pool: it never receives user funds.
/// Withdrawals are in kind and pro-rata, so they do not depend on any price.
/// The HYPE hedge runs on Hyperliquid with the keeper's own margin; it is not in this contract.
contract TendVault is ERC20, ReentrancyGuard, Ownable, IUnlockCallback {
    using SafeERC20 for IERC20;
    using StateLibrary for IPoolManager;

    IPoolManager public immutable pm;
    IERC20 public immutable token0;
    IERC20 public immutable token1;
    uint24 public immutable fee;
    int24 public immutable tickSpacing;
    address public immutable hooks;
    bytes32 public immutable poolId;

    address public keeper;
    address public treasury;
    uint256 public feeBps = 1000;     // share of collected swap fees kept by the protocol (10 %)
    uint256 public maxDevBps = 200;   // deposits/rebalances revert if spot moved >2 % from the keeper reference
    uint160 public refSqrtPrice;      // keeper reference price (anti-sandwich)
    uint256 public maxTvl0;           // deposit cap, valued in token0 units (0 = no cap)

    int24 public tickLower;
    int24 public tickUpper;
    uint128 public liquidity;
    uint256 public rebalances;

    enum Op { Rebalance, Withdraw }

    event Deposit(address indexed user, uint256 a0, uint256 a1, uint256 shares);
    event Withdraw(address indexed user, uint256 shares, uint256 a0, uint256 a1);
    event Rebalance(int24 tickLower, int24 tickUpper, int24 tick, uint128 liquidity, uint256 fees0, uint256 fees1);
    event RefPrice(uint160 sqrtPriceX96);

    error NotKeeper(); error NotPool(); error Zero(); error Slippage(); error PriceMoved(); error BadRange(); error Cap(); error BadParam();

    modifier onlyKeeper() { if (msg.sender != keeper) revert NotKeeper(); _; }

    constructor(IPoolManager _pm, PoolKey memory key, address _keeper, address _treasury, string memory name_, string memory sym_)
        ERC20(name_, sym_) Ownable(msg.sender)
    {
        if (key.currency0.isAddressZero()) revert BadParam(); // native HYPE pools: use the WHYPE pool
        pm = _pm;
        token0 = IERC20(Currency.unwrap(key.currency0));
        token1 = IERC20(Currency.unwrap(key.currency1));
        fee = key.fee; tickSpacing = key.tickSpacing; hooks = address(key.hooks);
        poolId = PoolId.unwrap(key.toId());
        keeper = _keeper; treasury = _treasury;
        (refSqrtPrice,,,) = _pm.getSlot0(key.toId());
    }

    function decimals() public view override returns (uint8) { return 18; }

    function poolKey() public view returns (PoolKey memory) {
        return PoolKey(Currency.wrap(address(token0)), Currency.wrap(address(token1)), fee, tickSpacing, IHooks(hooks));
    }

    // ---------------- views ----------------
    function spot() public view returns (uint160 sqrtP, int24 tick) {
        (sqrtP, tick,,) = pm.getSlot0(PoolId.wrap(poolId));
    }

    /// Token amounts in the position at the current price (uncollected fees excluded).
    function positionAmounts() public view returns (uint256 a0, uint256 a1) {
        if (liquidity == 0) return (0, 0);
        (uint160 p,) = spot();
        (a0, a1) = amountsForLiquidity(p, TickMath.getSqrtPriceAtTick(tickLower), TickMath.getSqrtPriceAtTick(tickUpper), liquidity);
    }

    function totalAmounts() public view returns (uint256 a0, uint256 a1) {
        (a0, a1) = positionAmounts();
        a0 += token0.balanceOf(address(this));
        a1 += token1.balanceOf(address(this));
    }

    /// Value in token0 units at a given sqrt price.
    function value0(uint256 a0, uint256 a1, uint160 p) public pure returns (uint256) {
        // price = token1 per token0 = p^2 / 2^192  ->  a1 in token0 = a1 * 2^192 / p^2
        return a0 + FullMath.mulDiv(FullMath.mulDiv(a1, FixedPoint96.Q96, p), FixedPoint96.Q96, p);
    }

    function inRange() external view returns (bool) {
        (, int24 t) = spot();
        return liquidity > 0 && t >= tickLower && t < tickUpper;
    }

    // ---------------- users ----------------
    function deposit(uint256 a0, uint256 a1, uint256 minShares) external nonReentrant returns (uint256 shares) {
        if (a0 == 0 && a1 == 0) revert Zero();
        (uint160 p,) = spot();
        _checkPrice(p);
        (uint256 t0, uint256 t1) = totalAmounts();
        uint256 tv = value0(t0, t1, p);
        uint256 dv = value0(a0, a1, p);
        if (maxTvl0 != 0 && tv + dv > maxTvl0) revert Cap();
        uint256 s = totalSupply();
        shares = s == 0 || tv == 0 ? dv * 1e6 : FullMath.mulDiv(dv, s, tv);
        if (shares == 0 || shares < minShares) revert Slippage();
        if (a0 > 0) token0.safeTransferFrom(msg.sender, address(this), a0);
        if (a1 > 0) token1.safeTransferFrom(msg.sender, address(this), a1);
        _mint(msg.sender, shares);
        emit Deposit(msg.sender, a0, a1, shares);
    }

    /// Pro-rata, in kind. Works even if the keeper disappears.
    function withdraw(uint256 shares, uint256 min0, uint256 min1) external nonReentrant returns (uint256 out0, uint256 out1) {
        uint256 s = totalSupply();
        if (shares == 0 || shares > balanceOf(msg.sender)) revert Zero();
        uint256 idle0 = token0.balanceOf(address(this));
        uint256 idle1 = token1.balanceOf(address(this));
        _burn(msg.sender, shares);
        out0 = FullMath.mulDiv(idle0, shares, s);
        out1 = FullMath.mulDiv(idle1, shares, s);
        uint128 liq = uint128(FullMath.mulDiv(liquidity, shares, s));
        if (liq > 0) {
            (uint256 r0, uint256 r1) = abi.decode(pm.unlock(abi.encode(Op.Withdraw, abi.encode(liq))), (uint256, uint256));
            out0 += r0; out1 += r1;
        }
        if (out0 < min0 || out1 < min1) revert Slippage();
        if (out0 > 0) token0.safeTransfer(msg.sender, out0);
        if (out1 > 0) token1.safeTransfer(msg.sender, out1);
        emit Withdraw(msg.sender, shares, out0, out1);
    }

    // ---------------- keeper ----------------
    function setRefPrice(uint160 sqrtP) external onlyKeeper { refSqrtPrice = sqrtP; emit RefPrice(sqrtP); }

    struct RebalanceParams {
        int24 tickLower; int24 tickUpper;
        int256 swapAmount;      // 0 = no swap; v4 sign convention (negative = exact input)
        bool zeroForOne;
        uint160 sqrtPriceLimitX96;
        uint128 minLiquidity;
    }

    /// Pull the whole position, collect fees, optionally swap to the new ratio, redeploy everything in the new range.
    function rebalance(RebalanceParams calldata r) external onlyKeeper nonReentrant {
        if (r.tickLower >= r.tickUpper || r.tickLower % tickSpacing != 0 || r.tickUpper % tickSpacing != 0
            || r.tickLower < TickMath.MIN_TICK || r.tickUpper > TickMath.MAX_TICK) revert BadRange();
        (uint160 p,) = spot();
        _checkPrice(p);
        pm.unlock(abi.encode(Op.Rebalance, abi.encode(r)));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(pm)) revert NotPool();
        (Op op, bytes memory args) = abi.decode(data, (Op, bytes));
        PoolKey memory key = poolKey();
        if (op == Op.Withdraw) {
            uint128 part = abi.decode(args, (uint128));
            (int256 d0, int256 d1, uint256 f0, uint256 f1) = _modify(key, tickLower, tickUpper, -int256(uint256(part)));
            liquidity -= part;
            _settle(key, d0, d1);
            // any modify collects the whole position's fees: they stay idle for all holders (minus the protocol cut);
            // the withdrawer gets the principal of the slice only (their idle share was already counted)
            (uint256 c0, uint256 c1) = _cut(f0, f1);
            if (c0 > 0) token0.safeTransfer(treasury, c0);
            if (c1 > 0) token1.safeTransfer(treasury, c1);
            return abi.encode(uint256(d0) - f0, uint256(d1) - f1);
        }
        RebalanceParams memory r = abi.decode(args, (RebalanceParams));
        int256 n0; int256 n1; uint256 f0; uint256 f1;
        if (liquidity > 0) {
            (n0, n1, f0, f1) = _modify(key, tickLower, tickUpper, -int256(uint256(liquidity)));
            liquidity = 0;
        }
        (uint256 c0, uint256 c1) = _cut(f0, f1);
        if (r.swapAmount != 0) {
            BalanceDelta sd = pm.swap(key, SwapParams(r.zeroForOne, r.swapAmount, r.sqrtPriceLimitX96), "");
            n0 += sd.amount0(); n1 += sd.amount1();
        }
        // available = idle balances + what the pool owes us now
        int256 avail0 = int256(token0.balanceOf(address(this))) + n0 - int256(c0);
        int256 avail1 = int256(token1.balanceOf(address(this))) + n1 - int256(c1);
        if (avail0 < 0 || avail1 < 0) revert Slippage();
        (uint160 p, int24 tick,,) = pm.getSlot0(key.toId());
        uint128 liq = liquidityForAmounts(p, TickMath.getSqrtPriceAtTick(r.tickLower), TickMath.getSqrtPriceAtTick(r.tickUpper),
            uint256(avail0) * 9999 / 10000, uint256(avail1) * 9999 / 10000);
        if (liq < r.minLiquidity) revert Slippage();
        tickLower = r.tickLower; tickUpper = r.tickUpper;
        if (liq > 0) {
            (int256 a0, int256 a1,,) = _modify(key, r.tickLower, r.tickUpper, int256(uint256(liq)));
            n0 += a0; n1 += a1;
            liquidity = liq;
        }
        _settle(key, n0, n1);
        if (c0 > 0) token0.safeTransfer(treasury, c0);
        if (c1 > 0) token1.safeTransfer(treasury, c1);
        rebalances++;
        emit Rebalance(r.tickLower, r.tickUpper, tick, liq, f0, f1);
        return "";
    }

    // ---------------- internals ----------------
    function _modify(PoolKey memory key, int24 lo, int24 hi, int256 dl) internal returns (int256 d0, int256 d1, uint256 f0, uint256 f1) {
        (BalanceDelta callerDelta, BalanceDelta feesAccrued) =
            pm.modifyLiquidity(key, ModifyLiquidityParams(lo, hi, dl, bytes32(0)), "");
        d0 = callerDelta.amount0(); d1 = callerDelta.amount1();
        f0 = feesAccrued.amount0() > 0 ? uint256(int256(feesAccrued.amount0())) : 0;
        f1 = feesAccrued.amount1() > 0 ? uint256(int256(feesAccrued.amount1())) : 0;
    }

    function _cut(uint256 f0, uint256 f1) internal view returns (uint256, uint256) {
        return (f0 * feeBps / 10_000, f1 * feeBps / 10_000);
    }

    function _settle(PoolKey memory key, int256 d0, int256 d1) internal {
        _settleOne(key.currency0, d0);
        _settleOne(key.currency1, d1);
    }

    function _settleOne(Currency c, int256 d) internal {
        if (d < 0) {
            pm.sync(c);
            IERC20(Currency.unwrap(c)).safeTransfer(address(pm), uint256(-d));
            pm.settle();
        } else if (d > 0) {
            pm.take(c, address(this), uint256(d));
        }
    }

    function _checkPrice(uint160 p) internal view {
        uint256 a = p; uint256 b = refSqrtPrice;
        uint256 diff = a > b ? a - b : b - a;
        // sqrt price moves ~half as much as price: compare against half the bound
        if (diff * 20_000 > b * maxDevBps) revert PriceMoved();
    }

    function amountsForLiquidity(uint160 p, uint160 pa, uint160 pb, uint128 liq) public pure returns (uint256 a0, uint256 a1) {
        if (p <= pa) a0 = SqrtPriceMath.getAmount0Delta(pa, pb, liq, false);
        else if (p < pb) {
            a0 = SqrtPriceMath.getAmount0Delta(p, pb, liq, false);
            a1 = SqrtPriceMath.getAmount1Delta(pa, p, liq, false);
        } else a1 = SqrtPriceMath.getAmount1Delta(pa, pb, liq, false);
    }

    function liquidityForAmounts(uint160 p, uint160 pa, uint160 pb, uint256 a0, uint256 a1) public pure returns (uint128) {
        uint256 l;
        if (p <= pa) l = _l0(pa, pb, a0);
        else if (p < pb) { uint256 l0 = _l0(p, pb, a0); uint256 l1 = _l1(pa, p, a1); l = l0 < l1 ? l0 : l1; }
        else l = _l1(pa, pb, a1);
        return l > type(uint128).max ? type(uint128).max : uint128(l);
    }
    function _l0(uint160 pa, uint160 pb, uint256 a) private pure returns (uint256) {
        return FullMath.mulDiv(a, FullMath.mulDiv(pa, pb, FixedPoint96.Q96), pb - pa);
    }
    function _l1(uint160 pa, uint160 pb, uint256 a) private pure returns (uint256) {
        return FullMath.mulDiv(a, FixedPoint96.Q96, pb - pa);
    }

    // ---------------- owner ----------------
    function setKeeper(address k) external onlyOwner { keeper = k; }
    function setTreasury(address t) external onlyOwner { treasury = t; }
    function setParams(uint256 _feeBps, uint256 _maxDevBps, uint256 _maxTvl0) external onlyOwner {
        if (_feeBps > 2000 || _maxDevBps > 1000 || _maxDevBps == 0) revert BadParam();
        feeBps = _feeBps; maxDevBps = _maxDevBps; maxTvl0 = _maxTvl0;
    }
}
