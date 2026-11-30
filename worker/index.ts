import { DurableObject } from "cloudflare:workers";

type Env = { AGENT: DurableObjectNamespace<Agent>; ASSETS: Fetcher; VAULT_ADDRESS?: string; TOKEN_ADDRESS?: string; TICKER?: string; BUY_URL?: string };

const RPC = "https://rpc.elysium.kinetiq.xyz";
const PM = "0xe2e105d3f7209a9da11f83ccf3e7398a753823f1";
const INIT_TOPIC = "0xdd466e674ea557f56295e2d0218a125ea4b4f0f6f3307b95f85e6110838d6438";
const QUOTES = ["0xbA876237B0F021A6c6D852d6c26E107997cC5E81", "0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65", "0xe45a355d9e9cAd2aD85F2d03E3eE3102A036acF0"]; // WHYPE, USDC, KNTQ
const HYPE_SYMS = new Set(["WHYPE", "HYPE"]);
const MODEL_USD = 100_000;   // the model vault each pool runs on paper until the on-chain vault is live
const WIDTH = 0.04;          // ±4 % range around price
const MAX_POOLS = 12;
const MAX_LOG = 200;

type Key = { c0: string; c1: string; fee: number; spacing: number; hooks: string; d0: number; d1: number; obsFee?: number };
type Pool = {
  id: string; pair: string; base: string; quote: string; dexUrl: string;
  tvl: number; vol24: number; priceUsd: number; quoteUsd: number; change24: number;
  tick: number; liquidity: string; lpFee: number; dynamic: boolean; hooks: string; spacing: number;
  apr: number; hypeSide: 0 | 1 | -1; src: "chain" | "dex";
};
type Pos = { lower: number; upper: number; since: number; inSecs: number; allSecs: number; outTicks: number; rebalances: number; fees: number; hedge: number; lastTs: number };
type Event = { ts: number; block: number; pool: string; pair: string; kind: "rebalance" | "open"; fromLower?: number; fromUpper?: number; lower: number; upper: number; tick: number; price: number; fees: number; hedge: number; hedgeDelta: number };
type State = { updated: number; block: number; hype: number; funding: number; pools: Pool[]; pos: Record<string, Pos>; log: Event[]; hist: Record<string, [number, number][]>; vault?: any };

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
// The public Conduit RPC rate-limits shared Cloudflare IPs: retry with backoff.
async function post(body: any) {
  let last: any;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const j: any = await r.json();
      const bad = Array.isArray(j) ? j.find((x: any) => x.error) : j.error;
      if (!bad) return j;
      last = new Error(bad.error?.message || bad.message);
    } catch (e) { last = e; }
    await sleep(800 * (i + 1) + Math.random() * 600);
  }
  throw last;
}
async function rpc(method: string, params: any[]) { return (await post({ jsonrpc: "2.0", id: 1, method, params })).result; }
async function rpcBatch(calls: [string, any[]][]) {
  const out: any[] = [];
  for (let i = 0; i < calls.length; i += 8) {
    const part = calls.slice(i, i + 8);
    const j: any[] = await post(part.map(([m, p], k) => ({ jsonrpc: "2.0", id: k, method: m, params: p })));
    j.sort((a, b) => a.id - b.id); out.push(...j.map(x => x.result));
  }
  return out;
}
const hex = (n: bigint | number) => "0x" + BigInt(n).toString(16);
const word = (s: string, i: number) => BigInt("0x" + s.slice(2 + i * 64, 2 + (i + 1) * 64));
const signed24 = (v: bigint) => { const x = Number(v & 0xffffffn); return x >= 0x800000 ? x - 0x1000000 : x; };

// keccak for the pools mapping slot (pools at slot 6 of PoolManager)
import { keccak_256 } from "@noble/hashes/sha3";
import KEYS from "./keys.json";
function poolSlot(id: string, off = 0) {
  const buf = new Uint8Array(64);
  const idb = id.slice(2).match(/../g)!.map(h => parseInt(h, 16)); buf.set(idb, 0); buf[63] = 6;
  const h = BigInt("0x" + [...keccak_256(buf)].map(b => b.toString(16).padStart(2, "0")).join("")) + BigInt(off);
  return "0x" + h.toString(16).padStart(64, "0");
}

