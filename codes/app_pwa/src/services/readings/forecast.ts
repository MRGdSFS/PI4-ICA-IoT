import type { Reading } from "./types";

// Estimativa de quando a rega automática deve ocorrer. Roda no app, a partir do histórico:
// 1. mede, para cada hora do dia, o quanto o índice u costuma cair (de noite quase nada, de tarde bastante);
// 2. projeta o u para frente hora a hora, com esse perfil, até chegar ao limiar (u = 0);
// 3. varia o ritmo entre o dia mais lento e o mais rápido para dar uma faixa, não um número só.
// Cada leitura nova entra no perfil, então a estimativa melhora sozinha conforme o histórico cresce.

export type Confidence = "baixa" | "média" | "alta";

export interface WateringForecast {
  /** estimativa central, em horas a partir de agora; null = não está secando de forma relevante */
  hours: number | null;
  /** faixa (mais rápido, mais lento); null quando não há secagem relevante ou passa do horizonte */
  range: [number, number] | null;
  beyondHorizon: boolean;
  confidence: Confidence;
  /** horas de secagem usadas no perfil e ciclos de rega vistos no histórico */
  usedHours: number;
  cycles: number;
}

const WINDOW_MS = 14 * 24 * 3600e3;
const MAX_GAP_MS = 40 * 60e3;
const BLACKOUT_MS = 12 * 3600e3;
const MIN_GAP_MS = 3 * 60e3;
const WATERING_RISE_PER_H = 0.3; // subida de u mais rápida que isso = rega
const SETTLE_MS = 3 * 3600e3; // depois da rega o solo drena rápido; essas horas ficam fora do perfil
const HORIZON_H = 30 * 24;
const STEP_H = 0.25;

