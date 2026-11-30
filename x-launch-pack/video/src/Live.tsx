import { AbsoluteFill, Sequence, interpolate, useCurrentFrame, Easing } from "remotion";
import { loadFont as serifF } from "@remotion/google-fonts/ChakraPetch";
import { loadFont as sansF } from "@remotion/google-fonts/Inter";
const { fontFamily: SERIF } = serifF("normal", { weights: ["600", "700"] });
const { fontFamily: SANS } = sansF("normal", { weights: ["400", "600", "800", "900"] });

// palette of the site (public/index.html)
const INK = "#0a0b0e", LEAF = "#2f5bff", SOFT = "#7d97ff", CREAM = "#ecebe4", MUTE = "#8d9194", WARN = "#ff8a3d", WHITE = "#f4f5f8", DEEP = "#14225c";
const ease = Easing.bezier(0.16, 1, 0.3, 1);
const cl = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
const I = (f: number, a: number[], b: number[], e = ease) => interpolate(f, a, b, { ...cl, easing: e });
const Seq = ({ from, d, children }: any) => <Sequence from={from} durationInFrames={d}>{children}</Sequence>;
const F = (C: (f: number) => any) => { const X = () => C(useCurrentFrame()); return <X />; };

const Blocks = ({ k, color, seed = 1, cols = 24, rows = 14 }: any) => (
  <svg width={1920} height={1080} style={{ position: "absolute", inset: 0 }}>
    {[...Array(cols * rows)].map((_, i) => { const r = Math.abs(Math.sin(i * 12.9898 * seed + 78.233) * 43758.5453) % 1;
      return r < k ? <rect key={i} x={(i % cols) * (1920 / cols)} y={Math.floor(i / cols) * (1080 / rows)} width={1920 / cols + 1} height={1080 / rows + 1} fill={color} /> : null; })}
  </svg>
);
const Giant = ({ text, size = 760, color = WHITE, x = 0, y = 0, dots = false }: any) => (
  <div style={{ position: "absolute", left: 0, top: "50%", transform: `translate(${x}px, calc(-50% + ${y}px))`, whiteSpace: "nowrap", fontFamily: SERIF, fontWeight: 700,
    fontSize: size, lineHeight: 0.8, letterSpacing: -30, color: dots ? "transparent" : color,
    ...(dots ? { backgroundImage: `radial-gradient(${color} 3px, transparent 3.5px)`, backgroundSize: "10px 10px", WebkitBackgroundClip: "text", backgroundClip: "text" } : {}) }}>{text}</div>
);
const Typed = ({ f, pre, hi, post = "", at = 0, size = 60, color = CREAM, hiColor = LEAF }: any) => {
  const full = pre + hi + post; const n = Math.floor(I(f - at, [0, full.length * 1.4], [0, full.length], Easing.linear));
  const s = full.slice(0, n);
  return <div style={{ fontFamily: SANS, fontWeight: 600, fontSize: size, color }}>{s.slice(0, pre.length)}<span style={{ color: hiColor }}>{s.slice(pre.length, pre.length + hi.length)}</span>{s.slice(pre.length + hi.length)}<span style={{ opacity: Math.floor(f / 15) % 2 ? 0 : 1, color: LEAF }}>|</span></div>;
};
const Mark = ({ s = 1 }: any) => (
  <svg width={120 * s} height={120 * s} viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill={LEAF} /><path d="M6 19.5c4.5-10 15.5-10 20 0" stroke="#fff" strokeWidth="2.6" fill="none" strokeLinecap="round" /><path d="M16 26V13.5" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" /><circle cx="16" cy="10.5" r="2.8" fill="#fff" /></svg>
);
const Dots = ({ f = 0, c = "#1b2340" }: any) => <AbsoluteFill style={{ backgroundImage: `radial-gradient(${c} 1.6px, transparent 1.8px)`, backgroundSize: "14px 14px", backgroundPosition: `0 ${-f * 0.5}px` }} />;
// the range: price walks out, the band follows it
const price = (t: number) => 540 + Math.sin(t * 0.05) * 60 + Math.sin(t * 0.13) * 25 - Math.max(0, t - 70) * 2.6 + Math.max(0, t - 150) * 2.4;
const Range = ({ f }: any) => {
  const T = Math.min(f, 200); const recenter = f > 125;
  const bandC = recenter ? I(f, [125, 145], [540, price(125)]) : 540;
  const pts = [...Array(Math.floor(T))].map((_, t) => `${t ? "L" : "M"}${200 + t * 7.5} ${price(t)}`).join(" ");
  const out = !recenter && f > 95;
  return <svg width={1920} height={1080} style={{ position: "absolute" }}>
    <rect x={0} y={bandC - 120} width={1920} height={240} fill={LEAF} fillOpacity={0.16} />
    <line x1={0} x2={1920} y1={bandC - 120} y2={bandC - 120} stroke={SOFT} strokeOpacity={0.8} strokeDasharray="8 12" strokeWidth={3} />
    <line x1={0} x2={1920} y1={bandC + 120} y2={bandC + 120} stroke={SOFT} strokeOpacity={0.8} strokeDasharray="8 12" strokeWidth={3} />
    <path d={pts} stroke={CREAM} strokeWidth={6} fill="none" strokeLinejoin="round" />
    <circle cx={200 + (T - 1) * 7.5} cy={price(T - 1)} r={14} fill={out ? WARN : LEAF} />
  </svg>;
};

