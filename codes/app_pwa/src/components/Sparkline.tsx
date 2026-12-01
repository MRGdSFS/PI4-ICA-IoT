export function Sparkline({ values, label }: { values: (number | null)[]; label: string }) {
  const v = values.filter((x): x is number => x !== null);
  if (v.length < 2) return null;
  const W = 120;
  const H = 40;
  const lo = Math.min(...v);
  const hi = Math.max(...v);
  const span = hi - lo || 1;
  const pts = v.map((val, i) => [(i / (v.length - 1)) * W, H - 4 - ((val - lo) / span) * (H - 8)] as const);
  const d = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" height="100%" preserveAspectRatio="none" role="img" aria-label={label}>
      <path d={`${d}L${W},${H}L0,${H}Z`} fill="currentColor" opacity=".08" />
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
