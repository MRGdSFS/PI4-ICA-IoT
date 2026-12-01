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
// a estimativa de tempo extrapola a queda de u prevista para a próxima hora.
export function interpret(r: Reading): Insight {
  const u = r.u;
  const p = r.predictedU1h;
  if (u === null) {
    return { tone: "warn", state: "Sem índice", headline: "Leitura sem índice de umidade", lead: "A última linha recebida não trouxe o índice u. Aguarde a próxima leitura.", etaHours: null };
  }
  const drop = p !== null ? u - p : null;
  const etaHours = drop !== null && drop > 0.001 && u > 0 ? u / drop : null;

  const eta =
    etaHours === null
      ? "O modelo não indica queda relevante nas próximas horas."
      : etaHours < 1.5
      ? "O modelo estima que a rega automática ocorra em cerca de 1 hora."
      : etaHours <= 36
      ? `O modelo estima que a rega automática ocorra em cerca de ${Math.round(etaHours)} horas.`
      : "O modelo não prevê rega automática nas próximas 36 horas.";

  if (u <= 0)
    return { tone: "bad", state: "No limiar de irrigação", headline: "Hora de regar", lead: "O índice chegou ao limiar. A estação decide e aciona a rega automaticamente, respeitando o intervalo de segurança.", etaHours: 0 };
  if (u <= 0.25)
    return { tone: "warn", state: "Próximo do limiar", headline: "Umidade baixa, rega se aproximando", lead: eta, etaHours };
  if (u <= 0.6)
    return { tone: "ok", state: "Umidade adequada", headline: "Vaso em boa condição", lead: eta, etaHours };
  return { tone: "ok", state: "Recém-regado", headline: "Vaso bem abastecido", lead: eta, etaHours };
}
