import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { dateTime, dayOnly, num, timeOnly } from "../services/readings/format";
import { GAP_MS, metricById, type Metric } from "../services/readings/metrics";
import type { Reading, StationEvent } from "../services/readings/types";
import type { ExtPoint } from "../services/weather/history";
import { Icons } from "./icons";
import { ChartFullscreen } from "./chart/Fullscreen";
import { ChartNavigator } from "./chart/Navigator";
import { clampView, fmtSpan, isWhole, MIN_SPAN, zoomAround, type View } from "./chart/view";

const M = { l: 44, r: 12, t: 14, b: 30 };
const U_METRIC = metricById("u");

interface Props {
  readings: Reading[];
  /** eventos da estação: dão as regas manuais, que não trazem leitura junto */
  events?: StationEvent[];
  from: number;
  to: number;
  now: number;
  metric?: Metric;
  /** série externa para comparação (Open-Meteo) */
  ext?: { label: string; points: ExtPoint[] } | null;
  /** nota explicativa abaixo do gráfico (hachura e zona de irrigação) */
  note?: boolean;
}

function niceTicks(lo: number, hi: number, n = 5) {
  const span = hi - lo || 1;
  const raw = span / (n - 1);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step = (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * mag;
  const start = Math.floor(lo / step) * step;
  const ticks: number[] = [];
  for (let i = 0; i < 40; i++) {
    const v = Math.round((start + i * step) / step) * step;
    ticks.push(v);
    if (v >= hi - step * 0.001) break;
  }
  const digits = step >= 1 ? 0 : Math.min(3, Math.ceil(-Math.log10(step)));
  return { ticks, digits };
}

// Marcas do eixo do tempo em horários redondos (de 5 min a 14 dias), pela hora de Fortaleza (UTC-3, sem horário de verão).
const TZ_MS = -3 * 3600e3;
const TICK_STEPS = [5, 10, 15, 30, 60, 120, 180, 360, 720, 1440, 2880, 4320, 10080, 20160].map((m) => m * 60e3);
function timeTicks(a: number, b: number, max: number): { t: number; step: number }[] {
  const step = TICK_STEPS.find((s) => (b - a) / s <= max) ?? TICK_STEPS[TICK_STEPS.length - 1];
  const out: { t: number; step: number }[] = [];
  for (let t = Math.ceil((a - TZ_MS) / step) * step + TZ_MS; t <= b; t += step) out.push({ t, step });
  return out;
}
const isMidnight = (t: number) => Math.abs((((t - TZ_MS) % 864e5) + 864e5) % 864e5) < 1000;

interface Water {
  id: string;
  t: number;
  manual: boolean;
}

function Legend({ metric, ext }: { metric: Metric; ext: Props["ext"] }) {
  return (
    <div className="legend" aria-hidden="true">
      <span><i style={{ borderColor: "var(--c-u)" }} />{metric.label} (estação)</span>
      {metric.pred && <span><i style={{ borderColor: "var(--c-pred)", borderTopStyle: "dashed" }} />{metric.predLabel}</span>}
      {ext && <span><i style={{ borderColor: "var(--c-ext)", borderTopStyle: "dashed" }} />{ext.label}</span>}
      {metric.zone && <span><i style={{ borderColor: "var(--tomato)" }} />limiar (u = 0)</span>}
      <span><i className="dot-y" />rega automática</span>
      <span><i className="dot-m" />rega manual</span>
    </div>
  );
}

// Botões de zoom e de tela cheia. "Restaurar" só aparece com o gráfico ampliado.
function Tools({ zoomed, canIn, span, onIn, onOut, onReset, onExpand }: { zoomed: boolean; canIn: boolean; span: number; onIn: () => void; onOut: () => void; onReset: () => void; onExpand?: () => void }) {
  return (
    <div className="ctools" role="group" aria-label="Zoom do gráfico">
      {zoomed && <span className="zoom-chip" role="status">{fmtSpan(span)} visíveis</span>}
      {zoomed && (
        <button className="ibtn txt" onClick={onReset} title="Voltar ao período inteiro">Restaurar</button>
      )}
      <button className="ibtn" onClick={onOut} disabled={!zoomed} aria-label="Reduzir o zoom" title="Reduzir">
        <Icons.minus />
      </button>
      <button className="ibtn" onClick={onIn} disabled={!canIn} aria-label="Ampliar" title="Ampliar">
        <Icons.plus />
      </button>
      {onExpand && (
        <button className="ibtn" onClick={onExpand} aria-label="Abrir o gráfico em tela cheia" title="Tela cheia">
          <Icons.expand />
        </button>
      )}
    </div>
  );
}

interface PlotProps {
  pts: Reading[];
  waterings: Water[];
  metric: Metric;
  ext: Props["ext"];
  from: number;
  to: number;
  view: View;
  zoomed: boolean;
  full: boolean;
  onView: (a: number, b: number) => void;
  onReset: () => void;
}

// O desenho em si: eixos, séries, regas, lacunas, dica ao tocar e os gestos de zoom.
function Plot({ pts, waterings, metric, ext, from, to, view, zoomed, full, onView, onReset }: PlotProps) {
  const uid = useId().replace(/:/g, "");
  const svg = useRef<SVGSVGElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [brush, setBrush] = useState<[number, number] | null>(null);
  const [panning, setPanning] = useState(false);
  const tipEl = useRef<HTMLDivElement>(null);
  const [tipDim, setTipDim] = useState({ w: 0, h: 0 });
  // O desenho usa o tamanho real em pixels: o texto tem o mesmo tamanho em qualquer tela.
  const [size, setSize] = useState({ w: 600, h: 300 });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      setSize({ w: Math.max(280, Math.round(r.width)), h: Math.round(r.height) });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const W = size.w;
  const H = full ? Math.max(150, size.h) : Math.min(340, Math.max(230, Math.round(W * 0.5)));

  const [va, vb] = view;
  const extPts = ext?.points;

  // Escala vertical: no zoom, só o que está na janela (senão o trecho ampliado fica achatado).
  const { ticks, digits, yMin, yMax } = useMemo(() => {
    const pad = (vb - va) * 0.02;
    const inView = (t: number) => !zoomed || (t >= va - pad && t <= vb + pad);
    let lo = Infinity;
    let hi = -Infinity;
    const eat = (v: number | null) => {
      if (v === null) return;
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    };
    for (const p of pts) {
      if (!inView(p.timestamp)) continue;
      eat(metric.get(p));
      if (metric.pred) eat(metric.pred(p));
    }
    for (const p of extPts ?? []) if (inView(p.t)) eat(p.v);
    if (!Number.isFinite(lo)) {
      lo = 0;
      hi = 1;
    }
    if (metric.anchors && !zoomed) {
      lo = Math.min(lo - 0.08, metric.anchors[0]);
      hi = Math.max(hi + 0.05, metric.anchors[1]);
    } else {
      const p = (hi - lo || 1) * 0.12;
      lo -= p;
      hi += p;
    }
    const t = niceTicks(lo, hi);
    return { ticks: t.ticks, digits: t.digits, yMin: t.ticks[0], yMax: t.ticks[t.ticks.length - 1] };
  }, [pts, extPts, metric, zoomed, va, vb]);

  const plotW = W - M.l - M.r;
  const x = (t: number) => M.l + ((t - va) / (vb - va || 1)) * plotW;
  const y = (v: number) => M.t + (1 - (v - yMin) / (yMax - yMin || 1)) * (H - M.t - M.b);
  const base = H - M.b;
  const tAtPx = (px: number) => va + ((px - M.l) / plotW) * (vb - va);

  // Só o que está na janela (mais uma folga) é desenhado; no zoom quase nada é descartado.
  const vis = useMemo(() => {
    const pad = (vb - va) * 0.05;
    return pts.filter((p) => p.timestamp >= va - pad && p.timestamp <= vb + pad);
  }, [pts, va, vb]);
  const stride = Math.max(1, Math.floor(vis.length / Math.max(420, W)));
  const drawn = vis.filter((_, i) => i % stride === 0);

  function segments(get: (r: Reading) => number | null) {
    const segs: Reading[][] = [];
    let cur: Reading[] = [];
    for (const r of drawn) {
      if (get(r) === null) continue;
      if (cur.length && r.timestamp - cur[cur.length - 1].timestamp > GAP_MS * stride) {
        segs.push(cur);
        cur = [];
      }
      cur.push(r);
    }
    if (cur.length) segs.push(cur);
    return segs;
  }
  const line = (s: Reading[], get: (r: Reading) => number | null) =>
    s.map((r, i) => `${i ? "L" : "M"}${x(r.timestamp).toFixed(1)},${y(get(r)!).toFixed(1)}`).join("");

  const mainSegs = segments(metric.get);
  const predSegs = metric.pred ? segments(metric.pred) : [];
  const extPath = (extPts ?? []).map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join("");

  const gaps: [number, number][] = [];
  for (let i = 1; i < pts.length; i++) {
    if (pts[i].timestamp - pts[i - 1].timestamp > GAP_MS) gaps.push([pts[i - 1].timestamp, pts[i].timestamp]);
  }
  if (pts.length && to - pts[pts.length - 1].timestamp > GAP_MS) gaps.push([pts[pts.length - 1].timestamp, to]);

  // altura do marcador de rega: o valor da leitura mais próxima no tempo
  const yAtTime = (t: number) => {
    let best: Reading | null = null;
    for (const p of pts) if (!best || Math.abs(p.timestamp - t) < Math.abs(best.timestamp - t)) best = p;
    return best ? y(metric.get(best) ?? yMin) : y(yMin);
  };
  const lastPt = pts.length ? pts[pts.length - 1] : null;

  const tickTimes = timeTicks(va, vb, Math.max(3, Math.floor(plotW / 68))).filter(({ t }) => x(t) >= M.l + 16 && x(t) <= W - M.r - 16);
  const fmtTick = ({ t, step }: { t: number; step: number }) => (step >= 864e5 || isMidnight(t) ? dayOnly(t) : timeOnly(t));

  // ---------- Dica de valor ----------
  // No toque, o ponto fica marcado ao soltar o dedo; um toque fora do gráfico fecha.
  useEffect(() => {
    if (hover === null) return;
    const close = (ev: PointerEvent) => {
      if (!box.current?.contains(ev.target as Node)) setHover(null);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [hover]);

  const pxOf = (clientX: number) => {
    const rect = svg.current!.getBoundingClientRect();
    return ((clientX - rect.left) / rect.width) * W;
  };
  function hoverAt(px: number) {
    const t = tAtPx(px);
    let best = 0;
    let bestD = Infinity;
    pts.forEach((p, i) => {
      const dd = Math.abs(p.timestamp - t);
      if (dd < bestD) {
        bestD = dd;
        best = i;
      }
    });
    setHover(pts.length ? best : null);
  }

  // ---------- Gestos ----------
  // mouse: arrastar amplia o trecho; Shift + arrastar move; roda (ou Ctrl + roda no gráfico pequeno) faz zoom
  // toque (tela cheia): pinça faz zoom, um dedo move o trecho ampliado, toque mostra o valor
  // toque (gráfico pequeno): um dedo mostra o valor e a página continua rolando
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const drag = useRef<{ mode: "brush" | "pan" | "pinch" | "scrub"; x0: number; a0: number; b0: number; d0?: number; c0?: number; frac0?: number; moved: boolean } | null>(null);

  function onPointerDown(e: React.PointerEvent<SVGSVGElement>) {
    svg.current?.setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const px = pxOf(e.clientX);
    if (pointers.current.size === 2 && full) {
      const [p, q] = [...pointers.current.values()];
      const mid = pxOf((p.x + q.x) / 2);
      const frac = Math.min(1, Math.max(0, (mid - M.l) / plotW));
      drag.current = { mode: "pinch", x0: mid, a0: va, b0: vb, d0: Math.hypot(p.x - q.x, p.y - q.y) || 1, c0: va + (vb - va) * frac, frac0: frac, moved: true };
      setHover(null);
      return;
    }
    if (pointers.current.size > 1) return;
    if (e.pointerType === "mouse") {
      if (e.button !== 0) return;
      if (e.shiftKey && zoomed) {
        drag.current = { mode: "pan", x0: px, a0: va, b0: vb, moved: false };
        setPanning(true);
      } else drag.current = { mode: "brush", x0: px, a0: va, b0: vb, moved: false };
    } else if (full && zoomed) {
      drag.current = { mode: "pan", x0: px, a0: va, b0: vb, moved: false };
      hoverAt(px);
    } else {
      drag.current = { mode: "scrub", x0: px, a0: va, b0: vb, moved: false };
      hoverAt(px);
    }
  }

  function onPointerMove(e: React.PointerEvent<SVGSVGElement>) {
    const known = pointers.current.get(e.pointerId);
    if (known) pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const d = drag.current;
    const px = pxOf(e.clientX);
    if (!d) {
      if (e.pointerType === "mouse") hoverAt(px);
      return;
    }
    if (d.mode === "pinch") {
      if (pointers.current.size < 2) return;
      const [p, q] = [...pointers.current.values()];
      const dist = Math.hypot(p.x - q.x, p.y - q.y) || 1;
      const next = (d.b0 - d.a0) * (d.d0! / dist);
      const frac = d.frac0!;
      onView(...clampView(d.c0! - next * frac, d.c0! + next * (1 - frac), from, to));
    } else if (d.mode === "pan") {
      if (Math.abs(px - d.x0) > 4) d.moved = true;
      if (d.moved) {
        const dt = -((px - d.x0) / plotW) * (d.b0 - d.a0);
        onView(d.a0 + dt, d.b0 + dt);
        setHover(null);
        setPanning(true);
      }
    } else if (d.mode === "brush") {
      if (Math.abs(px - d.x0) > 4) d.moved = true;
      if (d.moved) setBrush([d.x0, px]);
      hoverAt(px);
    } else {
      hoverAt(px);
    }
  }

  function end(e: React.PointerEvent<SVGSVGElement>, cancel: boolean) {
    pointers.current.delete(e.pointerId);
    const d = drag.current;
    if (!d) return;
    if (d.mode === "pinch") {
      if (pointers.current.size < 2) drag.current = null;
      return;
    }
    const px = pxOf(e.clientX);
    if (!cancel && d.mode === "brush" && d.moved && Math.abs(px - d.x0) > 8) {
      const a = tAtPx(Math.min(d.x0, px));
      const b = tAtPx(Math.max(d.x0, px));
      onView(a, b);
      setHover(null);
    } else if (!cancel && (d.mode === "pan" || d.mode === "brush") && !d.moved) hoverAt(px);
    setBrush(null);
    setPanning(false);
    drag.current = null;
  }

  // A roda faz zoom (precisa de listener não passivo para segurar a rolagem da página).
  const zoomWheel = useRef<(e: WheelEvent) => void>(() => undefined);
  zoomWheel.current = (e: WheelEvent) => {
    if (!full && !e.ctrlKey && !e.metaKey) return; // gráfico pequeno: a roda continua rolando a página
    e.preventDefault();
    const rect = svg.current!.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    const frac = Math.min(1, Math.max(0, (px - M.l) / plotW));
    const factor = Math.exp(e.deltaY * 0.0022);
    onView(...zoomAround(va, vb, factor, frac, from, to));
  };
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const h = (e: WheelEvent) => zoomWheel.current(e);
    el.addEventListener("wheel", h, { passive: false });
    return () => el.removeEventListener("wheel", h);
  }, []);

  const hp = hover !== null && hover < pts.length ? pts[hover] : null;
  const hv = hp ? metric.get(hp) : null;
  const hpIn = !!hp && hp.timestamp >= va && hp.timestamp <= vb;
  const unit = metric.unit ? ` ${metric.unit}` : "";
  const extNear = hp && extPts && extPts.length ? extPts.reduce((a, b) => (Math.abs(b.t - hp.timestamp) < Math.abs(a.t - hp.timestamp) ? b : a)) : null;
  const nManual = waterings.filter((w) => w.manual).length;
  const label = pts.length
    ? `Gráfico de ${metric.label}, de ${dateTime(va)} a ${dateTime(vb)}. ${waterings.length} ${waterings.length === 1 ? "rega" : "regas"} no período (${waterings.length - nManual} automáticas, ${nManual} manuais).`
    : `Gráfico de ${metric.label} sem leituras no período.`;
  const showLast = lastPt && !hpIn && lastPt.timestamp >= va && lastPt.timestamp <= vb && metric.get(lastPt) !== null;
  const clip = `c${uid}`;

  // A dica mede o próprio tamanho e se encaixa dentro do gráfico: não passa das laterais e, sem espaço em cima, vai para baixo do ponto.
  useLayoutEffect(() => {
    const el = tipEl.current;
    if (el && (el.offsetWidth !== tipDim.w || el.offsetHeight !== tipDim.h)) setTipDim({ w: el.offsetWidth, h: el.offsetHeight });
  });
  const tipGap = 12;
  const tipEdge = 4;
  let tipLeft = 0;
  let tipTop = 0;
  if (hpIn && hv !== null) {
    const ax = x(hp!.timestamp);
    const ay = y(hv);
    tipLeft = Math.min(Math.max(ax, tipDim.w / 2 + tipEdge), Math.max(tipDim.w / 2 + tipEdge, W - tipDim.w / 2 - tipEdge));
    const above = ay - tipGap - tipDim.h;
    tipTop = above >= tipEdge ? above : Math.min(ay + tipGap, Math.max(tipEdge, H - tipDim.h - tipEdge));
  }

  return (
    <div className={`chart-plot${full ? " full" : ""}`} ref={box}>
      <svg
        ref={svg}
        className={`${brush ? "brushing" : ""}${panning ? " panning" : ""}`}
        viewBox={`0 0 ${W} ${H}`}
        style={full ? { height: H } : undefined}
        role="img"
        aria-label={label}
        onPointerMove={onPointerMove}
        onPointerDown={onPointerDown}
        onPointerUp={(e) => end(e, false)}
        onPointerCancel={(e) => end(e, true)}
        onPointerLeave={(e) => e.pointerType === "mouse" && !drag.current && setHover(null)}
        onDoubleClick={onReset}
        onContextMenu={(e) => e.preventDefault()}
      >
        <defs>
          <linearGradient id={`a${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--c-u)" stopOpacity=".22" />
            <stop offset="1" stopColor="var(--c-u)" stopOpacity="0" />
          </linearGradient>
          <pattern id={`g${uid}`} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="7" stroke="var(--harvest)" strokeWidth="1.8" opacity=".32" />
          </pattern>
          <clipPath id={clip}>
            <rect x={M.l} y={M.t - 3} width={plotW} height={base - M.t + 6} />
          </clipPath>
        </defs>

        {ticks.map((v) => (
          <g key={v}>
            <line x1={M.l} x2={W - M.r} y1={y(v)} y2={y(v)} stroke="var(--c-grid)" />
            <text x={M.l - 10} y={y(v) + 4} textAnchor="end" fontSize="12" fill="var(--c-axis)">{num(v + 0, digits)}</text>
          </g>
        ))}
        {tickTimes.map((k) => (
          <g key={k.t}>
            <line x1={x(k.t)} x2={x(k.t)} y1={M.t} y2={base} stroke="var(--c-grid)" opacity=".45" />
            <text x={x(k.t)} y={H - 9} textAnchor="middle" fontSize="12" fill="var(--c-axis)" fontWeight={k.step >= 864e5 || isMidnight(k.t) ? 600 : 400}>{fmtTick(k)}</text>
          </g>
        ))}

        <g clipPath={`url(#${clip})`}>
          {metric.zone && yMin < 0 && <rect x={M.l} y={y(0)} width={plotW} height={Math.max(0, base - y(0))} fill="var(--c-zone)" opacity=".7" />}
          {gaps.map(([a, b], i) => {
            if (b < va || a > vb) return null;
            const xa = x(a);
            const w = Math.max(2, x(b) - xa);
            const min = Math.round((b - a) / 60e3);
            const dur = min >= 120 ? `${Math.round(min / 60)} h` : `${min} min`;
            // o rótulo fica no pedaço visível da lacuna
            const l = Math.max(xa, M.l);
            const r = Math.min(xa + w, W - M.r);
            return (
              <g key={i}>
                <rect x={xa} y={M.t} width={w} height={base - M.t} fill="var(--harvest)" opacity=".06" />
                <rect x={xa} y={M.t} width={w} height={base - M.t} fill={`url(#g${uid})`} stroke="var(--harvest)" strokeWidth="1" strokeDasharray="4 3" strokeOpacity=".4">
                  <title>Sem leituras de {dateTime(a)} a {dateTime(b)}</title>
                </rect>
                {r - l >= 64 && (
                  <text x={(l + r) / 2} y={(M.t + base) / 2} textAnchor="middle" fontSize="12" fontWeight="600" fill="var(--text)" stroke="var(--surface)" strokeWidth="4" paintOrder="stroke" pointerEvents="none">
                    <tspan x={(l + r) / 2}>Sem dados</tspan>
                    <tspan x={(l + r) / 2} dy="15" fontWeight="400">{dur}</tspan>
                  </text>
                )}
              </g>
            );
          })}

          {metric.zone && <line x1={M.l} x2={W - M.r} y1={y(0)} y2={y(0)} stroke="var(--tomato)" strokeWidth="1.5" />}

          {mainSegs.map((s, i) => (
            <path key={`a${i}`} d={`${line(s, metric.get)}L${x(s[s.length - 1].timestamp).toFixed(1)},${base}L${x(s[0].timestamp).toFixed(1)},${base}Z`} fill={`url(#a${uid})`} />
          ))}
          {ext && extPath && <path d={extPath} fill="none" stroke="var(--c-ext)" strokeWidth="1.8" strokeDasharray="5 4" strokeLinejoin="round" />}
          {predSegs.map((s, i) => (
            <path key={`p${i}`} d={line(s, metric.pred!)} fill="none" stroke="var(--c-pred)" strokeWidth="1.6" strokeDasharray="5 4" strokeLinejoin="round" />
          ))}
          {mainSegs.map((s, i) => (
            <path key={`u${i}`} d={line(s, metric.get)} fill="none" stroke="var(--c-u)" strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" />
          ))}

          {pts.length > 0 &&
            waterings.map((w) =>
              w.t < va || w.t > vb ? null : (
                <g key={w.id}>
                  {w.manual ? (
                    <circle cx={x(w.t)} cy={yAtTime(w.t)} r="5" fill="var(--surface)" stroke="var(--rega-mark)" strokeWidth="2.5" />
                  ) : (
                    <circle cx={x(w.t)} cy={yAtTime(w.t)} r="5" fill="var(--rega-mark)" stroke="#fff" strokeWidth="2" />
                  )}
                </g>
              ),
            )}
        </g>

        {showLast && <circle cx={x(lastPt!.timestamp)} cy={y(metric.get(lastPt!)!)} r="4.5" fill="var(--c-u)" stroke="var(--c-dot)" strokeWidth="2" />}
        {hpIn && hv !== null && (
          <g>
            <line x1={x(hp!.timestamp)} x2={x(hp!.timestamp)} y1={M.t} y2={base} stroke="var(--text)" strokeWidth="1" opacity=".35" />
            <circle cx={x(hp!.timestamp)} cy={y(hv)} r="5" fill="var(--c-u)" stroke="var(--c-dot)" strokeWidth="2" />
          </g>
        )}
        {brush && (
          <rect className="brush" x={Math.min(brush[0], brush[1])} y={M.t} width={Math.abs(brush[1] - brush[0])} height={base - M.t} rx="4" />
        )}
      </svg>
      {hpIn && hv !== null && (
        <div className="tip" ref={tipEl} style={{ left: tipLeft, top: tipTop, visibility: tipDim.w ? "visible" : "hidden" }} role="status">
          <b>{dateTime(hp!.timestamp)}</b>
          {metric.short} {num(hv, metric.digits)}{unit}
          {metric.pred && metric.pred(hp!) !== null ? ` · previsto ${num(metric.pred(hp!), metric.digits)}` : ""}
          {ext && extNear ? ` · Open-Meteo ${num(extNear.v, metric.digits)}${unit}` : ""}
          {(hp!.pumpDurationMs ?? 0) > 0 ? (/manual/i.test(hp!.event ?? "") ? " · rega manual" : " · rega") : ""}
        </div>
      )}
    </div>
  );
}

export function UChart({ readings, events, from, to, metric = U_METRIC, ext = null, note = true }: Props) {
  const [view, setView] = useState<View | null>(null);
  const [full, setFull] = useState(false);

  const pts = useMemo(() => readings.filter((r) => r.timestamp >= from && r.timestamp <= to && metric.get(r) !== null), [readings, from, to, metric]);

  // Regas: os eventos (automáticas e manuais) e, para o que veio só como leitura com bomba, a própria leitura.
  const waterings = useMemo(() => {
    const marks: Water[] = [];
    for (const e of events ?? []) {
      if (e.kind === "rega" && e.timestamp >= from && e.timestamp <= to) marks.push({ id: e.id, t: e.timestamp, manual: /manual/i.test(e.text) });
    }
    for (const r of readings) {
      if ((r.pumpDurationMs ?? 0) > 0 && r.timestamp >= from && r.timestamp <= to && !marks.some((m) => Math.abs(m.t - r.timestamp) < 120e3)) {
        marks.push({ id: r.id, t: r.timestamp, manual: /manual/i.test(r.event ?? "") });
      }
    }
    return marks.sort((a, b) => a.t - b.t);
  }, [events, readings, from, to]);

  // O período da tela anda (a visão geral avança com o relógio); o zoom só recomeça quando o tamanho dele muda.
  const rangeKey = Math.round((to - from) / 60e3);
  useEffect(() => setView(null), [rangeKey, metric.id]);

  const [va, vb]: View = view ? clampView(view[0], view[1], from, to) : [from, to];
  const zoomed = !isWhole(va, vb, from, to);
  const canIn = vb - va > MIN_SPAN * 1.01;
  const setWindow = (a: number, b: number) => {
    const [x, y] = clampView(a, b, from, to);
    setView(isWhole(x, y, from, to) ? null : [x, y]);
  };
  const reset = () => setView(null);
  const zoomIn = () => setWindow(...zoomAround(va, vb, 0.5, 0.5, from, to));
  const zoomOut = () => setWindow(...zoomAround(va, vb, 2, 0.5, from, to));

  // atalhos do painel de tela cheia
  function onKey(e: React.KeyboardEvent) {
    if (e.key === "+" || e.key === "=") zoomIn();
    else if (e.key === "-" || e.key === "_") zoomOut();
    else if (e.key === "0") reset();
    else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && zoomed) {
      const step = (vb - va) * 0.25 * (e.key === "ArrowLeft" ? -1 : 1);
      setWindow(va + step, vb + step);
    } else return;
    e.preventDefault();
  }

  const tools = (expand: boolean) => (
    <Tools zoomed={zoomed} canIn={canIn} span={vb - va} onIn={zoomIn} onOut={zoomOut} onReset={reset} onExpand={expand ? () => setFull(true) : undefined} />
  );
  const plot = (isFull: boolean) => (
    <Plot pts={pts} waterings={waterings} metric={metric} ext={ext} from={from} to={to} view={[va, vb]} zoomed={zoomed} full={isFull} onView={setWindow} onReset={reset} />
  );

  return (
    <div className="chart-wrap">
      <div className="chart-top">
        <Legend metric={metric} ext={ext} />
        {tools(true)}
      </div>
      {plot(false)}
      {zoomed && <ChartNavigator pts={pts} metric={metric} from={from} to={to} view={[va, vb]} onView={setWindow} />}
      {note && <p className="note">Áreas hachuradas indicam intervalos sem leituras{metric.zone ? ". A faixa rosada é a zona de irrigação (u abaixo de 0)" : ""}.</p>}
      {full && (
        <ChartFullscreen
          title={metric.label}
          subtitle={`${dateTime(from)} a ${dateTime(to)}`}
          tools={tools(false)}
          legend={<Legend metric={metric} ext={ext} />}
          navigator={zoomed ? <ChartNavigator pts={pts} metric={metric} from={from} to={to} view={[va, vb]} onView={setWindow} /> : undefined}
          onClose={() => setFull(false)}
          onKey={onKey}
        >
          {plot(true)}
        </ChartFullscreen>
      )}
    </div>
  );
}
