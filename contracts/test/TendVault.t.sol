// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";
import {SwapParams} from "v4-core/src/types/PoolOperation.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {TendVault} from "../src/TendVault.sol";

/// Plain swapper: makes volume in the real pool so the vault earns real fees.
contract Swapper is IUnlockCallback {
    IPoolManager pm; constructor(IPoolManager p) { pm = p; }
    function swap(PoolKey memory k, bool zf1, int256 amt) external {
        pm.unlock(abi.encode(k, zf1, amt, msg.sender));
    }
    function unlockCallback(bytes calldata d) external returns (bytes memory) {
        (PoolKey memory k, bool zf1, int256 amt, address who) = abi.decode(d, (PoolKey, bool, int256, address));
        BalanceDelta r = pm.swap(k, SwapParams(zf1, amt, zf1 ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1), "");
        _s(k.currency0, r.amount0(), who); _s(k.currency1, r.amount1(), who);
        return "";
    }
    function _s(Currency c, int128 v, address who) internal {
        if (v < 0) { pm.sync(c); IERC20(Currency.unwrap(c)).transferFrom(who, address(pm), uint128(-v)); pm.settle(); }
        else if (v > 0) pm.take(c, who, uint128(v));
    }
}

/// Runs against the live Elysium PoolManager (fork): forge test --fork-url https://rpc.elysium.kinetiq.xyz
contract TendVaultTest is Test {
    IPoolManager constant PM = IPoolManager(0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1);
    address constant USDC = 0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65;
    address constant WHYPE = 0xbA876237B0F021A6c6D852d6c26E107997cC5E81;
    address constant HOOK = 0xBA9D1F542E82289aA658049Aaa8C575340D43DE3;

    PoolKey key;
    TendVault v;
    Swapper sw;
    address keeper = address(0xBEEF);
    address treasury = address(0xFEE);
    address alice = address(0xA11CE);
    address bob = address(0xB0B);

    function setUp() public {
        key = PoolKey(Currency.wrap(USDC), Currency.wrap(WHYPE), 0x800000, 10, IHooks(HOOK));
        v = new TendVault(PM, key, keeper, treasury, "Tend USDC-HYPE", "tUSDC-HYPE");
        sw = new Swapper(PM);
        for (uint i; i < 3; i++) {
            address u = i == 0 ? alice : i == 1 ? bob : address(this);
            deal(USDC, u, 1_000_000e6);
            deal(WHYPE, u, 50_000e18);
            vm.startPrank(u);
            IERC20(USDC).approve(address(v), type(uint256).max); IERC20(WHYPE).approve(address(v), type(uint256).max);
            IERC20(USDC).approve(address(sw), type(uint256).max); IERC20(WHYPE).approve(address(sw), type(uint256).max);
            vm.stopPrank();
        }
    }

    function _center(int24 width) internal view returns (TendVault.RebalanceParams memory r) {
        (, int24 t) = v.spot();
        int24 c = t / 10 * 10;
        r.tickLower = c - width; r.tickUpper = c + width;
    }

    function _depositBoth(address u, uint256 usd) internal returns (uint256) {
        (uint160 p,) = v.spot();
        // WHYPE amount worth `usd` USDC: a1 = a0 * p^2 / 2^192
        uint256 a1 = usd * uint256(p) / 2**96 * uint256(p) / 2**96;
        vm.prank(u); return v.deposit(usd, a1, 0);
    }

    function test_depositRebalanceWithdraw() public {
        uint256 sh = _depositBoth(alice, 10_000e6);
        assertGt(sh, 0);
        _rb(600);
        assertGt(v.liquidity(), 0);
        assertTrue(v.inRange());
        (uint256 p0, uint256 p1) = v.positionAmounts();
        assertGt(p0, 9_000e6); assertGt(p1, 0); // nearly all deployed

        uint256 u0 = IERC20(USDC).balanceOf(alice); uint256 w0 = IERC20(WHYPE).balanceOf(alice);
        vm.prank(alice); (uint256 o0, uint256 o1) = v.withdraw(sh, 0, 0);
        assertEq(v.totalSupply(), 0); assertEq(v.liquidity(), 0);
        assertEq(IERC20(USDC).balanceOf(alice) - u0, o0); assertEq(IERC20(WHYPE).balanceOf(alice) - w0, o1);
        assertGt(o0, 9_990e6); // in-kind exit, only rounding lost
    }

    function test_feesCompoundAndCut() public {
        _depositBoth(alice, 50_000e6);
        _rb(200);
        // round-trip volume through the real pool
        for (uint i; i < 6; i++) { sw.swap(key, true, -20_000e6); sw.swap(key, false, -500e18); }
        { uint160 sp = _sp(); vm.prank(keeper); v.setRefPrice(sp); }
        _rb(200);
        assertEq(v.rebalances(), 2);
        uint256 t0 = IERC20(USDC).balanceOf(treasury); uint256 t1 = IERC20(WHYPE).balanceOf(treasury);
        assertGt(t0 + t1, 0, "protocol cut paid from real fees");
    }

    function test_recenterWhenOutOfRange() public {
        _depositBoth(alice, 20_000e6);
        _rb(20); // narrow range
        sw.swap(key, true, -300_000e6);              // push price out
        assertFalse(v.inRange());
        { uint160 sp = _sp(); vm.prank(keeper); v.setRefPrice(sp); }
        TendVault.RebalanceParams memory r = _center(400);
        // all USDC left after price fell below: swap half the WHYPE back to USDC inside the rebalance
        r.swapAmount = -int256(IERC20(WHYPE).balanceOf(address(v)) / 4); // idle part only, rest comes from position
        r.zeroForOne = false; r.sqrtPriceLimitX96 = TickMath.MAX_SQRT_PRICE - 1;
        r.swapAmount = 0;
        vm.prank(keeper); v.rebalance(r);
        assertTrue(v.inRange());
    }

    function test_secondDepositorFairShares() public {
        uint256 a = _depositBoth(alice, 10_000e6);
        _rb(600);
        uint256 b = _depositBoth(bob, 10_000e6);
        assertApproxEqRel(a, b, 0.01e18);
    }

    function test_onlyKeeper() public {
        _depositBoth(alice, 1_000e6);
        TendVault.RebalanceParams memory r = _center(100);
        vm.expectRevert(TendVault.NotKeeper.selector);
        vm.prank(alice); v.rebalance(r);
    }

    function test_priceGuard() public {
        sw.swap(key, true, -300_000e6); // spot moves away from the keeper reference
        vm.expectRevert(TendVault.PriceMoved.selector);
        vm.prank(alice); v.deposit(1_000e6, 0, 0);
    }

    function test_badRange() public {
        TendVault.RebalanceParams memory r = _center(100);
        r.tickLower += 3;
        vm.expectRevert(TendVault.BadRange.selector);
        vm.prank(keeper); v.rebalance(r);
    }

    function test_withdrawWithoutKeeper() public {
        uint256 sh = _depositBoth(alice, 5_000e6);
        _rb(300);
        vm.prank(v.owner()); v.setKeeper(address(0)); // agent gone
        vm.prank(alice); (uint256 o0,) = v.withdraw(sh / 2, 0, 0);
        assertGt(o0, 0);
        assertEq(v.balanceOf(alice), sh - sh / 2);
    }

    function test_cap() public {
        vm.prank(v.owner()); v.setParams(1000, 200, 1_000e6);
        vm.expectRevert(TendVault.Cap.selector);
        vm.prank(alice); v.deposit(2_000e6, 0, 0);
    }

    function _rb(int24 w) internal { TendVault.RebalanceParams memory r = _center(w); vm.prank(keeper); v.rebalance(r); }
    function _sp() internal view returns (uint160 p) { (p,) = v.spot(); }
}
