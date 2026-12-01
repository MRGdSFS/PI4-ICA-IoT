import { useMemo, useState } from "react";
import { Banners, Empty, PageHeader, Skeleton } from "../../components/common";
import { Icons } from "../../components/icons";
import { Pagination } from "../../components/Pagination";
import { UChart } from "../../components/UChart";
import { useStore } from "../../services/readings/context";
import { downloadCsv } from "../../services/readings/csv";
import { dateTime, num } from "../../services/readings/format";
import { countGaps, METRICS, metricById, statsFor, type MetricId } from "../../services/readings/metrics";
import { PERIOD_MS, type Reading } from "../../services/readings/types";
import { useOpenMeteoSeries } from "../../services/weather/history";

type PeriodId = "24h" | "7d" | "30d" | "custom";
const OPTIONS: { id: PeriodId; label: string }[] = [
  { id: "24h", label: "24 horas" },
  { id: "7d", label: "7 dias" },
  { id: "30d", label: "30 dias" },
  { id: "custom", label: "Personalizado" },
];

const ABBR: Record<string, string> = { soil: "Solo", temp: "Temp.", hum: "Umid. ar" };

const isoDay = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

function Stat({ title, value, detail, icon: Ico, tone }: { title: string; value: string; detail?: string; icon: () => JSX.Element; tone: "g" | "t" | "s" | "y" }) {
  return (
    <div className="card kpi">
      <div className="kpi-head">
        <span className={`kpi-ico ${tone}`} aria-hidden="true"><Ico /></span>
        <div className="top">{title}</div>
      </div>
      <div className="value num">{value}</div>
      {detail && <p className="detail">{detail}</p>}
    </div>
  );
}

function Mini({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="mini">
      <span className="l">{label}</span>
      <b className="num">{value}</b>
      {sub && <span className="s">{sub}</span>}
    </div>
  );
}

