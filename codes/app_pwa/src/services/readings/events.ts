import { GAP_MS } from "./metrics";
import type { EventKind, Reading, StationEvent } from "./types";

const plain = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// Traduz o texto de evento da estação (campo "status" do ThingSpeak ou última coluna do CSV do MQTT).
// Não repassa o nome da rede Wi-Fi.
export function classify(raw: string, pumpMs: number | null): { kind: EventKind; text: string } {
  const t = plain(raw);
  const secs = pumpMs && pumpMs > 0 ? ` (${(pumpMs / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} s)` : "";
  if (t.startsWith("rega automatica")) return { kind: "rega", text: `Rega automática${secs}` };
  if (t.startsWith("rega manual")) return { kind: "rega", text: `Rega manual${secs}${/mqtt/.test(t) ? " · pelo MQTT" : /botao/.test(t) ? " · pelo botão" : " · pelo Serial"}` };
  if (t.startsWith("bomba manual")) return { kind: "rega", text: `Bomba acionada manualmente${secs}` };
  if (t.startsWith("wifi conectou")) return { kind: "conexao", text: "Wi-Fi conectou" };
  if (t.startsWith("wifi caiu")) return { kind: "conexao", text: "Wi-Fi caiu" };
  if (t.startsWith("mqtt conectou")) return { kind: "conexao", text: "MQTT conectou" };
  if (t.startsWith("relogio acertado")) return { kind: "conexao", text: "Relógio acertado pela internet" };
  if (t.startsWith("boot")) return { kind: "reinicio", text: `Estação reiniciada${raw.includes(":") ? ` (${raw.split(":").slice(1).join(":").trim()})` : ""}` };
  if (t.startsWith("leitura manual")) return { kind: "leitura-manual", text: "Leitura manual pelo app" };
  if (t.startsWith("calibracao")) return { kind: "ajuste", text: `Calibração${raw.includes(":") ? ":" + raw.split(":").slice(1).join(":") : ""}` };
  if (t.startsWith("modo ")) return { kind: "ajuste", text: cap(raw) };
  if (/decis|segur|bloque|limite/.test(t)) return { kind: "decisao", text: cap(raw) };
  return { kind: "ajuste", text: cap(raw) };
}

export function eventFrom(id: string, timestamp: number, raw: string, pumpMs: number | null): StationEvent {
  const { kind, text } = classify(raw, pumpMs);
  return { id, timestamp, kind, text, observed: true };
}

// Lacunas: intervalos sem leitura maiores que o limite. São inferidas, não vêm da estação.
export function inferGaps(readings: Reading[]): StationEvent[] {
  const out: StationEvent[] = [];
  for (let i = 1; i < readings.length; i++) {
    const d = readings[i].timestamp - readings[i - 1].timestamp;
    if (d > GAP_MS) {
      const min = Math.round(d / 60e3);
      const label = min >= 120 ? `${Math.round(min / 60)} h` : `${min} min`;
      const at = readings[i - 1].timestamp + 10 * 60e3;
      out.push({ id: `gap-${at}`, timestamp: at, kind: "inferido", text: `Sem leituras por ${label} (inferido pela falta de dados)`, observed: false });
    }
  }
  return out;
}
