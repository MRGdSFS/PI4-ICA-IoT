// Cliente tipado do comando "Ler agora". Só publica a ação read_now; não existe campo de texto livre
// e a ação "regar" não faz parte deste app.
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