export function History() {
  const s = useStore();
  const [period, setPeriod] = useState<PeriodId>("24h");
  const [customFrom, setCustomFrom] = useState(() => isoDay(s.now - 7 * 86400e3));
  const [customTo, setCustomTo] = useState(() => isoDay(s.now));
  const [metricId, setMetricId] = useState<MetricId>("u");
  const [compare, setCompare] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);

  const metric = metricById(metricId);
  const to = period === "custom" ? Math.min(s.now, new Date(`${customTo}T23:59:59`).getTime()) : s.now;
  const from = period === "custom" ? new Date(`${customFrom}T00:00:00`).getTime() : to - PERIOD_MS[period];
  const validRange = Number.isFinite(from) && Number.isFinite(to) && to > from;

  const inRange = useMemo(() => (validRange ? s.readings.filter((r) => r.timestamp >= from && r.timestamp <= to) : []), [s.readings, from, to, validRange]);
  const st = useMemo(() => statsFor(inRange, metric.get), [inRange, metric]);
  const waterings = inRange.filter((r) => (r.pumpDurationMs ?? 0) > 0);
  const pumpSeconds = waterings.reduce((a, r) => a + (r.pumpDurationMs ?? 0) / 1000, 0);
  const gaps = countGaps(inRange, from, to);
  const expected = Math.max(1, Math.round((to - from) / 600e3));
  const completeness = Math.min(100, Math.round((inRange.length / expected) * 100));

  const wantExt = compare && !!metric.ext && validRange;
  const extAll = useOpenMeteoSeries(wantExt, from, to);
  const ext = wantExt && metric.ext && extAll.status === "ok" ? { label: "Open-Meteo", points: extAll[metric.ext] } : null;

  const tableRows = useMemo(() => [...inRange].reverse(), [inRange]);
  const pages = Math.max(1, Math.ceil(tableRows.length / pageSize));
  const curPage = Math.min(page, pages);
  const visibleRows = tableRows.slice((curPage - 1) * pageSize, curPage * pageSize);

  function exportCsv() {
    downloadCsv(
      `sit-historico-${isoDay(from)}_${isoDay(to)}.csv`,
      ["Data e hora", "Solo (%)", "ADC bruto", "Índice u", "u em 1 h", "Temperatura (°C)", "Umidade do ar (%)", "DPV (kPa)", "Bomba (ms)"],
      inRange.map((r) => [dateTime(r.timestamp), r.soilPercent, r.soilRaw, r.u, r.predictedU1h, r.airTemperatureC, r.airHumidityPercent, r.vpdKpa, r.pumpDurationMs]),
    );
  }

  const header = (
    <PageHeader
      title="Histórico"
      sub="Leituras da estação ao longo do tempo"
      right={
        <div className="seg" role="group" aria-label="Período">
          {OPTIONS.map((o) => (
            <button key={o.id} aria-pressed={period === o.id} onClick={() => { setPeriod(o.id); setPage(1); }}>{o.label}</button>
          ))}
        </div>
      }
    />
  );

  if (s.phase === "loading") {
    return (
      <>
        {header}
        <div className="card" aria-busy="true" aria-label="Carregando"><Skeleton h={380} /></div>
      </>
    );
  }
  if (s.phase === "empty") {
    return (
      <>
        {header}
        <Banners />
        <Empty title="Sem dados neste período" action={<button className="btn" onClick={s.refresh}>Atualizar histórico</button>}>
          O ThingSpeak não retornou leituras. Tente outro período ou atualize em instantes.
        </Empty>
      </>
    );
  }

  return (
    <>
      {header}
      <Banners />

      {period === "custom" && (
        <div className="toolbar" role="group" aria-label="Intervalo personalizado">
          <label>De<input type="date" value={customFrom} max={customTo} onChange={(e) => { setCustomFrom(e.target.value); setPage(1); }} /></label>
          <label>Até<input type="date" value={customTo} min={customFrom} max={isoDay(s.now)} onChange={(e) => { setCustomTo(e.target.value); setPage(1); }} /></label>
          {!validRange && <span className="hint-err">Escolha um intervalo válido.</span>}
        </div>
      )}

      <div className="grid kpis">
        <Stat icon={Icons.chart} tone="g" title="Leituras" value={String(inRange.length)} detail={`${completeness}% do esperado`} />
        <Stat icon={Icons.drop} tone="s" title="Regas automáticas" value={String(waterings.length)} detail={`${num(pumpSeconds, 0)} s de bomba ligada`} />
        <Stat icon={Icons.gap} tone="y" title="Lacunas de dados" value={String(gaps)} detail="Intervalos de mais de 25 min" />
        <Stat icon={Icons.leaf} tone="g" title="Índice u médio" value={num(statsFor(inRange, (r) => r.u).mean, 2)} detail="Limiar de irrigação em 0" />
      </div>

      <section className="card" aria-label="Gráfico do histórico" style={{ marginBottom: 16 }}>
        <div className="tabs metric-tabs" role="tablist" aria-label="Medida">
          {METRICS.map((m) => (
            <button key={m.id} role="tab" aria-selected={metricId === m.id} onClick={() => { setMetricId(m.id); if (!m.ext) setCompare(false); }}><span className="full">{m.label}</span><span className="abbr">{ABBR[m.id] ?? m.label}</span></button>
          ))}
        </div>

        {metric.ext && (
          <label className="compare">
            <button className="switch" role="switch" aria-checked={compare} onClick={() => setCompare((c) => !c)} aria-label="Comparar com o Open-Meteo" />
            <span>Comparar com o Open-Meteo</span>
            {compare && extAll.status === "loading" && <span className="hint">carregando…</span>}
            {compare && extAll.status === "error" && <span className="hint-err">indisponível agora</span>}
          </label>
        )}

        {validRange ? <UChart readings={s.readings} from={from} to={to} now={s.now} metric={metric} ext={ext} /> : <p className="note">Escolha um intervalo válido para ver o gráfico.</p>}

        <div className="minis">
          <Mini label="Mínimo" value={num(st.min?.v ?? null, metric.digits, metric.unit)} sub={st.min ? dateTime(st.min.t) : undefined} />
          <Mini label="Máximo" value={num(st.max?.v ?? null, metric.digits, metric.unit)} sub={st.max ? dateTime(st.max.t) : undefined} />
          <Mini label="Média" value={num(st.mean, metric.digits, metric.unit)} sub={`${st.count} leituras`} />
          <Mini label="Última" value={num(st.last, metric.digits, metric.unit)} />
        </div>
        {metric.id === "u" && <p className="note">Valores abaixo de 0 ou acima de 1 não são cortados: fazem parte da decisão do modelo.</p>}
      </section>

      <section className="card" aria-label="Tabela de leituras">
        <div className="card-head">
          <h2>Leituras do período</h2>
          <button className="btn secondary small" onClick={exportCsv} disabled={!inRange.length}><Icons.download />Exportar CSV</button>
        </div>
        {!visibleRows.length ? (
          <p className="note">Nenhuma leitura neste período.</p>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Horário</th><th className="r">Solo</th><th className="r">u</th><th className="r hide-sm">u em 1 h</th><th className="r">Temp.</th><th className="r">Umid. ar</th><th className="r hide-sm">DPV</th><th className="r">Bomba</th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((r: Reading) => (
                  <tr key={r.id} className={(r.pumpDurationMs ?? 0) > 0 ? "rega" : undefined}>
                    <td className="when">{dateTime(r.timestamp)}</td>
                    <td className="r num" data-l="Solo">{num(r.soilPercent, 1, "%")}</td>
                    <td className="r num" data-l="u">{num(r.u, 2)}</td>
                    <td className="r num hide-sm">{num(r.predictedU1h, 2)}</td>
                    <td className="r num" data-l="Temp.">{num(r.airTemperatureC, 1, "°C")}</td>
                    <td className="r num" data-l="Umid. ar">{num(r.airHumidityPercent, 0, "%")}</td>
                    <td className="r num hide-sm">{num(r.vpdKpa, 2, "kPa")}</td>
                    <td className="r num" data-l="Bomba">{(r.pumpDurationMs ?? 0) > 0 ? `${num((r.pumpDurationMs ?? 0) / 1000, 1)} s` : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pagination total={tableRows.length} page={curPage} pageSize={pageSize} sizes={[15, 30, 60]} noun="leituras" onPage={setPage} onPageSize={(n) => { setPageSize(n); setPage(1); }} />
      </section>
    </>
  );
}
