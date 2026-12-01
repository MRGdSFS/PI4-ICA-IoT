import type { Reading, StationEvent } from "./types";

// Dados de demonstração determinísticos. Nunca são apresentados como leituras reais.
const STEP = 10 * 60e3;

function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

export function buildDemo(now: number): { readings: Reading[]; events: StationEvent[] } {
  const rand = rng(42);
  const readings: Reading[] = [];
  const events: StationEvent[] = [];
  const total = 30 * 144;
  let u = 0.9;
  let boot = 1;
  for (let i = total; i >= 0; i--) {
    const t = now - i * STEP;
    const hour = new Date(t).getHours() + new Date(t).getMinutes() / 60;
    const temp = 26 + 5 * Math.sin(((hour - 9) / 24) * 2 * Math.PI) + rand() * 0.6;
    const umid = 70 - 14 * Math.sin(((hour - 9) / 24) * 2 * Math.PI) + rand();
    const es = 0.6108 * Math.exp((17.27 * temp) / (temp + 237.3));
    const vpd = Math.max(0.1, es * (1 - umid / 100));
    u -= 0.0035 * (0.5 + vpd) + rand() * 0.0008;
    const u1h = u - 0.0035 * 6 * (0.5 + vpd);
    let pump: number | null = null;
    let event: string | null = null;
    if (u <= 0.02) {
      pump = 1000;
      event = "rega automática: dose de 1 s";
      events.push({ id: `rega-${t}`, timestamp: t, kind: "rega", text: "Rega automática (1 s)", observed: true });
      u = 1;
    }
    if (i === 900) {
      boot++;
      events.push({ id: `boot-${t}`, timestamp: t, kind: "reinicio", text: "Estação reiniciada", observed: true });
    }
    readings.push({
      id: `${boot}-${t}`,
      timestamp: t,
      timestampEstimated: false,
      boot,
      soilRaw: Math.round(2645 - u * 900),
      soilPercent: Math.round((20 + u * 60) * 10) / 10,
      airTemperatureC: Math.round(temp * 10) / 10,
      airHumidityPercent: Math.round(umid * 10) / 10,
      vpdKpa: Math.round(vpd * 100) / 100,
      u: Math.round(u * 1000) / 1000,
      predictedU1h: Math.round(u1h * 1000) / 1000,
      pumpDurationMs: pump,
      event,
      source: "demo",
    });
  }
  for (let k = 1; k <= 12; k++) {
    const t = now - k * 2.3 * 86400e3 - 3600e3;
    events.push({ id: `wifi-q-${k}`, timestamp: t, kind: "conexao", text: `Wi-Fi caiu por ${8 + ((k * 7) % 30)} min e voltou`, observed: true });
    events.push({ id: `manual-${k}`, timestamp: now - k * 1.7 * 86400e3 - 7200e3, kind: "leitura-manual", text: "Leitura manual solicitada pelo app", observed: true });
    if (k % 3 === 0) events.push({ id: `seg-${k}`, timestamp: now - k * 2.1 * 86400e3, kind: "decisao", text: "Rega segurada: intervalo de segurança entre regas", observed: true });
    if (k % 4 === 0) events.push({ id: `gap-${k}`, timestamp: now - k * 2.6 * 86400e3 - 5400e3, kind: "inferido", text: "Sem leituras por 50 min (inferido pela falta de dados)", observed: false });
  }
  events.push({ id: "wifi-1", timestamp: now - 5 * 3600e3, kind: "conexao", text: "Wi-Fi/MQTT voltou após queda de 12 min", observed: true });
  events.push({ id: "inf-1", timestamp: now - 26 * 3600e3, kind: "inferido", text: "Sem leituras por 40 min (inferido pela falta de dados)", observed: false });
  events.sort((a, b) => b.timestamp - a.timestamp);
  return { readings, events };
}
