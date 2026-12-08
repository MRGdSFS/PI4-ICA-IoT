import { useEffect, useId, useMemo, useRef, useState } from "react";
import { dateTime, dayOnly, num, timeOnly } from "../services/readings/format";
import { GAP_MS, metricById, type Metric } from "../services/readings/metrics";
import type { Reading, StationEvent } from "../services/readings/types";
import type { ExtPoint } from "../services/weather/history";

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

export function UChart({ readings, events, from, to, metric = U_METRIC, ext = null, note = true }: Props) {
  const uid = useId().replace(/:/g, "");
  const ref = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  // O desenho usa a largura real em pixels: o texto tem o mesmo tamanho em qualquer tela.
  const [W, setW] = useState(600);
  useEffect(() => {
    const el = ref.current?.parentElement;
    if (!el) return;
    const measure = () => setW(Math.max(280, Math.round(el.getBoundingClientRect().width)));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = Math.min(340, Math.max(230, Math.round(W * 0.5)));

  const pts = useMemo(() => readings.filter((r) => r.timestamp >= from && r.timestamp <= to && metric.get(r) !== null), [readings, from, to, metric]);
  const extPts = ext?.points;

  const { ticks, digits, yMin, yMax } = useMemo(() => {
    let lo = Infinity;
    let hi = -Infinity;
    const eat = (v: number | null) => {
      if (v === null) return;
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    };
    for (const p of pts) {
      eat(metric.get(p));
      if (metric.pred) eat(metric.pred(p));
    }
    for (const p of extPts ?? []) eat(p.v);
    if (!Number.isFinite(lo)) {
      lo = 0;
      hi = 1;
    }
    if (metric.anchors) {
      lo = Math.min(lo - 0.08, metric.anchors[0]);
      hi = Math.max(hi + 0.05, metric.anchors[1]);
    } else {
      const pad = (hi - lo || 1) * 0.12;
      lo -= pad;
      hi += pad;
    }
    const t = niceTicks(lo, hi);
    return { ticks: t.ticks, digits: t.digits, yMin: t.ticks[0], yMax: t.ticks[t.ticks.length - 1] };
  }, [pts, extPts, metric]);

  const x = (t: number) => M.l + ((t - from) / (to - from)) * (W - M.l - M.r);
  const y = (v: number) => M.t + (1 - (v - yMin) / (yMax - yMin || 1)) * (H - M.t - M.b);
  const base = H - M.b;

  const stride = Math.max(1, Math.floor(pts.length / 420));
  const drawn = pts.filter((_, i) => i % stride === 0);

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

  // Regas: os eventos (automáticas e manuais) e, para o que veio só como leitura com bomba, a própria leitura.
  const waterings = useMemo(() => {
    const marks: { id: string; t: number; manual: boolean }[] = [];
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
  const nManual = waterings.filter((w) => w.manual).length;
  // altura do marcador: o valor da leitura mais próxima no tempo
  const yAtTime = (t: number) => {
    let best: Reading | null = null;
    for (const p of pts) if (!best || Math.abs(p.timestamp - t) < Math.abs(best.timestamp - t)) best = p;
    return best ? y(metric.get(best) ?? yMin) : y(yMin);
  };
  const lastPt = pts.length ? pts[pts.length - 1] : null;

  const span = to - from;
  const tickTimes = Array.from({ length: 5 }, (_, i) => from + (span * i) / 4);
  const fmtTick = (t: number) => (span <= 36 * 3600e3 ? timeOnly(t) : dayOnly(t));

  // No toque, o ponto fica marcado ao soltar o dedo; um toque fora do gráfico fecha.
  useEffect(() => {
    if (hover === null) return;
    const close = (ev: PointerEvent) => {
      if (!ref.current?.parentElement?.contains(ev.target as Node)) setHover(null);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [hover]);

  function onMove(e: React.PointerEvent<SVGSVGElement>) {
    const rect = ref.current!.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    const t = from + ((px - M.l) / (W - M.l - M.r)) * (to - from);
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

  const hp = hover !== null && hover < pts.length ? pts[hover] : null;
  const hv = hp ? metric.get(hp) : null;
  const unit = metric.unit ? ` ${metric.unit}` : "";
  const extNear = hp && extPts && extPts.length ? extPts.reduce((a, b) => (Math.abs(b.t - hp.timestamp) < Math.abs(a.t - hp.timestamp) ? b : a)) : null;
  const label = pts.length
    ? `Gráfico de ${metric.label}, de ${dateTime(from)} a ${dateTime(to)}. ${waterings.length} ${waterings.length === 1 ? "rega" : "regas"} no período (${waterings.length - nManual} automáticas, ${nManual} manuais).`
    : `Gráfico de ${metric.label} sem leituras no período.`;

  return (
    <div className="chart-wrap">
      <div className="legend" aria-hidden="true">
        <span><i style={{ borderColor: "var(--c-u)" }} />{metric.label} (estação)</span>
        {metric.pred && <span><i style={{ borderColor: "var(--c-pred)", borderTopStyle: "dashed" }} />{metric.predLabel}</span>}
        {ext && <span><i style={{ borderColor: "var(--c-ext)", borderTopStyle: "dashed" }} />{ext.label}</span>}
        {metric.zone && <span><i style={{ borderColor: "var(--tomato)" }} />limiar (u = 0)</span>}
        <span><i className="dot-y" />rega automática</span>
        <span><i className="dot-m" />rega manual</span>
      </div>
      <svg ref={ref} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={(e) => e.pointerType === "mouse" && setHover(null)} onContextMenu={(e) => e.preventDefault()}>
        <defs>
          <linearGradient id={`a${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--c-u)" stopOpacity=".22" />
            <stop offset="1" stopColor="var(--c-u)" stopOpacity="0" />
          </linearGradient>
          <pattern id={`g${uid}`} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="7" stroke="var(--harvest)" strokeWidth="1.8" opacity=".32" />
          </pattern>
        </defs>

        {metric.zone && yMin < 0 && <rect x={M.l} y={y(0)} width={W - M.l - M.r} height={base - y(0)} fill="var(--c-zone)" opacity=".7" />}
        {ticks.map((v) => (
          <g key={v}>
            <line x1={M.l} x2={W - M.r} y1={y(v)} y2={y(v)} stroke="var(--c-grid)" />
            <text x={M.l - 10} y={y(v) + 4} textAnchor="end" fontSize="12" fill="var(--c-axis)">{num(v + 0, digits)}</text>
          </g>
        ))}
        {tickTimes.map((t, i) => (
          <text key={i} x={x(t)} y={H - 9} textAnchor={i === 0 ? "start" : i === 4 ? "end" : "middle"} fontSize="12" fill="var(--c-axis)">{fmtTick(t)}</text>
        ))}
        {gaps.map(([a, b], i) => {
          const w = Math.max(2, x(b) - x(a));
          const min = Math.round((b - a) / 60e3);
          const dur = min >= 120 ? `${Math.round(min / 60)} h` : `${min} min`;
          return (
            <g key={i}>
              <rect x={x(a)} y={M.t} width={w} height={base - M.t} fill="var(--harvest)" opacity=".06" />
              <rect x={x(a)} y={M.t} width={w} height={base - M.t} fill={`url(#g${uid})`} stroke="var(--harvest)" strokeWidth="1" strokeDasharray="4 3" strokeOpacity=".4">
                <title>Sem leituras de {dateTime(a)} a {dateTime(b)}</title>
              </rect>
              {w >= 64 && (
                <text x={x(a) + w / 2} y={(M.t + base) / 2} textAnchor="middle" fontSize="12" fontWeight="600" fill="var(--text)" stroke="var(--surface)" strokeWidth="4" paintOrder="stroke" pointerEvents="none">
                  <tspan x={x(a) + w / 2}>Sem dados</tspan>
                  <tspan x={x(a) + w / 2} dy="15" fontWeight="400">{dur}</tspan>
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
          waterings.map((w) => (
            <g key={w.id}>
              {w.manual ? (
                <circle cx={x(w.t)} cy={yAtTime(w.t)} r="5" fill="var(--surface)" stroke="var(--rega-mark)" strokeWidth="2.5" />
              ) : (
                <circle cx={x(w.t)} cy={yAtTime(w.t)} r="5" fill="var(--rega-mark)" stroke="#fff" strokeWidth="2" />
              )}
            </g>
          ))}

        {lastPt && !hp && metric.get(lastPt) !== null && <circle cx={x(lastPt.timestamp)} cy={y(metric.get(lastPt)!)} r="4.5" fill="var(--c-u)" stroke="var(--c-dot)" strokeWidth="2" />}
        {hp && hv !== null && (
          <g>
            <line x1={x(hp.timestamp)} x2={x(hp.timestamp)} y1={M.t} y2={base} stroke="var(--text)" strokeWidth="1" opacity=".35" />
            <circle cx={x(hp.timestamp)} cy={y(hv)} r="5" fill="var(--c-u)" stroke="var(--c-dot)" strokeWidth="2" />
          </g>
        )}
      </svg>
      {hp && hv !== null && (
        <div className="tip" style={{ left: `${Math.min(86, Math.max(14, (x(hp.timestamp) / W) * 100))}%`, top: `${(y(hv) / H) * 100}%` }} role="status">
          <b>{dateTime(hp.timestamp)}</b>
          {metric.short} {num(hv, metric.digits)}{unit}
          {metric.pred && metric.pred(hp) !== null ? ` · previsto ${num(metric.pred(hp), metric.digits)}` : ""}
          {ext && extNear ? ` · Open-Meteo ${num(extNear.v, metric.digits)}${unit}` : ""}
          {(hp.pumpDurationMs ?? 0) > 0 ? (/manual/i.test(hp.event ?? "") ? " · rega manual" : " · rega") : ""}
        </div>
      )}
      {note && <p className="note">Áreas hachuradas indicam intervalos sem leituras{metric.zone ? ". A faixa rosada é a zona de irrigação (u abaixo de 0)" : ""}.</p>}
    </div>
  );
}
