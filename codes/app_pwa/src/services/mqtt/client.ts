import mqtt, { type MqttClient } from "mqtt";
import { eventFrom } from "../readings/events";
import { WATER_COMMAND, type ReadNowRequest } from "../readings/readNow";
import type { Reading, StationEvent } from "../readings/types";

// MQTT por WebSocket seguro. O firmware usa TLS na 8883; o navegador precisa de WSS (8884 no HiveMQ público).
const URL = import.meta.env.VITE_MQTT_URL ?? "wss://broker.hivemq.com:8884/mqtt";
const BASE = import.meta.env.VITE_MQTT_TOPIC ?? "sit/ufc-pi4/estacao01";
export const TOPIC_READINGS = `${BASE}/leituras`;
export const TOPIC_STATUS = `${BASE}/status`;
export const TOPIC_COMMAND = `${BASE}/comando`;
export const TOPIC_REPLY = `${BASE}/leitura/resposta`;

export type LinkState = "conectando" | "conectado" | "desconectado";

export interface LiveHandlers {
  onLink: (s: LinkState) => void;
  onStation: (online: boolean) => void;
  onReading: (r: Reading | null, e: StationEvent | null) => void;
  onReply: (requestId: string) => void;
  /** chegou o evento de rega manual pelo MQTT (confirma o "Regar agora") */
  onWatered: () => void;
}

const num = (v: string | undefined) => {
  if (v === undefined || v.trim() === "") return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
};

// boot,seg,epoch,confiavel,solo_bruto,solo_pct,temp_c,umid_ar_pct,vpd,vpd_3h,u,u_1h,bomba_ms,evento
export function parseLine(line: string, receivedAt: number): { reading: Reading | null; event: StationEvent | null } | null {
  const c = line.trim().split(",");
  if (c.length < 14) return null;
  const boot = num(c[0]);
  const seg = num(c[1]);
  const epoch = num(c[2]);
  if (boot === null || seg === null) return null;
  const hasEpoch = epoch !== null && epoch > 0;
  const trusted = c[3] === "1" && hasEpoch;
  const ts = hasEpoch ? epoch * 1000 : receivedAt; // sem hora na estação: usa a de recebimento
  const pump = num(c[12]);
  const event = c.slice(13).join(",").trim();
  const id = hasEpoch ? `m-${boot}-${epoch}` : `m-${boot}-s${seg}`;
  const hasData = [c[5], c[6], c[7], c[10]].some((v) => num(v) !== null);
  const reading: Reading | null = hasData
    ? {
        id,
        timestamp: ts,
        timestampEstimated: !trusted,
        boot,
        soilRaw: num(c[4]),
        soilPercent: num(c[5]),
        airTemperatureC: num(c[6]),
        airHumidityPercent: num(c[7]),
        vpdKpa: num(c[8]),
        u: num(c[10]),
        predictedU1h: num(c[11]),
        pumpDurationMs: pump,
        event: event || null,
        source: "mqtt",
      }
    : null;
  const ev = event ? eventFrom(`${id}-ev`, ts, event, pump) : null;
  return { reading, event: ev };
}

let client: MqttClient | null = null;

export function connect(handlers: LiveHandlers): () => void {
  let active = true; // ignora eventos de um cliente já encerrado (ex.: remontagem do React)
  const h: LiveHandlers = {
    onLink: (s) => active && handlers.onLink(s),
    onStation: (v) => active && handlers.onStation(v),
    onReading: (r, e) => active && handlers.onReading(r, e),
    onReply: (id) => active && handlers.onReply(id),
    onWatered: () => active && handlers.onWatered(),
  };
  h.onLink("conectando");
  const c = mqtt.connect(URL, { clientId: `sit-app-${Math.random().toString(16).slice(2, 10)}`, reconnectPeriod: 5000, connectTimeout: 10_000, clean: true });
  client = c;
  c.on("connect", () => {
    h.onLink("conectado");
    c.subscribe([TOPIC_READINGS, TOPIC_STATUS, TOPIC_REPLY], { qos: 0 });
  });
  c.on("reconnect", () => h.onLink("conectando"));
  c.on("close", () => h.onLink("desconectado"));
  c.on("offline", () => h.onLink("desconectado"));
  c.on("error", () => h.onLink("desconectado"));
  c.on("message", (topic, payload) => {
    const text = payload.toString();
    if (topic === TOPIC_STATUS) h.onStation(text.trim() === "online");
    else if (topic === TOPIC_READINGS) {
      const p = parseLine(text, Date.now());
      if (p) h.onReading(p.reading, p.event);
      if (p?.event?.kind === "rega" && /MQTT/.test(p.event.text)) h.onWatered();
    } else if (topic === TOPIC_REPLY) {
      try {
        const j = JSON.parse(text) as { request_id?: string; status?: string };
        if (j.request_id && j.status === "ok") h.onReply(j.request_id);
      } catch {
        /* resposta fora do contrato: ignora */
      }
    }
  });
  return () => {
    active = false;
    c.end(true);
    if (client === c) client = null;
  };
}

// Comando read_now. Resolve quando a estação responde com o mesmo request_id.
export function publishReadNow(req: ReadNowRequest, waitReply: (id: string, done: () => void) => () => void): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!client || !client.connected) return reject(new Error("MQTT desconectado"));
    const off = waitReply(req.request_id, () => {
      off();
      resolve();
    });
    client.publish(TOPIC_COMMAND, JSON.stringify(req), { qos: 0, retain: false }, (err) => {
      if (err) {
        off();
        reject(err);
      }
    });
  });
}

// Comando "regar": uma dose de 1 s. Resolve quando a estação registra a rega manual pelo MQTT.
export function publishWater(waitWatered: (done: () => void) => () => void): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!client || !client.connected) return reject(new Error("MQTT desconectado"));
    const off = waitWatered(() => {
      off();
      resolve();
    });
    client.publish(TOPIC_COMMAND, WATER_COMMAND, { qos: 0, retain: false }, (err) => {
      if (err) {
        off();
        reject(err);
      }
    });
  });
}
