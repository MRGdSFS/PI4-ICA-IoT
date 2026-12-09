import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Empty, Skeleton, useStatus } from "../../components/common";
import { Icons } from "../../components/icons";
import { Sparkline } from "../../components/Sparkline";
import { UChart } from "../../components/UChart";
import { UGauge } from "../../components/UGauge";
import { useWeather, type Weather } from "../../services/weather/openMeteo";
import { ago, dateTime, num } from "../../services/readings/format";
import { interpret } from "../../services/readings/insights";
import { newReadNowRequest, READ_NOW_MIN_INTERVAL_MS, READ_NOW_TIMEOUT_MS, WATER_CONFIRM_MS, WATER_DOSE_ML, WATER_MAX_U, WATER_MIN_INTERVAL_MS, WATER_TIMEOUT_MS } from "../../services/readings/readNow";
import { PERIOD_MS, type Reading } from "../../services/readings/types";
import { EventList } from "../events/EventList";

// Atualizar: gira enquanto busca e confirma (ou avisa a falha) por alguns segundos.
function RefreshButton() {
  const { store } = useStatus();
  const clicked = useRef(false);
  const [result, setResult] = useState<"ok" | "erro" | null>(null);

  useEffect(() => {
    if (store.refreshing || !clicked.current) return;
    clicked.current = false;
    setResult(store.error ? "erro" : "ok");
    const id = setTimeout(() => setResult(null), 3500);
    return () => clearTimeout(id);
  }, [store.refreshing, store.error]);

  const busy = store.refreshing;
  const label = busy ? "Atualizando…" : result === "ok" ? "Atualizado" : result === "erro" ? "Falhou, tentar de novo" : "Atualizar";
  return (
    <button
      className={`btn refresh-btn${busy ? " busy" : ""}${result ? ` ${result}` : ""}`}
      disabled={busy}
      aria-busy={busy}
      title="Buscar os dados mais recentes"
      onClick={() => {
        clicked.current = true;
        setResult(null);
        store.refresh();
      }}
    >
      {result === "ok" ? <Icons.check /> : <Icons.refresh />}
      <span role="status">{label}</span>
    </button>
  );
}

type WaterState = "idle" | "confirm" | "pending" | "ok" | "timeout" | "fail";