export const Live = () => (
  <AbsoluteFill style={{ background: INK }}>
    <Seq from={0} d={50}>{F(f => <AbsoluteFill style={{ background: LEAF }}>
      <Giant text="WE ARE" color={WHITE} size={620} x={I(f, [0, 50], [-20, -200])} />
      <Blocks k={I(f, [32, 50], [0, 1], Easing.linear)} color="#000" />
    </AbsoluteFill>)}</Seq>
    <Seq from={50} d={60}>{F(f => <AbsoluteFill style={{ background: "#000" }}>
      <Dots f={f} /><Giant text="LIVE" size={820} color={f < 18 ? SOFT : WHITE} dots={f < 18} x={I(f, [0, 60], [260, 120])} />
      <Blocks k={I(f, [0, 12], [1, 0], Easing.linear)} color={LEAF} seed={5} />
    </AbsoluteFill>)}</Seq>
    {/* range chart: in range, walks out, recentered */}
    <Seq from={110} d={220}>{F(f => <AbsoluteFill style={{ background: INK }}>
      <Dots f={f} /><Range f={f} />
      <div style={{ position: "absolute", left: 120, top: 100 }}>
        {f < 95 ? <Typed f={f} pre="Your Uniswap v4 range. " hi="Earning fees." size={56} hiColor={SOFT} />
          : f < 125 ? <Typed f={f} at={95} pre="Price walks " hi="out." size={56} hiColor={WARN} />
          : <Typed f={f} at={125} pre="The agent " hi="recenters it." size={56} hiColor={SOFT} />}
      </div>
      <div style={{ position: "absolute", right: 120, bottom: 100, fontFamily: SANS, fontSize: 34, color: MUTE, opacity: I(f, [150, 165], [0, 1]) }}>fees collected, compounded back in</div>
    </AbsoluteFill>)}</Seq>
    {/* hedge */}
    <Seq from={330} d={110}>{F(f => <AbsoluteFill style={{ background: WHITE, alignItems: "center", justifyContent: "center", flexDirection: "column", gap: 50 }}>
      <Typed f={f} pre="HYPE side " hi="hedged" post=" on Hyperliquid." size={64} color={INK} hiColor={LEAF} />
      <div style={{ display: "flex", gap: 60, opacity: I(f, [40, 52], [0, 1]), transform: `translateY(${I(f, [40, 60], [40, 0])}px)` }}>
        {[["in the range", "+" + I(f, [45, 90], [0, 742]).toFixed(0) + " HYPE", INK], ["short on the perp", "−" + I(f, [45, 90], [0, 742]).toFixed(0) + " HYPE", "#c2553f"], ["net", "≈ 0", LEAF]].map(([a, b, c]: any) =>
          <div key={a} style={{ fontFamily: SANS }}><div style={{ fontSize: 28, color: "#6b736e" }}>{a}</div><div style={{ fontFamily: SERIF, fontSize: 110, color: c }}>{b}</div></div>)}
      </div>
      <Blocks k={I(f, [94, 110], [0, 1], Easing.linear)} color="#000" seed={3} />
    </AbsoluteFill>)}</Seq>
    {/* vault open */}
    <Seq from={440} d={70}>{F(f => <AbsoluteFill style={{ background: "#000" }}>
      <Giant text="USDC  HYPE  VAULT" size={300} color={SOFT} dots={f < 16} x={I(f, [0, 70], [120, -900], Easing.linear)} />
      <div style={{ position: "absolute", left: 140, bottom: 140, fontFamily: SANS, fontWeight: 600, fontSize: 44, color: CREAM, opacity: I(f, [12, 22], [0, 1]) }}>deposit, leave any time, in kind.</div>
    </AbsoluteFill>)}</Seq>
    {/* logo */}
    <Seq from={510} d={90}>{F(f => <AbsoluteFill style={{ background: "#000", alignItems: "center", justifyContent: "center" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 36, transform: `scale(${I(f, [0, 25], [1.8, 1])})` }}>
        <Mark s={1.4} />
        <div style={{ fontFamily: SERIF, fontSize: 200, color: CREAM }}>Tend</div>
      </div>
      <div style={{ position: "absolute", bottom: 220, fontFamily: SANS, fontSize: 40, color: MUTE, opacity: I(f, [30, 50], [0, 1]) }}>Uniswap v4 liquidity that tends itself. On Elysium.</div>
    </AbsoluteFill>)}</Seq>
  </AbsoluteFill>
);