export function forecastWatering(readings: Reading[], now: number): WateringForecast | null {
  const all = readings.filter((r) => r.timestamp >= now - WINDOW_MS && r.timestamp <= now).sort((a, b) => a.timestamp - b.timestamp);
  // Só vale o histórico depois do último apagão (placa desligada, firmware regravado): o u de antes pode estar
  // em outra escala (mudou o L, por exemplo) e misturaria ritmos de secagem diferentes.
  let from = 0;
  for (let i = 1; i < all.length; i++) if (all[i].timestamp - all[i - 1].timestamp > BLACKOUT_MS) from = i;
  const rs = all.slice(from);
  const withU = rs.filter((r) => r.u !== null);
  const last = withU[withU.length - 1];
  if (!last || last.u === null) return null;

  // regas: linhas com bomba ligada ou subida rápida do u
  const waterAt: number[] = [];
  for (const r of rs) if ((r.pumpDurationMs ?? 0) > 0) waterAt.push(r.timestamp);
  const rises: number[] = [];
  for (let i = 1; i < withU.length; i++) {
    const a = withU[i - 1], b = withU[i];
    const dt = b.timestamp - a.timestamp;
    if (dt > 0 && dt <= MAX_GAP_MS && ((b.u as number) - (a.u as number)) / (dt / 3600e3) > WATERING_RISE_PER_H) rises.push(b.timestamp);
  }
  const events = [...waterAt, ...rises].sort((x, y) => x - y);
  // junta eventos próximos (uma rega gera várias linhas)
  const waterings: number[] = [];
  for (const t of events) if (!waterings.length || t - waterings[waterings.length - 1] > SETTLE_MS) waterings.push(t);
  const settledAt = (t: number) => waterings.some((w) => t >= w - 30 * 60e3 && t < w + SETTLE_MS);

  const sumDrop = new Array<number>(24).fill(0);
  const sumH = new Array<number>(24).fill(0);
  const dayDrop = new Map<string, number>();
  const dayH = new Map<string, number>();
  for (let i = 1; i < withU.length; i++) {
    const a = withU[i - 1], b = withU[i];
    const dt = b.timestamp - a.timestamp;
    if (dt < MIN_GAP_MS || dt > MAX_GAP_MS) continue;
    if (settledAt(a.timestamp) || settledAt(b.timestamp)) continue;
    const drop = (a.u as number) - (b.u as number);
    const mid = new Date((a.timestamp + b.timestamp) / 2);
    const h = mid.getHours();
    const dh = dt / 3600e3;
    sumDrop[h] += drop;
    sumH[h] += dh;
    const key = `${mid.getFullYear()}-${mid.getMonth()}-${mid.getDate()}`;
    dayDrop.set(key, (dayDrop.get(key) ?? 0) + drop);
    dayH.set(key, (dayH.get(key) ?? 0) + dh);
  }
  const usedHours = sumH.reduce((s, x) => s + x, 0);
  // sem cobertura de (quase) todas as horas do dia o perfil seria enviesado: só noite ou só tarde
  const known = sumH.filter((x) => x >= 0.5).length;
  if (known < 20) return null;

  const mean = sumDrop.reduce((s, x) => s + x, 0) / usedHours; // queda média de u por hora
  const rate = (h: number) => (sumH[h] >= 0.5 ? sumDrop[h] / sumH[h] : mean);

  // faixa: dias com cobertura quase completa dão o ritmo mais lento e o mais rápido
  const dayRates: number[] = [];
  for (const [k, hrs] of dayH) if (hrs >= 20) dayRates.push(((dayDrop.get(k) ?? 0) / hrs));
  let kLow = 0.7, kHigh = 1.4;
  if (dayRates.length >= 2 && mean > 0) {
    kLow = Math.min(1, Math.max(0.4, Math.min(...dayRates) / mean));
    kHigh = Math.max(1, Math.min(2.5, Math.max(...dayRates) / mean));
  }

  const cycles = waterings.length;
  const confidence: Confidence = usedHours >= 240 && cycles >= 3 ? "alta" : usedHours >= 96 && cycles >= 2 ? "média" : "baixa";
  const base = { confidence, usedHours, cycles };

  if (mean <= 0.0005 || last.u <= 0) return { hours: null, range: null, beyondHorizon: false, ...base };

  const sim = (scale: number): number | null => {
    let u = last.u as number;
    for (let t = 0; t < HORIZON_H; t += STEP_H) {
      u -= rate(new Date(now + t * 3600e3).getHours()) * scale * STEP_H;
      if (u <= 0) return t + STEP_H;
    }
    return null;
  };
  const mid = sim(1);
  if (mid === null) return { hours: null, range: null, beyondHorizon: true, ...base };
  const fast = sim(kHigh) ?? mid;
  const slow = sim(kLow);
  return { hours: mid, range: [fast, slow ?? HORIZON_H], beyondHorizon: false, ...base };
}

function dur(h: number): { n: number; unit: string } {
  if (h < 1.5) return { n: 1, unit: "hora" };
  if (h <= 36) return { n: Math.round(h), unit: "horas" };
  const d = Math.round(h / 24);
  return { n: d, unit: d === 1 ? "dia" : "dias" };
}

export function forecastText(f: WateringForecast | null): string {
  if (!f) return "Sem histórico suficiente para estimar a próxima rega.";
  const tip = f.confidence === "baixa" ? " Pouco histórico: confira a terra." : "";
  if (f.beyondHorizon) return "Sem rega prevista nas próximas semanas." + tip;
  if (f.hours === null || !f.range) return "O solo não está secando de forma relevante." + tip;
  const [a, b] = f.range;
  const da = dur(a), db = dur(b);
  const one = (x: { n: number; unit: string }) => `${x.n} ${x.unit}`;
  const span = da.n === db.n && da.unit === db.unit ? `cerca de ${one(da)}` : da.unit === db.unit ? `${da.n} a ${one(db)}` : `${one(da)} a ${one(db)}`;
  return `Rega estimada em ${span}.` + tip;
}