async function findKey(id: string, head: number): Promise<Key | null> {
  for (let to = head; to > 0; to -= 4_000_000) {
    const logs = await rpc("eth_getLogs", [{ address: PM, topics: [INIT_TOPIC, id], fromBlock: hex(Math.max(0, to - 3_999_999)), toBlock: hex(to) }]);
    if (logs.length) {
      const l = logs[0]; const c0 = "0x" + l.topics[2].slice(26), c1 = "0x" + l.topics[3].slice(26);
      const dec = async (a: string) => a === "0x0000000000000000000000000000000000000000" ? 18 : Number(BigInt(await rpc("eth_call", [{ to: a, data: "0x313ce567" }, "latest"])));
      return { c0, c1, fee: Number(word(l.data, 0)), spacing: signed24(word(l.data, 1)), hooks: "0x" + l.data.slice(2 + 64 * 2 + 24, 2 + 64 * 3), d0: await dec(c0), d1: await dec(c1) };
    }
  }
  return null;
}

// price of token1 in token0 at a tick, decimals adjusted
const tickPrice = (t: number, k: Key) => Math.pow(1.0001, t) * Math.pow(10, k.d0 - k.d1);
// amounts of a $V position in [pl, pu] at price p (token1 per token0): returns value split [v0Usd, v1Usd]
function split(p: number, pl: number, pu: number) {
  const s = Math.sqrt(p), a = Math.sqrt(pl), b = Math.sqrt(pu);
  if (s <= a) return [1, 0]; if (s >= b) return [0, 1];
  const x = (1 / s - 1 / b), y = (s - a); // per unit liquidity: token0 = x, token1 = y
  const v0 = x * p, v1 = y;               // both in token1 units
  return [v0 / (v0 + v1), v1 / (v0 + v1)];
}

