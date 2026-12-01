import { useEffect, useMemo, useRef, useState } from "react";
import type { StationEvent } from "../services/readings/types";

const TZ = "America/Fortaleza";
const dayKey = (t: number) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(t); // aaaa-mm-dd
const dm = (t: number) => new Intl.DateTimeFormat("pt-BR", { timeZone: TZ, day: "2-digit", month: "2-digit" }).format(t);
const weekday = (t: number) => new Intl.DateTimeFormat("pt-BR", { timeZone: TZ, weekday: "short" }).format(t).replace(".", "");
const longDay = (t: number) => new Intl.DateTimeFormat("pt-BR", { timeZone: TZ, weekday: "long", day: "numeric", month: "long" }).format(t);

interface Bucket {
  key: string;
  t: number;
  rega: number;
  warn: number;
  other: number;
  /** o que há dentro de "outros eventos", por tipo */
  detail: Record<string, number>;
}

const plain = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

// O que a estação registra além de regas e conexão: rótulo no singular e seu plural.
const PLURAL: Record<string, string> = {
  "reinício": "reinícios",
  "leitura manual": "leituras manuais",
  "decisão do modelo": "decisões do modelo",
  "não regou": "não regou",
  "calibração": "calibrações",
  "outro registro": "outros registros",
};
function otherKind(e: StationEvent): string {
  if (e.kind === "reinicio") return "reinício";
  if (e.kind === "leitura-manual") return "leitura manual";
  if (e.kind === "decisao") return "decisão do modelo";
  const t = plain(e.text);
  if (t.startsWith("nao regou")) return "não regou";
  if (t.startsWith("calibracao")) return "calibração";
  return "outro registro";
}

// Escala "bonita" para o eixo: 0 até um máximo redondo, em 4 intervalos iguais.
function niceMax(v: number) {
  const steps = [4, 8, 12, 20, 40, 60, 80, 100, 200, 400, 800];
  return steps.find((s) => s >= v) ?? Math.ceil(v / 4) * 4;
}

