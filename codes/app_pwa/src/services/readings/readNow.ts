// Comandos que o app publica na estação, ambos fixos (não existe campo de texto livre):
// - "Ler agora": a ação read_now, que só mede e responde;
// - "Regar agora": a mensagem "regar", que dá uma dose de 1 s (~20 mL).
export interface ReadNowRequest {
  action: "read_now";
  request_id: string;
}

export const READ_NOW_TIMEOUT_MS = 15_000;
export const READ_NOW_MIN_INTERVAL_MS = 30_000;

export function newReadNowRequest(): ReadNowRequest {
  return { action: "read_now", request_id: crypto.randomUUID() };
}

// Shell: ainda não há MQTT nem suporte no firmware. Simula a resposta para validar os estados da interface.
export function sendReadNowDemo(_req: ReadNowRequest): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 1400));
}

// "Regar agora": o firmware dá uma dose de 1 s e registra o evento "rega manual (mqtt)", que o app espera ver
// chegar para confirmar. Ele ignora o pedido se já deu as 10 regas do dia, então a falta de confirmação é um
// resultado possível.
export const WATER_COMMAND = "regar";
export const WATER_DOSE_ML = 20;
export const WATER_TIMEOUT_MS = 20_000;
export const WATER_MIN_INTERVAL_MS = 60_000;
export const WATER_CONFIRM_MS = 6_000;
// Trava do app: com o solo acima disso (u > 0,75) o "Regar agora" fica bloqueado. A estação não tem essa trava:
// o comando "regar" pelo MQTT só respeita o limite de 10 doses por dia.
export const WATER_MAX_U = 0.75;

export function sendWaterDemo(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 1500));
}
