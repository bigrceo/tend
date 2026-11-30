# Tend — automated Uniswap v4 liquidity on Elysium

Vault + agent: deposit into a Uniswap v4 pool, the agent recenters the range when price leaves it, compounds fees, and hedges the HYPE side on Hyperliquid.

- Site: https://tend.qubit-web.workers.dev (Cloudflare worker `tend`, account qubit-web). Static page `public/`, API + agent `worker/index.ts` (Durable Object, alarm every 2 min).
- Pool reads: candidates from DEX Screener (v4 pools vs WHYPE / USDC / KNTQ), slot0 + liquidity via `extsload` on the PoolManager `0xe2e1…23f1`. The public Conduit RPC throttles Cloudflare IPs, so pool keys + observed LP fees are precomputed in `worker/keys.json` (`node scripts/pool-keys.mjs`) and the tick falls back to the DEX Screener price when the RPC refuses.
- Pools whose hook keeps the whole swap fee (LP fee 0 on the last swap) are excluded.
- Until the vault is live, the agent runs a $100K model position per pool on live prices (paper), with the hedge size it would hold.

## Contract
`contracts/src/TendVault.sol` — owns one v4 position; keeper can only rebalance inside the pool (remove all → optional swap → re-add), never withdraw. In-kind pro-rata withdrawals, work without the keeper. Price guard (2 % from keeper reference) on deposit and rebalance. 10 % of collected fees to treasury. Deposit cap.

Tests run on a fork of the real PoolManager (USDC/WHYPE hooked dynamic-fee pool):
```
cd contracts && mkdir -p lib && git clone --depth 1 https://github.com/Uniswap/v4-core lib/v4-core && forge install foundry-rs/forge-std OpenZeppelin/openzeppelin-contracts --no-git
forge test --fork-url https://rpc.elysium.kinetiq.xyz   # 9 passed
```
Deploy (after validation only): `KEEPER=0x.. TREASURY=0x.. forge script script/Deploy.s.sol --rpc-url elysium --broadcast --private-key $PK`

## Coin
`scripts/set-ca.sh 0x<token> '$TEND' https://<montra> [0x<vault>]` → writes wrangler vars and redeploys.

## Not done
- Vault not deployed on mainnet; keeper bot (real rebalance tx + Hyperliquid short) not written; deposit form disabled until then.
- Domain tendlp.xyz free (not bought). $TEND free on DEX Screener elysium.
- A paid RPC key (Conduit) would make every row "tick from PoolManager".