// ---------- post 1 film (16:9, 13 s) ----------
const Cursor = ({ x, y, click = 0 }: any) => (
  <svg width={46} height={46} viewBox="0 0 24 24" style={{ position: "absolute", left: x, top: y, transform: `scale(${1 - click * 0.15})` }}><path d="M3 2l7 19 2.5-8L21 10z" fill={INK} stroke={WHITE} strokeWidth="1.5" /></svg>
);
export const Post = () => (
  <AbsoluteFill style={{ background: INK }}>
    <Seq from={0} d={60}>{F(f => <AbsoluteFill style={{ background: LEAF }}>
      <Giant text="LIQUIDITY" color={WHITE} size={560} x={I(f, [0, 60], [-40, -700])} />
      <Blocks k={I(f, [40, 60], [0, 1], Easing.linear)} color="#000" />
    </AbsoluteFill>)}</Seq>
    <Seq from={60} d={80}>{F(f => <AbsoluteFill style={{ background: "#000", alignItems: "center", justifyContent: "center" }}>
      <Dots f={f} />
      <Typed f={f} pre="A tight range " hi="earns fees." size={84} hiColor={SOFT} />
      <Blocks k={I(f, [0, 12], [1, 0], Easing.linear)} color={LEAF} seed={4} />
    </AbsoluteFill>)}</Seq>
    <Seq from={140} d={70}>{F(f => <AbsoluteFill style={{ background: WHITE, alignItems: "center", justifyContent: "center" }}>
      <Typed f={f} pre="Until price " hi="walks out." size={92} color={INK} hiColor={WARN} />
    </AbsoluteFill>)}</Seq>
    <Seq from={210} d={130}>{F(f => { const g = f + 60; return <AbsoluteFill style={{ background: INK }}>
      <Dots f={f} /><Range f={Math.min(g, 124)} />
      <div style={{ position: "absolute", left: 120, top: 100, fontFamily: SERIF, fontWeight: 700, fontSize: 64, color: CREAM }}>Out of range.</div>
      <div style={{ position: "absolute", right: 140, top: 80, textAlign: "right", fontFamily: SANS }}>
        <div style={{ fontSize: 30, color: MUTE }}>fees earned</div>
        <div style={{ fontFamily: SERIF, fontWeight: 700, fontSize: 200, color: f > 40 ? WARN : SOFT }}>{I(f, [30, 80], [100, 0]).toFixed(0)}%</div>
      </div>
    </AbsoluteFill>; })}</Seq>
    <Seq from={340} d={80}>{F(f => <AbsoluteFill style={{ background: LEAF }}>
      <Giant text="TEND" color={WHITE} size={760} dots={f < 14} x={I(f, [0, 80], [180, 40])} y={-60} />
      <div style={{ position: "absolute", left: 140, bottom: 130 }}><Typed f={f} at={10} pre="→ the agent " hi="recenters it." size={60} color={WHITE} hiColor={INK} /></div>
    </AbsoluteFill>)}</Seq>
    <Seq from={420} d={130}>{F(f => { const amt = I(f, [10, 50], [0, 1000], Easing.linear); const done = f > 82;
      return <AbsoluteFill style={{ background: `radial-gradient(70% 70% at 50% 50%, #eef2ff, ${WHITE})` }}>
        <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", transform: `scale(${I(f, [0, 130], [1.2, 1.02])})` }}>
          <div style={{ width: 660, borderRadius: 26, background: "#fff", padding: 36, fontFamily: SANS, color: INK, boxShadow: `0 0 0 3px ${LEAF}, 0 40px 120px #2f5bff33` }}>
            <div style={{ fontSize: 24, color: "#6b7080" }}>USDC / HYPE vault · Uniswap v4</div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 72, fontWeight: 600, marginTop: 18 }}><span>{amt.toFixed(0)}</span><span style={{ fontSize: 34, color: "#2775ca", alignSelf: "center" }}>USDC</span></div>
            <div style={{ height: 1, background: "#e5e7ee", margin: "26px 0" }} />
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 30, color: "#6b7080" }}><span>range</span><span style={{ color: INK }}>±4 % · auto</span></div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 30, color: "#6b7080", marginTop: 12 }}><span>hedge</span><span style={{ color: INK }}>HYPE short on Hyperliquid</span></div>
            <div style={{ marginTop: 36, background: done ? INK : LEAF, color: "#fff", borderRadius: 999, textAlign: "center", padding: "24px 0", fontSize: 30, fontWeight: 600 }}>{done ? "Tending ✓" : "Deposit"}</div>
          </div>
        </AbsoluteFill>
        <Cursor x={I(f, [40, 72], [1500, 960])} y={I(f, [40, 72], [1000, 800])} click={f > 72 && f < 82 ? 1 : 0} />
      </AbsoluteFill>; })}</Seq>
    <Seq from={550} d={100}>{F(f => <AbsoluteFill style={{ background: WHITE, alignItems: "center", justifyContent: "center", flexDirection: "column", gap: 50 }}>
      <Typed f={f} pre="HYPE side " hi="hedged." size={72} color={INK} hiColor={LEAF} />
      <div style={{ display: "flex", gap: 70, opacity: I(f, [30, 42], [0, 1]) }}>
        {[["in the range", "+" + I(f, [35, 80], [0, 742]).toFixed(0)], ["short", "−" + I(f, [35, 80], [0, 742]).toFixed(0)], ["net HYPE", "≈ 0"]].map(([a, b], i) =>
          <div key={a} style={{ fontFamily: SANS }}><div style={{ fontSize: 28, color: "#6b7080" }}>{a}</div><div style={{ fontFamily: SERIF, fontWeight: 700, fontSize: 110, color: i === 2 ? LEAF : INK }}>{b}</div></div>)}
      </div>
      <Blocks k={I(f, [84, 100], [0, 1], Easing.linear)} color="#000" seed={6} />
    </AbsoluteFill>)}</Seq>
    <Seq from={650} d={70}>{F(f => <AbsoluteFill style={{ background: "#000" }}>
      <Dots f={f} />
      <Giant text="UNISWAP V4 · ELYSIUM" size={300} color={SOFT} dots={f < 16} x={I(f, [0, 70], [200, -1900], Easing.linear)} />
    </AbsoluteFill>)}</Seq>
    <Seq from={720} d={100}>{F(f => <AbsoluteFill style={{ background: "#000", alignItems: "center", justifyContent: "center" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 36, transform: `scale(${I(f, [0, 25], [1.8, 1])})` }}>
        <Mark s={1.4} /><div style={{ fontFamily: SERIF, fontWeight: 700, fontSize: 190, color: CREAM }}>Tend</div>
      </div>
      <div style={{ position: "absolute", bottom: 220, fontFamily: SANS, fontSize: 40, color: MUTE, opacity: I(f, [30, 50], [0, 1]) }}>Liquidity that tends itself.</div>
    </AbsoluteFill>)}</Seq>
  </AbsoluteFill>
);
