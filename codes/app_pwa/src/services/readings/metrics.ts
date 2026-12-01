import type { Reading } from "./types";

export type MetricId = "u" | "soil" | "temp" | "hum" | "dpv";

export interface Metric {
  id: MetricId;
  label: string;
  short: string;
  unit: string;
  digits: number;
  get: (r: Reading) => number | null;
  pred?: (r: Reading) => number | null;
  predLabel?: string;
  /** compara com o Open-Meteo quando existir equivalente */
  ext?: "temp" | "hum" | "dpv";
  /** u: o limiar de irrigação em 0 e o recém-regado em 1 sempre entram na escala */
  anchors?: [number, number];
  zone?: boolean;
}

export const METRICS: Metric[] = [
  { id: "u", label: "Índice u", short: "u", unit: "", digits: 2, get: (r) => r.u, pred: (r) => r.predictedU1h, predLabel: "previsão em 1 h", anchors: [0, 1], zone: true },
  { id: "soil", label: "Umidade do solo", short: "Solo", unit: "%", digits: 1, get: (r) => r.soilPercent },
  { id: "temp", label: "Temperatura do ar", short: "Temperatura", unit: "°C", digits: 1, get: (r) => r.airTemperatureC, ext: "temp" },
  { id: "hum", label: "Umidade do ar", short: "Umidade do ar", unit: "%", digits: 0, get: (r) => r.airHumidityPercent, ext: "hum" },
  { id: "dpv", label: "DPV", short: "DPV", unit: "kPa", digits: 2, get: (r) => r.vpdKpa, ext: "dpv" },
];

export const metricById = (id: MetricId) => METRICS.find((m) => m.id === id)!;

export interface Stats {
  count: number;
  min: { v: number; t: number } | null;
  max: { v: number; t: number } | null;
  mean: number | null;
  last: number | null;
}

export function statsFor(readings: Reading[], get: (r: Reading) => number | null): Stats {
  let min: Stats["min"] = null;
  let max: Stats["max"] = null;
  let sum = 0;
  let n = 0;
  let last: number | null = null;
  for (const r of readings) {
    const v = get(r);
    if (v === null) continue;
    n++;
    sum += v;
    last = v;
    if (!min || v < min.v) min = { v, t: r.timestamp };
    if (!max || v > max.v) max = { v, t: r.timestamp };
  }
  return { count: n, min, max, mean: n ? sum / n : null, last };
}

export const GAP_MS = 25 * 60e3;

export function countGaps(readings: Reading[], from: number, to: number): number {
  let g = 0;
  for (let i = 1; i < readings.length; i++) if (readings[i].timestamp - readings[i - 1].timestamp > GAP_MS) g++;
  if (readings.length && to - readings[readings.length - 1].timestamp > GAP_MS) g++;
  void from;
  return g;
}