// Atividade por dia: regas (azul), conexão e lacunas (âmbar) e decisões/registros (verde).
export function DayBars({ events, days, now }: { events: StationEvent[]; days: number; now: number }) {
  const [hover, setHover] = useState<number | null>(null);

  const buckets = useMemo(() => {
    const all: Bucket[] = [];
    for (let i = days - 1; i >= 0; i--) {
      const t = now - i * 86400e3;
      all.push({ key: dayKey(t), t, rega: 0, warn: 0, other: 0, detail: {} });
    }
    const byKey = new Map(all.map((b) => [b.key, b]));
    for (const e of events) {
      const b = byKey.get(dayKey(e.timestamp));
      if (!b) continue;
      if (e.kind === "rega") b.rega++;
      else if (e.kind === "conexao" || e.kind === "inferido") b.warn++;
      else {
        b.other++;
        const k = otherKind(e);
        b.detail[k] = (b.detail[k] ?? 0) + 1;
      }
    }
    // Não deixa dias vazios do começo "espremendo" as barras: começa no primeiro dia com evento (mínimo 7 dias).
    const firstWithData = all.findIndex((b) => b.rega + b.warn + b.other > 0);
    const start = firstWithData < 0 ? 0 : Math.min(firstWithData, Math.max(0, all.length - 7));
    return all.slice(start);
  }, [events, days, now]);

  const totals = buckets.reduce((a, b) => ({ rega: a.rega + b.rega, warn: a.warn + b.warn, other: a.other + b.other }), { rega: 0, warn: 0, other: 0 });
  const peak = Math.max(0, ...buckets.map((b) => b.rega + b.warn + b.other));
  const max = niceMax(Math.max(4, peak));

  // largura real em pixels: o texto tem o mesmo tamanho em qualquer tela
  const svgRef = useRef<SVGSVGElement>(null);
  const chartRef = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(600);
  useEffect(() => {
    const el = svgRef.current?.parentElement;
    if (!el) return;
    const measure = () => setW(Math.max(280, Math.round(el.getBoundingClientRect().width)));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = Math.min(260, Math.max(200, Math.round(W * 0.38)));
  const m = { l: 34, r: 8, t: 10, b: 36 };
  const bw = (W - m.l - m.r) / buckets.length;
  const barW = Math.min(44, bw * 0.66);
  const y = (v: number) => m.t + (1 - v / max) * (H - m.t - m.b);
  const labelEvery = buckets.length <= 10 ? 1 : buckets.length <= 16 ? 2 : Math.ceil(buckets.length / 8);
  const todayKey = dayKey(now);
  const ticks = [0, 1, 2, 3, 4].map((i) => (max * i) / 4);

  function indexAt(e: React.PointerEvent<SVGSVGElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const i = Math.floor((px - m.l) / bw);
    return i >= 0 && i < buckets.length ? i : null;
  }
  // Mouse: acompanha o ponteiro. Toque: um toque fixa o dia e outro toque no mesmo dia (ou fora) fecha.
  function onMove(e: React.PointerEvent<SVGSVGElement>) {
    if (e.pointerType === "mouse") setHover(indexAt(e));
  }
  function onDown(e: React.PointerEvent<SVGSVGElement>) {
    const i = indexAt(e);
    setHover(e.pointerType === "mouse" ? i : (prev) => (prev === i ? null : i));
  }
  useEffect(() => {
    if (hover === null) return;
    const close = (ev: PointerEvent) => {
      if (!chartRef.current?.contains(ev.target as Node)) setHover(null);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [hover]);

  const hb = hover !== null ? buckets[hover] : null;
  const hx = hover !== null ? m.l + hover * bw + bw / 2 : 0;

  return (
    <div className="daybars">
      <div className="daybars-legend" role="list">
        <div role="listitem"><b className="num">{totals.rega}</b><span><i className="sw sw-r" />Regas</span></div>
        <div role="listitem"><b className="num">{totals.warn}</b><span><i className="sw sw-y" />Conexão e lacunas</span></div>
        <div role="listitem"><b className="num">{totals.other}</b><span><i className="sw sw-g" />Outros eventos</span></div>
      </div>
      <div className="daybars-chart" ref={chartRef}>
        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label={`Eventos por dia, de ${dm(buckets[0].t)} a ${dm(buckets[buckets.length - 1].t)}. ${totals.rega} regas, ${totals.warn} de conexão ou lacuna e ${totals.other} outros eventos.`}
          onPointerMove={onMove}
          onPointerDown={onDown}
          onPointerLeave={(e) => e.pointerType === "mouse" && setHover(null)}
          onContextMenu={(e) => e.preventDefault()}
        >
          {ticks.map((v) => (
            <g key={v}>
              <line x1={m.l} x2={W - m.r} y1={y(v)} y2={y(v)} stroke="var(--c-grid)" strokeDasharray={v === 0 ? undefined : "3 4"} />
              <text x={m.l - 8} y={y(v) + 4} textAnchor="end" fontSize="12" fill="var(--c-axis)">{v}</text>
            </g>
          ))}
          {buckets.map((b, i) => {
            const cx = m.l + i * bw + bw / 2;
            const x = cx - barW / 2;
            const total = b.rega + b.warn + b.other;
            const isToday = b.key === todayKey;
            const dim = hover !== null && hover !== i ? 0.45 : 1;
            return (
              <g key={b.key} opacity={dim}>
                {hover === i && <rect x={m.l + i * bw} y={m.t} width={bw} height={H - m.t - m.b} fill="var(--c-grid)" opacity=".6" rx="6" />}
                {b.other > 0 && <rect x={x} y={y(total)} width={barW} height={y(b.rega + b.warn) - y(total)} rx="3" fill="var(--c-u)" opacity=".8" />}
                {b.warn > 0 && <rect x={x} y={y(b.rega + b.warn)} width={barW} height={y(b.rega) - y(b.rega + b.warn)} fill="var(--harvest)" />}
                {b.rega > 0 && <rect x={x} y={y(b.rega)} width={barW} height={y(0) - y(b.rega)} fill="var(--sky)" />}
                {total === 0 && <rect x={x} y={y(0) - 2} width={barW} height="2" rx="1" fill="var(--c-grid)" />}
                {(buckets.length - 1 - i) % labelEvery === 0 && (
                  <text x={cx} y={H - 20} textAnchor="middle" fontSize="12" fill="var(--c-axis)" fontWeight={isToday ? 700 : 400}>
                    <tspan x={cx}>{isToday ? "hoje" : weekday(b.t)}</tspan>
                    <tspan x={cx} dy="14" fontSize="11">{dm(b.t)}</tspan>
                  </text>
                )}
              </g>
            );
          })}
        </svg>
        {hb && (
          <div className="tip daybars-tip" style={hx > W / 2 ? { right: `${(1 - hx / W) * 100}%`, top: 0 } : { left: `${(hx / W) * 100}%`, top: 0 }} role="status">
            <b>{longDay(hb.t).replace(/^./, (c) => c.toUpperCase())}</b>
            <span><i className="sw sw-r" />Regas {hb.rega}</span>
            <span><i className="sw sw-y" />Conexão e lacunas {hb.warn}</span>
            <span><i className="sw sw-g" />Outros eventos {hb.other}</span>
            {Object.entries(hb.detail).sort((a, b) => b[1] - a[1]).map(([k, n]) => (
              <span key={k} className="sub">{n} {n === 1 ? k : PLURAL[k]}</span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