// "Regar agora": uma dose de 1 s (~20 mL), com confirmação antes de enviar e uma pausa depois.
function WaterNow({ canUse, u }: { canUse: boolean; u: number | null }) {
  const { store } = useStatus();
  const [state, setState] = useState<WaterState>("idle");
  const [lastAt, setLastAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const wait = Math.max(0, WATER_MIN_INTERVAL_MS - (now - lastAt));
  // Trava: sem índice u, ou com o solo úmido demais, não rega.
  const tooWet = u === null || u > WATER_MAX_U;

  useEffect(() => {
    if (!lastAt || state === "pending" || wait <= 0) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [lastAt, state, wait <= 0]);
  // A confirmação some se não for usada; o resultado também.
  useEffect(() => {
    if (state !== "confirm" && state !== "ok" && state !== "timeout" && state !== "fail") return;
    const id = setTimeout(() => setState("idle"), state === "confirm" ? WATER_CONFIRM_MS : 8000);
    return () => clearTimeout(id);
  }, [state]);

  async function go() {
    if (tooWet) {
      setState("idle"); // o u subiu depois do primeiro toque
      return;
    }
    setState("pending");
    const timeout = new Promise<"timeout">((r) => setTimeout(() => r("timeout"), WATER_TIMEOUT_MS));
    const res = await Promise.race([store.water().then(() => "ok" as const, () => "fail" as const), timeout]);
    setLastAt(Date.now());
    setNow(Date.now());
    setState(res);
  }

  const cooling = canUse && state !== "pending" && wait > 0;
  let msg = "";
  if (!canUse) msg = "Disponível com a estação conectada ao vivo.";
  else if (state === "confirm") msg = `Dar uma dose de ~${WATER_DOSE_ML} mL agora?`;
  else if (state === "pending") msg = "Aguardando a estação confirmar a rega…";
  else if (state === "ok") msg = store.isDemo ? "Rega registrada (simulada em demonstração)." : "Rega registrada pela estação.";
  else if (state === "timeout") msg = "A estação não confirmou. Ela ignora o pedido depois de 10 regas no dia. Confira nos eventos.";
  else if (state === "fail") msg = "Não consegui enviar o pedido. Tente de novo.";
  else if (tooWet) msg = u === null ? "Sem o índice u agora, não dá para regar." : `Solo úmido (u ${num(u, 2)}). Libera quando o u chegar a ${num(WATER_MAX_U, 2)} ou menos.`;

  return (
    <div className="act water">
      <div className="act-head">
        <span className="act-ico" aria-hidden="true"><Icons.drop /></span>
        <span><b>Regar agora</b><small>Uma dose de 1 s, uns {WATER_DOSE_ML} mL.</small></span>
      </div>
      {state === "confirm" ? (
        <span className="confirm-row">
          <button className="btn water-solid" onClick={go} aria-describedby="wn-help">
            <Icons.drop />
            Confirmar
          </button>
          <button className="btn secondary" onClick={() => setState("idle")}>Cancelar</button>
        </span>
      ) : (
        <button className="btn water-btn" onClick={() => setState("confirm")} disabled={!canUse || tooWet || state === "pending" || cooling} aria-describedby="wn-help">
          {state === "pending" ? <span className="spinner" aria-hidden="true" /> : <Icons.drop />}
          {state === "pending" ? "Regando…" : cooling ? `Regar agora · ${Math.ceil(wait / 1000)} s` : "Regar agora"}
        </button>
      )}
      <span id="wn-help" className="status-line" role="status">{msg}</span>
    </div>
  );
}

type ReadState = "idle" | "pending" | "ok" | "timeout";

function ReadNow({ canUse }: { canUse: boolean }) {
  const { store } = useStatus();
  const [state, setState] = useState<ReadState>("idle");
  const [lastAt, setLastAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const timer = useRef<number | undefined>(undefined);
  const wait = Math.max(0, READ_NOW_MIN_INTERVAL_MS - (now - lastAt));

  useEffect(() => () => clearTimeout(timer.current), []);
  // Contagem regressiva real: atualiza a cada segundo enquanto houver espera.
  useEffect(() => {
    if (!lastAt || state === "pending" || wait <= 0) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [lastAt, state, wait <= 0]);
  // O resultado (recebida / sem resposta) some sozinho e a dica volta ao normal.
  useEffect(() => {
    if (state !== "ok" && state !== "timeout") return;
    const id = setTimeout(() => setState("idle"), 5000);
    return () => clearTimeout(id);
  }, [state]);

  async function go() {
    const req = newReadNowRequest();
    setState("pending");
    setLastAt(Date.now());
    const timeout = new Promise<"timeout">((r) => (timer.current = window.setTimeout(() => r("timeout"), READ_NOW_TIMEOUT_MS)));
    const res = await Promise.race([store.readNow(req).then(() => "ok" as const, () => "timeout" as const), timeout]);
    clearTimeout(timer.current);
    // A espera entre pedidos conta a partir da resposta, não do clique.
    setLastAt(Date.now());
    setNow(Date.now());
    setState(res);
  }

  const cooling = canUse && state !== "pending" && wait > 0;
  const disabled = !canUse || state === "pending" || cooling;
  let msg = "";
  if (!canUse) msg = "Disponível com a estação conectada ao vivo.";
  else if (state === "pending") msg = "Aguardando a estação responder…";
  else if (state === "ok") msg = store.isDemo ? "Leitura recebida (simulada em demonstração)." : "Leitura recebida da estação.";
  else if (state === "timeout") msg = "A estação não respondeu. Tente de novo em instantes.";

  return (
    <div className="act">
      <div className="act-head">
        <span className="act-ico" aria-hidden="true"><Icons.eye /></span>
        <span><b>Ler agora</b><small>Mede na hora, sem ligar a bomba.</small></span>
      </div>
      <button className="btn" onClick={go} disabled={disabled} aria-describedby="rn-help">
        {state === "pending" ? <span className="spinner" aria-hidden="true" /> : <Icons.eye />}
        {state === "pending" ? "Solicitando leitura…" : cooling ? `Ler agora · ${Math.ceil(wait / 1000)} s` : "Ler agora"}
      </button>
      <span id="rn-help" className="status-line" role="status">{msg}</span>
    </div>
  );
}

function Kpi({ ext, title, value, unit, detail, series, alert, icon, tone }: {
  title: string;
  value: string;
  unit?: string;
  detail: string;
  series: (number | null)[];
  alert?: boolean;
  icon: () => JSX.Element;
  tone: "g" | "t" | "s" | "y";
  ext?: { label?: string; sub?: string; value: string; status?: Weather["status"] };
}) {
  const Ico = icon;
  return (
    <div className={`card kpi${alert ? " alert" : ""}`}>
      <div className="kpi-head">
        <span className={`kpi-ico ${tone}`} aria-hidden="true"><Ico /></span>
        <div className="top">{title}</div>
      </div>
      <div className="value num">{value}{unit && <small>{unit}</small>}</div>
      <p className="detail">{detail}</p>
      {ext && (
        <div className="ext">
          <span>{ext.label ?? "Open-Meteo"}{ext.sub && <small className="ext-sub">{ext.sub}</small>}</span>
          <b className="num">{ext.status === "loading" ? "…" : ext.value}</b>
        </div>
      )}
      <div className="spark" style={{ color: "var(--forest-2)" }}><Sparkline values={series} label={`Tendência de ${title} nas últimas 24 horas`} /></div>
    </div>
  );
}

// Último ADC bruto conhecido: só vem do MQTT (o ThingSpeak não guarda). Fica salvo para aparecer ao reabrir o app.
const RAW_KEY = "sit.lastRaw";
function useLastRaw(readings: Reading[]): { v: number; t: number } | null {
  let found: { v: number; t: number } | null = null;
  for (let i = readings.length - 1; i >= 0; i--) {
    const r = readings[i];
    if (r.soilRaw !== null) {
      found = { v: r.soilRaw, t: r.timestamp };
      break;
    }
  }
  useEffect(() => {
    if (!found) return;
    try {
      localStorage.setItem(RAW_KEY, JSON.stringify(found));
    } catch {
      /* sem armazenamento: só não guarda */
    }
  }, [found?.v, found?.t]); // eslint-disable-line react-hooks/exhaustive-deps
  if (found) return found;
  try {
    const saved = JSON.parse(localStorage.getItem(RAW_KEY) ?? "null") as { v: number; t: number } | null;
    return saved && Number.isFinite(saved.v) && Number.isFinite(saved.t) ? saved : null;
  } catch {
    return null;
  }
}

function last24(readings: Reading[], now: number, get: (r: Reading) => number | null) {
  const from = now - PERIOD_MS["24h"];
  const pts = readings.filter((r) => r.timestamp >= from);
  const stride = Math.max(1, Math.floor(pts.length / 48));
  return pts.filter((_, i) => i % stride === 0).map(get);
}

export function Dashboard({ goTo }: { goTo: (p: "history" | "events") => void }) {
  const { last, stale, store } = useStatus();
  const weather = useWeather(!store.offlineApp, 0);
  const raw = useLastRaw(store.readings);
  const evRef = useRef<HTMLElement>(null);
  const nEvents = store.events.length;

  // No computador a lista de eventos mostra só o que cabe; o último item visível não deve ter o traço da linha do tempo seguindo para o vazio.
  useLayoutEffect(() => {
    const ul = evRef.current?.querySelector<HTMLElement>(".tl");
    if (!ul) return;
    const mark = () => {
      const items = Array.from(ul.children) as HTMLElement[];
      items.forEach((li) => li.removeAttribute("data-end"));
      if (!items.length) return;
      const col = items[0].offsetLeft;
      const inCol = items.filter((li) => li.offsetHeight > 0 && li.offsetLeft === col && li.offsetTop + li.offsetHeight <= ul.clientHeight + 1);
      (inCol[inCol.length - 1] ?? items[0]).setAttribute("data-end", "");
    };
    mark();
    const ro = new ResizeObserver(mark);
    ro.observe(ul);
    return () => ro.disconnect();
  }, [nEvents]);

  const hour = Number(new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Fortaleza", hour: "numeric", hour12: false }).format(store.now));
  const period = hour < 5 || hour >= 18 ? "night" : hour < 12 ? "morning" : "afternoon";
  const greeting =hour < 5 ? "Boa madrugada" : hour < 12 ? "Bom dia" : hour < 18 ? "Boa tarde" : "Boa noite";
  const dateLabel = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Fortaleza", weekday: "long", day: "numeric", month: "long" }).format(store.now);
  const tone = store.phase === "loading" ? "" : store.mqtt === "conectado" && !stale ? "ok" : stale ? "warn" : store.mqtt === "conectando" ? "" : "bad";
  const liveText = store.phase === "loading" || (store.mqtt === "conectando" && !stale) ? "Verificando estação…" : tone === "ok" ? "Estação online" : stale ? "Dados desatualizados" : "Sem conexão ao vivo";
  const detail = store.mqtt === "conectado" ? "Ao vivo por MQTT" : store.mqtt === "conectando" ? "Conectando ao MQTT…" : "MQTT desconectado";

  const header = (
    <header className="stage">
      <img className="stage-art" src={`${import.meta.env.BASE_URL}hero-${period}.jpg`} alt="" />
      <div className="stage-top">
        <div>
          <h1>{greeting}</h1>
          <p className="sub"><span className="cap">{dateLabel}</span></p>
        </div>
        <div className="head-right">
          <div className="live-box">
            <span className={`live ${tone}`}><span className={`dot ${tone}`} aria-hidden="true" />{liveText}</span>
            <span className="stamp">{detail}{last ? ` · leitura ${ago(last.timestamp, store.now)}` : ""}</span>
          </div>
          <RefreshButton />
        </div>
      </div>
    </header>
  );

  if (store.phase === "loading") {
    return (
      <>
        {header}
        <div aria-busy="true" aria-label="Carregando">
          <div className="card status-card">
            <div><Skeleton h={14} w="30%" /><div style={{ height: 14 }} /><Skeleton h={30} w="75%" /><div style={{ height: 12 }} /><Skeleton h={16} w="90%" /></div>
            <Skeleton h={90} />
          </div>
          <div className="grid kpis">
            {Array.from({ length: 4 }).map((_, i) => <div className="card" key={i}><Skeleton h={14} w="55%" /><div style={{ height: 12 }} /><Skeleton h={30} w="40%" /><div style={{ height: 22 }} /><Skeleton h={34} /></div>)}
          </div>
          <div className="card"><Skeleton h={300} /></div>
        </div>
      </>
    );
  }

  if (store.phase === "empty" || !last) {
    return (
      <>
        {header}
        <Empty title="Ainda não há leituras" action={<button className="btn" onClick={store.refresh}>Tentar novamente</button>}>
          O canal do ThingSpeak não retornou dados para o período. A estação pode estar sem rede e enviará as leituras guardadas quando ela voltar.
        </Empty>
      </>
    );
  }

  const insight = interpret(last, store.readings, store.now);
  const to = store.now;
  const from = to - PERIOD_MS["24h"];
  const live = store.mqtt === "conectado" && !store.offlineApp && store.stationOnline !== false;

  return (
    <>
      {header}

      <section className="card status-card" aria-labelledby="hero-title">
        <div className="sc-text">
          <p className={`state ${stale ? "warn" : insight.tone}`}><span className="dot" aria-hidden="true" />{stale ? "Leitura desatualizada" : insight.state}</p>
          <h2 id="hero-title" className="headline">{insight.headline}</h2>
          <p className="lead">{insight.lead}</p>
        </div>
        <div className="sc-gauge"><UGauge u={last.u} predicted={last.predictedU1h} /></div>
        <div className="actions">
          <ReadNow canUse={live} />
          <WaterNow canUse={live} u={last.u} />
        </div>
      </section>

      <div className="grid kpis">
        <Kpi icon={Icons.leaf} tone="g" title="Umidade do solo" value={num(last.soilPercent, 1)} unit="%" detail="Estação · Capacitivo" ext={{ label: "ADC bruto", sub: raw ? ago(raw.t, store.now) : undefined, value: raw ? num(raw.v, 0) : "—" }} series={last24(store.readings, to, (r) => r.soilPercent)} />
        <Kpi icon={Icons.thermo} tone="t" title="Temperatura do ar" value={num(last.airTemperatureC, 1)} unit="°C" detail="Estação · DHT22" series={last24(store.readings, to, (r) => r.airTemperatureC)} ext={{ value: num(weather.tempC, 1, "°C"), status: weather.status }} />
        <Kpi icon={Icons.drop} tone="s" title="Umidade do ar" value={num(last.airHumidityPercent, 0)} unit="%" detail="Estação · DHT22" series={last24(store.readings, to, (r) => r.airHumidityPercent)} ext={{ value: num(weather.humidityPercent, 0, "%"), status: weather.status }} />
        <Kpi icon={Icons.wind} tone="y" title="DPV" value={num(last.vpdKpa, 2)} unit="kPa" detail="Estação · DHT22" series={last24(store.readings, to, (r) => r.vpdKpa)} alert={(last.vpdKpa ?? 0) > 1.8} ext={{ value: num(weather.dpvKpa, 2, "kPa"), status: weather.status }} />
      </div>

      <div className="grid two">
        <section className="card" aria-labelledby="h-chart">
          <div className="card-head">
            <h2 id="h-chart">Índice u · últimas 24 h</h2>
            <button className="btn secondary small" onClick={() => goTo("history")}>Ver histórico</button>
          </div>
          <UChart readings={store.readings} events={store.events} from={from} to={to} now={store.now} note={false} />
          <p className="note">
            {last.source === "demo" ? "Dados de demonstração" : last.source === "mqtt" ? "Ao vivo (MQTT)" : "Histórico (ThingSpeak)"} · última leitura {dateTime(last.timestamp)} ({ago(last.timestamp, store.now)}).
          </p>
        </section>
        <section className="card ev-card" aria-labelledby="h-ev" ref={evRef}>
          <div className="card-head">
            <h2 id="h-ev">Eventos recentes</h2>
            <button className="btn secondary small" onClick={() => goTo("events")}>Ver todos</button>
          </div>
          <EventList events={store.events.slice(0, 8)} compact />
        </section>
      </div>
    </>
  );
}
