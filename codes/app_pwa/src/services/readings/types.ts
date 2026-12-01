export type Source = "mqtt" | "thingspeak" | "demo";

export interface Reading {
  id: string;
  timestamp: number; // ms epoch
  timestampEstimated: boolean;
  boot: number | null;
  soilRaw: number | null;
  soilPercent: number | null;
  airTemperatureC: number | null;
  airHumidityPercent: number | null;
  vpdKpa: number | null;
  u: number | null;
  predictedU1h: number | null;
  pumpDurationMs: number | null;
  event: string | null;
  source: Source;
}

export type EventKind = "rega" | "reinicio" | "conexao" | "leitura-manual" | "decisao" | "ajuste" | "inferido";

export interface StationEvent {
  id: string;
  timestamp: number;
  kind: EventKind;
  text: string;
  observed: boolean; // false = inferido pela falta de dados
}

export type Scenario = "normal" | "carregando" | "sem-dados" | "erro-api" | "offline" | "mqtt-desconectado" | "desatualizado";

export type Period = "24h" | "7d" | "30d";
export const PERIOD_MS: Record<Period, number> = {
  "24h": 24 * 3600e3,
  "7d": 7 * 24 * 3600e3,
  "30d": 30 * 24 * 3600e3,
};
