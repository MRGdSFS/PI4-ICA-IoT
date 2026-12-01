import { useState } from "react";
import { Icons } from "../../components/icons";
import { useStore } from "../../services/readings/context";
import { dateTime, timeOnly } from "../../services/readings/format";
import type { EventKind, StationEvent } from "../../services/readings/types";

const ICON: Record<EventKind, () => JSX.Element> = {
  rega: Icons.drop,
  reinicio: Icons.power,
  conexao: Icons.wifi,
  "leitura-manual": Icons.eye,
  decisao: Icons.check,
  ajuste: Icons.check,
  inferido: Icons.gap,
};

export const LABEL: Record<EventKind, string> = {
  rega: "Bomba acionada",
  reinicio: "Reinício",
  conexao: "Conexão",
  "leitura-manual": "Leitura manual",
  decisao: "Decisão do modelo",
  ajuste: "Registro da estação",
  inferido: "Inferido",
};

const dayLabel = (ts: number, now: number) => {
  const fmt = (t: number) => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Fortaleza", day: "2-digit", month: "2-digit", year: "numeric" }).format(t);
  if (fmt(ts) === fmt(now)) return "Hoje";
  if (fmt(ts) === fmt(now - 86400e3)) return "Ontem";
  return new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Fortaleza", weekday: "long", day: "numeric", month: "long" }).format(ts);
};

const fullDate = (t: number) => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Fortaleza", dateStyle: "full", timeStyle: "medium" }).format(t);

function Item({ e, compact }: { e: StationEvent; compact?: boolean }) {
  const I = ICON[e.kind];
  const [open, setOpen] = useState(false);
  const body = (
    <>
      <span className={`mark ${e.kind}`}><I /></span>
      <span>
        <span className="what">{e.text}</span>
        <span className="meta">{e.observed ? LABEL[e.kind] : "Inferido pela falta de dados"}</span>
      </span>
      <span className="when">{compact ? dateTime(e.timestamp) : timeOnly(e.timestamp)}</span>
    </>
  );
  if (compact) return <li><div className="tl-row">{body}</div></li>;
  return (
    <li>
      <button className="tl-row" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{body}</button>
      {open && (
        <dl className="tl-detail">
          <dt>Quando</dt><dd>{fullDate(e.timestamp)}</dd>
          <dt>Tipo</dt><dd>{LABEL[e.kind]}</dd>
          <dt>Origem</dt><dd>{e.observed ? "Observado pela estação" : "Inferido pela falta de dados. A estação pode ter operado sem rede"}</dd>
        </dl>
      )}
    </li>
  );
}

export function EventList({ events, compact }: { events: StationEvent[]; compact?: boolean }) {
  const { now } = useStore();
  if (!events.length) return <p className="note">Nenhum evento neste filtro.</p>;
  if (compact) return <ul className="tl">{events.map((e) => <Item key={e.id} e={e} compact />)}</ul>;

  const groups: { day: string; items: StationEvent[] }[] = [];
  for (const e of events) {
    const d = dayLabel(e.timestamp, now);
    const g = groups[groups.length - 1];
    if (g && g.day === d) g.items.push(e);
    else groups.push({ day: d, items: [e] });
  }
  return (
    <>
      {groups.map((g) => (
        <div key={g.day}>
          <p className="day">{g.day}</p>
          <ul className="tl">{g.items.map((e) => <Item key={e.id} e={e} />)}</ul>
        </div>
      ))}
    </>
  );
}