export class Agent extends DurableObject<Env> {
  async state(): Promise<State> { return (await this.ctx.storage.get<State>("s")) || { updated: 0, block: 0, hype: 0, funding: 0, pools: [], pos: {}, log: [], hist: {} }; }
  async get() {
    if (!(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(Date.now() + 1000);
    return this.state();
  }
  async alarm() {
    await this.ctx.storage.setAlarm(Date.now() + 120_000);
    try { await this.tick(); } catch (e) { console.error("tick", e); await this.ctx.storage.setAlarm(Date.now() + 30_000); }
  }
  async tick() {
    const s = await this.state();
    const now = Math.floor(Date.now() / 1000);
    // 1. candidate pools: Uniswap v4 pairs against WHYPE / USDC / KNTQ, ranked by liquidity
    const lists = await Promise.all(QUOTES.map(q => fetch(`https://api.dexscreener.com/token-pairs/v1/elysium/${q}`).then(r => r.json()).catch(() => [])));
    const seen = new Set<string>(); const cand: any[] = []; let candAll = 0;
    for (const p of (lists as any[]).flat().sort((a, b) => (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0))) {
      if (p.dexId !== "uniswap" || !(p.labels || []).includes("v4") || seen.has(p.pairAddress)) continue;
      seen.add(p.pairAddress); cand.push(p); if (cand.length >= 30) break;
    }
    // 2. on-chain: block, slot0 + liquidity from the PoolManager
    // on-chain reads are best-effort: the public RPC throttles Cloudflare IPs, so each pool keeps its last read tick
    let head = s.block;
    try { head = Number(BigInt(await rpc("eth_blockNumber", []))); } catch {}
    const keys: Record<string, Key> = { ...(KEYS as any), ...((await this.ctx.storage.get("keys")) || {}) };
    const lpFeeOf = (id: string) => { const k = keys[id]; return k.fee === 0x800000 ? (k.obsFee ?? -1) : k.fee; };
    const known = cand.map(c => c.pairAddress.toLowerCase()).filter(id => keys[id]);
    const skipped = known.filter(id => lpFeeOf(id) === 0).length;
    const ids = known.filter(id => lpFeeOf(id) !== 0).slice(0, MAX_POOLS);
    const chain: Record<string, { slot0: bigint; liq: bigint }> = {};
    for (const id of ids) {
      try {
        const [a, b] = await rpcBatch([["eth_call", [{ to: PM, data: "0x1e2eaeaf" + poolSlot(id).slice(2) }, "latest"]], ["eth_call", [{ to: PM, data: "0x1e2eaeaf" + poolSlot(id, 3).slice(2) }, "latest"]]]);
        if (a && a !== "0x" + "0".repeat(64)) chain[id] = { slot0: BigInt(a), liq: BigInt(b || "0x0") & ((1n << 128n) - 1n) };
      } catch {}
    }
    const prev: Record<string, Pool> = Object.fromEntries(s.pools.map(p => [p.id, p]));
    // 3. Hyperliquid HYPE perp: mark and funding for the hedge
    try {
      const [meta, ctxs]: any = await fetch("https://api.hyperliquid.xyz/info", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "metaAndAssetCtxs" }) }).then(r => r.json());
      const i = meta.universe.findIndex((u: any) => u.name === "HYPE"); s.hype = +ctxs[i].markPx; s.funding = +ctxs[i].funding;
    } catch {}
    const pools: Pool[] = [];
    ids.forEach((id, i) => {
      const c = cand.find(x => x.pairAddress.toLowerCase() === id); const k = keys[id];
      const sym0x = c.baseToken.address.toLowerCase() === k.c0;
      let tick: number, lpFee: number, liq: bigint, src: "chain" | "dex";
      if (chain[id]) { tick = signed24(chain[id].slot0 >> 160n); lpFee = Number((chain[id].slot0 >> 208n) & 0xffffffn) || Math.max(0, lpFeeOf(id)); liq = chain[id].liq; src = "chain"; }
      else {
        // priceNative = quote per base; tick prices token1 per token0 in raw units
        const pn = +c.priceNative || 0; const p1per0 = sym0x ? pn : 1 / pn;
        tick = pn > 0 ? Math.round(Math.log(p1per0 * Math.pow(10, k.d1 - k.d0)) / Math.log(1.0001)) : 0;
        lpFee = Math.max(0, lpFeeOf(id)); liq = 0n; src = "dex";
      }
      const tvl = c.liquidity?.usd || 0, vol24 = c.volume?.h24 || 0;
      const sym0 = c.baseToken.address.toLowerCase() === k.c0 ? c.baseToken.symbol : c.quoteToken.symbol;
      const sym1 = sym0 === c.baseToken.symbol ? c.quoteToken.symbol : c.baseToken.symbol;
      pools.push({
        id, pair: `${c.baseToken.symbol} / ${c.quoteToken.symbol}`, base: c.baseToken.symbol, quote: c.quoteToken.symbol, dexUrl: c.url,
        tvl, vol24, priceUsd: +c.priceUsd || 0, quoteUsd: +c.priceNative ? (+c.priceUsd || 0) / +c.priceNative : 0, change24: c.priceChange?.h24 || 0,
        tick, liquidity: liq.toString(), lpFee, dynamic: k.fee === 0x800000, hooks: k.hooks, spacing: k.spacing,
        apr: tvl > 0 ? vol24 * (lpFee / 1e6) * 365 / tvl * 100 : 0,
        hypeSide: HYPE_SYMS.has(sym0) ? 0 : HYPE_SYMS.has(sym1) ? 1 : -1, src,
      });
    });
    if (!pools.length) return { pools: 0 }; // DEX Screener hiccup: keep the last good read
    // 4. the agent: one model position per pool, recentered when price leaves the range
    const dt = s.updated ? Math.min(now - s.updated, 900) : 0;
    for (const p of pools) {
      const k = keys[p.id]; const w = Math.max(p.spacing, Math.round(Math.log(1 + WIDTH) / Math.log(1.0001) / p.spacing) * p.spacing);
      const center = Math.floor(p.tick / p.spacing) * p.spacing;
      const price = tickPrice(p.tick, k);
      const hedgeFor = (lo: number, hi: number) => {
        if (p.hypeSide < 0 || !s.hype) return 0;
        const sp = split(price, tickPrice(lo, k), tickPrice(hi, k));
        return (MODEL_USD * sp[p.hypeSide]) / s.hype; // HYPE held in the position = size of the short
      };
      let pos = s.pos[p.id];
      if (!pos) {
        pos = s.pos[p.id] = { lower: center - w, upper: center + w, since: now, inSecs: 0, allSecs: 0, outTicks: 0, rebalances: 0, fees: 0, hedge: 0, lastTs: now };
        pos.hedge = hedgeFor(pos.lower, pos.upper);
        s.log.unshift({ ts: now, block: head, pool: p.id, pair: p.pair, kind: "open", lower: pos.lower, upper: pos.upper, tick: p.tick, price: p.priceUsd, fees: 0, hedge: pos.hedge, hedgeDelta: pos.hedge });
        continue;
      }
      const inside = p.tick >= pos.lower && p.tick < pos.upper;
      pos.allSecs += dt;
      if (inside) {
        pos.inSecs += dt; pos.outTicks = 0;
        // fee share: our liquidity vs the pool's active liquidity, approximated by our $ share of TVL concentrated ×(full-range / our width)
        const conc = Math.min(25, 1 / WIDTH);
        pos.fees += p.vol24 * (p.lpFee / 1e6) * (dt / 86400) * Math.min(0.5, (MODEL_USD * conc) / Math.max(p.tvl * conc, 1) / 2);
      } else pos.outTicks++;
      if (!inside && pos.outTicks >= 2) {
        const nl = center - w, nu = center + w; const nh = hedgeFor(nl, nu);
        s.log.unshift({ ts: now, block: head, pool: p.id, pair: p.pair, kind: "rebalance", fromLower: pos.lower, fromUpper: pos.upper, lower: nl, upper: nu, tick: p.tick, price: p.priceUsd, fees: pos.fees, hedge: nh, hedgeDelta: nh - pos.hedge });
        Object.assign(pos, { lower: nl, upper: nu, outTicks: 0, rebalances: pos.rebalances + 1, hedge: nh });
      }
      pos.lastTs = now;
    }
    s.hist ||= {};
    for (const p of pools) { const h = (s.hist[p.id] ||= []); h.push([now, p.tick]); if (h.length > 360) h.splice(0, h.length - 360); }
    for (const id of Object.keys(s.hist)) if (!pools.find(p => p.id === id)) delete s.hist[id];
    s.log = s.log.slice(0, MAX_LOG);
    // 5. the on-chain vault, once deployed
    if (this.env.VAULT_ADDRESS) {
      try {
        const v = this.env.VAULT_ADDRESS;
        const [ta, sup, lo, hi, liq, n] = await rpcBatch([
          ["eth_call", [{ to: v, data: "0x0c6ffc29" }, "latest"]], // totalAmounts()
          ["eth_call", [{ to: v, data: "0x18160ddd" }, "latest"]],
          ["eth_call", [{ to: v, data: "0x59c4f905" }, "latest"]],
          ["eth_call", [{ to: v, data: "0x55b812a8" }, "latest"]],
          ["eth_call", [{ to: v, data: "0x1a686502" }, "latest"]],
          ["eth_call", [{ to: v, data: "0x44ce8a9f" }, "latest"]],
        ]);
        s.vault = { address: v, amount0: ta ? word(ta, 0).toString() : "0", amount1: ta ? word(ta, 1).toString() : "0", supply: sup ? BigInt(sup).toString() : "0", lower: lo ? signed24(BigInt(lo)) : 0, upper: hi ? signed24(BigInt(hi)) : 0, liquidity: liq ? BigInt(liq).toString() : "0", rebalances: n ? Number(BigInt(n)) : 0 };
      } catch {}
    }
    (s as any).skipped = skipped; s.pools = pools; s.block = head; s.updated = now;
    await this.ctx.storage.put("s", s);
    return { pools: pools.length, block: head };
  }
}

const stub = (env: Env) => env.AGENT.get(env.AGENT.idFromName("main"));

export default {
  async fetch(req: Request, env: Env) {
    const u = new URL(req.url);
    if (u.pathname === "/api/state") {
      const s: any = await stub(env).get();
      s.config = { token: env.TOKEN_ADDRESS || "", ticker: env.TICKER || "", buy: env.BUY_URL || "", vault: env.VAULT_ADDRESS || "", modelUsd: MODEL_USD, width: WIDTH };
      return Response.json(s, { headers: { "cache-control": "public, max-age=15", "access-control-allow-origin": "*" } });
    }
    return env.ASSETS.fetch(req);
  },
};
