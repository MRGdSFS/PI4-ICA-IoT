import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { connect, publishReadNow, publishWater, type LinkState } from "../mqtt/client";
import { fetchThingSpeak } from "../thingspeak/client";
import { buildDemo } from "./demo";
import { inferGaps } from "./events";
import { sendReadNowDemo, sendWaterDemo, type ReadNowRequest } from "./readNow";
import type { Reading, Scenario, StationEvent } from "./types";

export type Phase = "loading" | "ready" | "empty" | "error";
export type Mqtt = "conectando" | "conectado" | "desconectado";

export interface Store {
  phase: Phase;
  readings: Reading[];
  events: StationEvent[];
  mqtt: Mqtt;
  stationOnline: boolean | null;
  now: number;
  lastSync: number | null;
  offlineApp: boolean;
  /** falha ao buscar o histórico agora (os dados em cache continuam na tela) */
  error: boolean;
  /** buscando o histórico agora */
  refreshing: boolean;
  isDemo: boolean;
  scenario: Scenario;
  setScenario: (s: Scenario) => void;
  refresh: () => void;
  /** pede uma leitura à estação; resolve quando ela responde */
  readNow: (req: ReadNowRequest) => Promise<void>;
  /** pede uma dose de 1 s; resolve quando a estação registra a rega */
  water: () => Promise<void>;
}

const Ctx = createContext<Store | null>(null);
export const useStore = () => {
  const c = useContext(Ctx);
  if (!c) throw new Error("useStore fora do provider");
  return c;
};

const DEMO = import.meta.env.VITE_DEMO === "1" || new URLSearchParams(window.location.search).has("demo");

export function StoreProvider({ children }: { children: ReactNode }) {
  return DEMO ? <DemoProvider>{children}</DemoProvider> : <LiveProvider>{children}</LiveProvider>;
}

// ---------------------------------------------------------------- dados reais

const CACHE_KEY = "sit.cache.v1";
const REFRESH_MS = 5 * 60e3;
const MATCH_MS = 2 * 60e3;

interface Cache {
  at: number;
  readings: Reading[];
  events: StationEvent[];
}

function loadCache(): Cache | null {
  try {
    const c = JSON.parse(localStorage.getItem(CACHE_KEY) ?? "null") as Cache | null;
    return c && Array.isArray(c.readings) ? c : null;
  } catch {
    return null;
  }
}

function saveCache(c: Cache) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(c));
  } catch {
    /* armazenamento cheio ou indisponível: o app segue sem cache */
  }
}

// Junta histórico (ThingSpeak) e leituras ao vivo (MQTT), sem duplicar a mesma amostra.
function mergeReadings(history: Reading[], live: Reading[]): Reading[] {
  const out = history.map((r) => ({ ...r }));
  for (const l of live) {
    const twin = l.timestampEstimated ? undefined : out.find((r) => Math.abs(r.timestamp - l.timestamp) <= MATCH_MS && r.source !== "mqtt");
    if (twin) {
      twin.soilRaw = l.soilRaw ?? twin.soilRaw;
      continue;
    }
    if (!out.some((r) => r.id === l.id)) out.push(l);
  }
  return out.sort((a, b) => a.timestamp - b.timestamp);
}

function mergeEvents(history: StationEvent[], live: StationEvent[], readings: Reading[]): StationEvent[] {
  const out = [...history];
  for (const e of live) {
    if (out.some((x) => x.id === e.id || (x.kind === e.kind && x.text === e.text && Math.abs(x.timestamp - e.timestamp) <= MATCH_MS))) continue;
    out.push(e);
  }
  out.push(...inferGaps(readings));
  return out.sort((a, b) => b.timestamp - a.timestamp);
}

