// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import {Script} from "forge-std/Script.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {TendVault} from "../src/TendVault.sol";

/// KEEPER=0x.. TREASURY=0x.. forge script script/Deploy.s.sol --rpc-url elysium --broadcast --private-key $PK
/// Deploys the USDC/WHYPE vault (the 764K v4 pool) with a 25,000 USDC cap for the first week.
contract Deploy is Script {
    function run() external returns (TendVault v) {
        PoolKey memory k = PoolKey(Currency.wrap(0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65), Currency.wrap(0xbA876237B0F021A6c6D852d6c26E107997cC5E81), 0x800000, 10, IHooks(0xBA9D1F542E82289aA658049Aaa8C575340D43DE3));
        vm.startBroadcast();
        v = new TendVault(IPoolManager(0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1), k, vm.envAddress("KEEPER"), vm.envAddress("TREASURY"), "Tend USDC-HYPE", "tUSDC-HYPE");
        v.setParams(1000, 200, 25_000e6);
        vm.stopBroadcast();
    }
}
