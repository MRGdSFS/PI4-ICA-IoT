import { useEffect, useRef, useState } from "react";
import type { Metric } from "../../services/readings/metrics";
import type { Reading } from "../../services/readings/types";
import { clampView, MIN_SPAN, type View } from "./view";

const H = 46;
const PAD = 6;
const GRIP = 12; // largura da zona de arraste de cada borda

// Faixa com o período inteiro em miniatura. A janela destacada é o trecho ampliado: arraste o meio para mover
// e as bordas para mudar o tamanho. Funciona igual com mouse e com o dedo.
export function ChartNavigator({ pts, metric, from, to, view, onView }: { pts: Reading[]; metric: Metric; from: number; to: number; view: View; onView: (a: number, b: number) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(300);
  const drag = useRef<{ mode: "move" | "l" | "r"; x0: number; a0: number; b0: number } | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setW(Math.max(120, Math.round(el.getBoundingClientRect().width)));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const span = to - from || 1;
  const x = (t: number) => ((t - from) / span) * W;
  const t = (px: number) => from + (px / W) * span;

  // miniatura da série
  const stride = Math.max(1, Math.floor(pts.length / Math.max(60, W / 2)));
  const drawn = pts.filter((_, i) => i % stride === 0 && metric.get(_) !== null);
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of drawn) {
    const v = metric.get(p)!;
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  const y = (v: number) => PAD + (1 - (v - lo) / (hi - lo || 1)) * (H - PAD * 2);
  const path = drawn.length > 1 ? drawn.map((p, i) => `${i ? "L" : "M"}${x(p.timestamp).toFixed(1)},${y(metric.get(p)!).toFixed(1)}`).join("") : "";

  const xa = x(view[0]);
  const xb = x(view[1]);

  const local = (e: React.PointerEvent) => e.clientX - box.current!.getBoundingClientRect().left;

  function down(e: React.PointerEvent) {
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    const px = local(e);
    let [a, b] = view;
    let mode: "move" | "l" | "r" = "move";
    if (Math.abs(px - xa) <= GRIP && Math.abs(px - xa) <= Math.abs(px - xb)) mode = "l";
    else if (Math.abs(px - xb) <= GRIP) mode = "r";
    else if (px < xa || px > xb) {
      // toque fora da janela: centraliza a janela ali e já deixa arrastar
      const half = (b - a) / 2;
      [a, b] = clampView(t(px) - half, t(px) + half, from, to);
      onView(a, b);
    }
    drag.current = { mode, x0: px, a0: a, b0: b };
  }
  function move(e: React.PointerEvent) {
    const d = drag.current;
    if (!d) return;
    const dt = ((local(e) - d.x0) / W) * span;
    if (d.mode === "move") onView(...clampView(d.a0 + dt, d.b0 + dt, from, to));
    else if (d.mode === "l") onView(...clampView(Math.min(d.a0 + dt, d.b0 - MIN_SPAN), d.b0, from, to));
    else onView(...clampView(d.a0, Math.max(d.b0 + dt, d.a0 + MIN_SPAN), from, to));
  }
  const up = () => {
    drag.current = null;
  };

  return (
    <div className="cnav" ref={box}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} aria-hidden="true">
        <rect x="0" y="0" width={W} height={H} rx="10" className="cnav-bg" />
        {path && <path d={path} fill="none" stroke="var(--c-u)" strokeWidth="1.6" strokeLinejoin="round" opacity=".85" />}
        <rect x="0" y="0" width={Math.max(0, xa)} height={H} className="cnav-dim" />
        <rect x={xb} y="0" width={Math.max(0, W - xb)} height={H} className="cnav-dim" />
        <rect x={xa} y="1" width={Math.max(2, xb - xa)} height={H - 2} rx="8" className="cnav-win" />
        <rect x={xa - 3} y={H / 2 - 10} width="6" height="20" rx="3" className="cnav-grip" />
        <rect x={xb - 3} y={H / 2 - 10} width="6" height="20" rx="3" className="cnav-grip" />
      </svg>
    </div>
  );
}
