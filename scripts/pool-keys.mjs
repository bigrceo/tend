// Builds worker/keys.json: PoolKey + decimals for every Uniswap v4 pool on Elysium paired with WHYPE / USDC / KNTQ.
// The public RPC rate-limits Cloudflare, so the log scan runs here once. Re-run: node scripts/pool-keys.mjs && npx wrangler deploy
import fs from "fs";
const RPC = "https://rpc.elysium.kinetiq.xyz", PM = "0xe2e105d3f7209a9da11f83ccf3e7398a753823f1";
const T = "0xdd466e674ea557f56295e2d0218a125ea4b4f0f6f3307b95f85e6110838d6438";
const Q = ["0xbA876237B0F021A6c6D852d6c26E107997cC5E81", "0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65", "0xe45a355d9e9cAd2aD85F2d03E3eE3102A036acF0"];
const rpc = async (method, params) => { for (let i = 0; i < 8; i++) { const j = await (await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json(); if (!j.error) return j.result; await new Promise(r => setTimeout(r, 1500)); } throw new Error(method); };
const hex = n => "0x" + n.toString(16);
const s24 = v => { const x = Number(v & 0xffffffn); return x >= 0x800000 ? x - 0x1000000 : x; };
const out = fs.existsSync("worker/keys.json") ? JSON.parse(fs.readFileSync("worker/keys.json")) : {};
const decs = {};
const dec = async a => a === "0x0000000000000000000000000000000000000000" ? 18 : (decs[a] ??= Number(BigInt(await rpc("eth_call", [{ to: a, data: "0x313ce567" }, "latest"]))));
const head = Number(BigInt(await rpc("eth_blockNumber", [])));
const ids = new Set();
for (const q of Q) for (const p of await (await fetch(`https://api.dexscreener.com/token-pairs/v1/elysium/${q}`)).json())
  if (p.dexId === "uniswap" && (p.labels || []).includes("v4") && (p.liquidity?.usd || 0) > 5000) ids.add(p.pairAddress.toLowerCase());
for (const id of ids) {
  if (out[id]) continue;
  for (let to = head; to > 0; to -= 4_000_000) {
    const logs = await rpc("eth_getLogs", [{ address: PM, topics: [T, id], fromBlock: hex(Math.max(0, to - 3_999_999)), toBlock: hex(to) }]);
    if (!logs.length) continue;
    const l = logs[0], w = i => BigInt("0x" + l.data.slice(2 + i * 64, 2 + (i + 1) * 64));
    const c0 = "0x" + l.topics[2].slice(26), c1 = "0x" + l.topics[3].slice(26);
    out[id] = { c0, c1, fee: Number(w(0)), spacing: s24(w(1)), hooks: "0x" + l.data.slice(2 + 128 + 24, 2 + 192), d0: await dec(c0), d1: await dec(c1) };
    console.log(id.slice(0, 10), out[id].spacing, out[id].fee); break;
  }
}
// observed LP fee from the latest Swap event (dynamic-fee pools set it per swap through their hook)
const SW = "0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f";
for (const id of Object.keys(out)) {
  for (let back = 20_000; back <= 640_000; back *= 4) {
    const logs = await rpc("eth_getLogs", [{ address: PM, topics: [SW, id], fromBlock: hex(head - back), toBlock: hex(head) }]);
    if (logs.length) { const d = logs.at(-1).data; out[id].obsFee = Number(BigInt("0x" + d.slice(2 + 64 * 5, 2 + 64 * 6))); break; }
  }
}
fs.writeFileSync("worker/keys.json", JSON.stringify(out, null, 1));
console.log(Object.keys(out).length, "pool keys");
