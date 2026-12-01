import { forecastText, forecastWatering } from "./forecast";
import type { Reading } from "./types";

export type Tone = "ok" | "warn" | "bad";

export interface Insight {
  tone: Tone;
  state: string;
  headline: string;
  lead: string;
  etaHours: number | null;
}

// Interpretação em linguagem simples do que o modelo já calculou. Não é uma nova previsão:
// a estimativa de tempo vem de forecast.ts (perfil de secagem por hora do dia, calculado do histórico).
export function interpret(r: Reading, readings: Reading[], now: number): Insight {
  const u = r.u;
  if (u === null) {
    return { tone: "warn", state: "Sem índice", headline: "Leitura sem índice de umidade", lead: "A última linha recebida não trouxe o índice u. Aguarde a próxima leitura.", etaHours: null };
  }
  const fc = forecastWatering(readings, now);
  const eta = forecastText(fc);
  const etaHours = fc?.hours ?? null;

  if (u <= 0)
    return { tone: "bad", state: "No limiar de irrigação", headline: "Hora de regar", lead: "O índice chegou ao limiar. A estação decide e aciona a rega automaticamente, respeitando o intervalo de segurança.", etaHours: 0 };
  if (u <= 0.25)
    return { tone: "warn", state: "Próximo do limiar", headline: "Umidade baixa, rega se aproximando", lead: eta, etaHours };
  if (u <= 0.6)
    return { tone: "ok", state: "Umidade adequada", headline: "Vaso em boa condição", lead: eta, etaHours };
  return { tone: "ok", state: "Solo bem úmido", headline: "Vaso bem abastecido", lead: eta, etaHours };
}
