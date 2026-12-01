// Web Push: inscreve este aparelho no servidor de push (pasta push-server) e mantém as preferências em sincronia.
const BASE = (import.meta.env.VITE_PUSH_URL ?? "") as string;

export type PushState = "indisponivel" | "sem-servidor" | "negado" | "desativado" | "ativo";

export const pushConfigured = () => BASE !== "";

const supported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window && import.meta.env.PROD;

function keyBytes(b64: string) {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

async function registration() {
  return navigator.serviceWorker.ready;
}

async function post(path: string, data: unknown) {
  const r = await fetch(`${BASE}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
  if (!r.ok) throw new Error(`Servidor de avisos respondeu ${r.status}`);
}

export async function pushState(): Promise<PushState> {
  if (!supported()) return "indisponivel";
  if (!BASE) return "sem-servidor";
  if (Notification.permission === "denied") return "negado";
  try {
    const sub = await (await registration()).pushManager.getSubscription();
    return sub && Notification.permission === "granted" ? "ativo" : "desativado";
  } catch {
    return "desativado";
  }
}

export async function enablePush(prefs: Record<string, boolean>, quiet: unknown): Promise<PushState> {
  if (!supported() || !BASE) return pushState();
  const perm = await Notification.requestPermission();
  if (perm !== "granted") return perm === "denied" ? "negado" : "desativado";
  const reg = await registration();
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    const { publicKey } = (await (await fetch(`${BASE}/vapid`)).json()) as { publicKey: string };
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
  }
  await post("/subscribe", { subscription: sub.toJSON(), prefs, quiet });
  await post("/test", { endpoint: sub.endpoint }).catch(() => undefined);
  return "ativo";
}

export async function syncPush(prefs: Record<string, boolean>, quiet: unknown) {
  if (!supported() || !BASE || Notification.permission !== "granted") return;
  try {
    const sub = await (await registration()).pushManager.getSubscription();
    if (sub) await post("/subscribe", { subscription: sub.toJSON(), prefs, quiet });
  } catch {
    /* sem rede ou servidor fora do ar: tenta de novo na próxima alteração */
  }
}

export async function disablePush(): Promise<PushState> {
  try {
    const sub = await (await registration()).pushManager.getSubscription();
    if (sub) {
      await post("/unsubscribe", { endpoint: sub.endpoint }).catch(() => undefined);
      await sub.unsubscribe();
    }
  } catch {
    /* já estava desativado */
  }
  return pushState();
}
