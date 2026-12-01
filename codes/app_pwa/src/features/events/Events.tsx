import { useMemo, useState } from "react";
import { Banners, Empty, PageHeader, Skeleton } from "../../components/common";
import { DayBars } from "../../components/DayBars";
import { Icons } from "../../components/icons";
import { Pagination } from "../../components/Pagination";
import { useStore } from "../../services/readings/context";
import { downloadCsv } from "../../services/readings/csv";
import { dateTime } from "../../services/readings/format";
import type { EventKind } from "../../services/readings/types";
import { EventList, LABEL } from "./EventList";

type Filter = "todos" | EventKind;
type Range = "24h" | "7d" | "30d" | "tudo";

const FILTERS: { id: Filter; label: string }[] = [
  { id: "todos", label: "Todos" },
  { id: "rega", label: "Regas" },
  { id: "conexao", label: "Conexão" },
  { id: "decisao", label: "Decisões" },
  { id: "leitura-manual", label: "Manuais" },
  { id: "ajuste", label: "Registros" },
  { id: "reinicio", label: "Reinícios" },
  { id: "inferido", label: "Lacunas" },
];
const RANGES: { id: Range; label: string; days: number }[] = [
  { id: "24h", label: "24 horas", days: 1 },
  { id: "7d", label: "7 dias", days: 7 },
  { id: "30d", label: "30 dias", days: 30 },
  { id: "tudo", label: "Tudo", days: 30 },
];

function Stat({ title, value, detail, icon: Ico, tone }: { title: string; value: string; detail: string; icon: () => JSX.Element; tone: "g" | "t" | "s" | "y" }) {
  return (
    <div className="card kpi">
      <div className="kpi-head">
        <span className={`kpi-ico ${tone}`} aria-hidden="true"><Ico /></span>
        <div className="top">{title}</div>
      </div>
      <div className="value num">{value}</div>
      <p className="detail">{detail}</p>
    </div>
  );
}

export function Events() {
  const s = useStore();
  const [filter, setFilter] = useState<Filter>("todos");
  const [range, setRange] = useState<Range>("30d");
  const [query, setQuery] = useState("");
  const [newestFirst, setNewestFirst] = useState(true);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const rangeDef = RANGES.find((r) => r.id === range)!;
  const inRange = useMemo(
    () => (range === "tudo" ? s.events : s.events.filter((e) => e.timestamp >= s.now - rangeDef.days * 86400e3)),
    [s.events, s.now, range, rangeDef.days],
  );

  const counts = useMemo(() => {
    const c: Record<string, number> = { todos: inRange.length };
    for (const e of inRange) c[e.kind] = (c[e.kind] ?? 0) + 1;
    return c;
  }, [inRange]);

  const q = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    let list = filter === "todos" ? inRange : inRange.filter((e) => e.kind === filter);
    if (q) list = list.filter((e) => e.text.toLowerCase().includes(q) || LABEL[e.kind].toLowerCase().includes(q));
    return newestFirst ? list : [...list].reverse();
  }, [inRange, filter, q, newestFirst]);

  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const curPage = Math.min(page, pages);
  const visible = filtered.slice((curPage - 1) * pageSize, curPage * pageSize);
  const reset = () => setPage(1);
  const daysShown = Math.max(1, rangeDef.days);

  function exportCsv() {
    downloadCsv(
      "sit-eventos.csv",
      ["Data e hora", "Tipo", "Evento", "Origem"],
      filtered.map((e) => [dateTime(e.timestamp), LABEL[e.kind], e.text, e.observed ? "Observado pela estação" : "Inferido"]),
    );
  }

  const header = (
    <PageHeader
      title="Eventos"
      sub="Reinícios, conexão, regas e lacunas de dados"
      right={
        <div className="seg" role="group" aria-label="Período">
          {RANGES.map((r) => (
            <button key={r.id} aria-pressed={range === r.id} onClick={() => { setRange(r.id); reset(); }}>{r.label}</button>
          ))}
        </div>
      }
    />
  );

  if (s.phase === "loading") {
    return (
      <>
        {header}
        <div className="card" aria-busy="true" aria-label="Carregando">
          {[0, 1, 2, 3].map((i) => <div key={i} style={{ display: "flex", gap: 12, marginBottom: 16 }}><Skeleton h={34} w={34} /><div style={{ flex: 1 }}><Skeleton h={16} w="60%" /><div style={{ height: 8 }} /><Skeleton h={12} w="35%" /></div></div>)}
        </div>
      </>
    );
  }
  if (s.phase === "empty") {
    return (
      <>
        {header}
        <Banners />
        <Empty title="Sem eventos">Nenhum evento foi registrado ainda. Eles aparecem junto com as leituras da estação.</Empty>
      </>
    );
  }

  const regas = counts.rega ?? 0;
  return (
    <>
      {header}
      <Banners />

      <div className="events-top">
        <div className="grid kpis">
          <Stat icon={Icons.drop} tone="s" title="Regas" value={String(regas)} detail={`${(regas / daysShown).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} por dia em média`} />
          <Stat icon={Icons.wifi} tone="t" title="Quedas de conexão" value={String(counts.conexao ?? 0)} detail="Wi-Fi ou MQTT" />
          <Stat icon={Icons.eye} tone="g" title="Leituras manuais" value={String(counts["leitura-manual"] ?? 0)} detail="Pedidas pelo app" />
          <Stat icon={Icons.gap} tone="y" title="Lacunas de dados" value={String(counts.inferido ?? 0)} detail="Falta de leituras" />
        </div>
        <section className="card" aria-label="Atividade por dia">
          <div className="card-head">
            <h2>Atividade por dia</h2>
          </div>
          <DayBars events={inRange} days={Math.min(30, Math.max(7, daysShown))} now={s.now} />
        </section>
      </div>

      <section className="card" aria-label="Linha do tempo de eventos">
        <div className="ev-tools">
          <div className="field">
            <Icons.search />
            <input type="search" value={query} placeholder="Buscar nos eventos" aria-label="Buscar nos eventos" onChange={(e) => { setQuery(e.target.value); reset(); }} />
          </div>
          <button className="btn secondary" onClick={() => setNewestFirst((v) => !v)} aria-label="Inverter a ordem">
            <Icons.sort />{newestFirst ? "Mais recentes" : "Mais antigos"}
          </button>
          <button className="btn secondary" onClick={exportCsv} disabled={!filtered.length}><Icons.download />Exportar CSV</button>
        </div>

        <div className="tabs" role="tablist" aria-label="Filtrar eventos">
          {FILTERS.filter((f) => f.id === "todos" || counts[f.id]).map((f) => (
            <button key={f.id} role="tab" aria-selected={filter === f.id} onClick={() => { setFilter(f.id); reset(); }}>
              {f.label}<span className="count">{counts[f.id] ?? 0}</span>
            </button>
          ))}
        </div>

        <p className="hint" style={{ marginBottom: 12 }} role="status">{filtered.length} {filtered.length === 1 ? "evento" : "eventos"}{q ? ` para “${query.trim()}”` : ""}. Toque em um evento para ver os detalhes.</p>
        <EventList events={visible} />
        <Pagination total={filtered.length} page={curPage} pageSize={pageSize} sizes={[10, 20, 40]} noun="eventos" onPage={setPage} onPageSize={(n) => { setPageSize(n); setPage(1); }} />
        <p className="note">Eventos “inferidos” vêm da falta de leituras, não de uma mensagem da estação. A estação pode ter operado normalmente sem rede.</p>
      </section>
    </>
  );
}