function LiveProvider({ children }: { children: ReactNode }) {
  const cache = useMemo(loadCache, []);
  const [now, setNow] = useState(Date.now());
  const [history, setHistory] = useState<{ readings: Reading[]; events: StationEvent[] } | null>(cache ? { readings: cache.readings, events: cache.events } : null);
  const [lastSync, setLastSync] = useState<number | null>(cache?.at ?? null);
  const [failed, setFailed] = useState(false);
  const [fetching, setFetching] = useState(true);
  const [tick, setTick] = useState(0);
  const [link, setLink] = useState<LinkState>("conectando");
  const [station, setStation] = useState<boolean | null>(null);
  const [liveReadings, setLiveReadings] = useState<Reading[]>([]);
  const [liveEvents, setLiveEvents] = useState<StationEvent[]>([]);
  const [online, setOnline] = useState(navigator.onLine);
  const waiters = useRef(new Map<string, () => void>());
  const waterWaiter = useRef<(() => void) | null>(null);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30e3);
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      clearInterval(id);
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, []);

  // histórico: ao abrir, a cada 5 min e quando o usuário pede
  useEffect(() => {
    const ctl = new AbortController();
    setFetching(true);
    fetchThingSpeak(ctl.signal)
      .then((d) => {
        setHistory(d);
        setFailed(false);
        const at = Date.now();
        setLastSync(at);
        saveCache({ at, ...d });
      })
      .catch((e: unknown) => {
        if ((e as { name?: string }).name !== "AbortError") setFailed(true);
      })
      .finally(() => setFetching(false));
    return () => ctl.abort();
  }, [tick]);
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), REFRESH_MS);
    return () => clearInterval(id);
  }, []);

  // ao vivo
  useEffect(
    () =>
      connect({
        onLink: setLink,
        onStation: setStation,
        onReading: (r, e) => {
          if (r) setLiveReadings((p) => (p.some((x) => x.id === r.id) ? p : [...p.slice(-200), r]));
          if (e) setLiveEvents((p) => (p.some((x) => x.id === e.id) ? p : [...p.slice(-200), e]));
        },
        onReply: (id) => waiters.current.get(id)?.(),
        onWatered: () => waterWaiter.current?.(),
      }),
    [],
  );

  const readNow = useCallback(
    (req: ReadNowRequest) =>
      publishReadNow(req, (id, done) => {
        waiters.current.set(id, done);
        return () => waiters.current.delete(id);
      }),
    [],
  );

  const water = useCallback(
    () =>
      publishWater((done) => {
        waterWaiter.current = done;
        return () => {
          if (waterWaiter.current === done) waterWaiter.current = null;
        };
      }),
    [],
  );

  const store = useMemo<Store>(() => {
    const readings = history || liveReadings.length ? mergeReadings(history?.readings ?? [], liveReadings) : [];
    const events = mergeEvents(history?.events ?? [], liveEvents, readings);
    let phase: Phase = "ready";
    if (!readings.length) phase = fetching && !failed ? "loading" : "empty";
    const mqtt: Mqtt = !online ? "desconectado" : link;
    return {
      phase,
      readings,
      events,
      mqtt,
      stationOnline: station,
      now,
      lastSync,
      offlineApp: !online,
      error: failed && online,
      refreshing: fetching,
      isDemo: false,
      scenario: "normal",
      setScenario: () => undefined,
      refresh: () => setTick((t) => t + 1),
      readNow,
      water,
    };
  }, [history, liveReadings, liveEvents, fetching, failed, link, station, now, lastSync, online, readNow, water]);

  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}

// ---------------------------------------------------------------- demonstração (?demo na URL)

const BASE = Date.now();

function DemoProvider({ children }: { children: ReactNode }) {
  const [scenario, setScenario] = useState<Scenario>("normal");
  const [now, setNow] = useState(Date.now());
  const [tick, setTick] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const demo = useMemo(() => buildDemo(BASE), []);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30e3);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    setLoaded(false);
    const id = setTimeout(() => setLoaded(true), 900);
    return () => clearTimeout(id);
  }, [scenario, tick]);

  const store = useMemo<Store>(() => {
    let phase: Phase = loaded ? "ready" : "loading";
    if (scenario === "carregando") phase = "loading";
    if (loaded && scenario === "sem-dados") phase = "empty";
    let readings = phase === "empty" ? [] : demo.readings;
    if (scenario === "desatualizado") readings = readings.slice(0, -6);
    const offlineApp = scenario === "offline";
    const mqtt: Mqtt = offlineApp || scenario === "mqtt-desconectado" || scenario === "desatualizado" ? "desconectado" : loaded ? "conectado" : "conectando";
    return {
      phase,
      readings,
      events: phase === "empty" ? [] : demo.events,
      mqtt,
      stationOnline: mqtt === "conectado" ? true : null,
      now,
      lastSync: phase === "empty" ? null : BASE - (scenario === "erro-api" ? 42 * 60e3 : 0),
      offlineApp,
      error: scenario === "erro-api",
      refreshing: !loaded,
      isDemo: true,
      scenario,
      setScenario,
      refresh: () => setTick((t) => t + 1),
      readNow: (req) => sendReadNowDemo(req),
      water: () => sendWaterDemo(),
    };
  }, [loaded, scenario, demo, now]);

  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}
