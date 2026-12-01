// Servidor de push do SIT: escuta o MQTT da estação e envia Web Push aos aparelhos inscritos.
// O app só guarda a inscrição e as preferências aqui; as regras de aviso rodam neste processo.
import http from "node:http";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import mqtt from "mqtt";
import webpush from "web-push";

const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT = "mailto:contato@exemplo.com" } = process.env;
const PORT = Number(process.env.PORT ?? 8787);
const ALLOW = (process.env.ALLOW_ORIGIN ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const BROKER = process.env.MQTT_URL ?? "mqtts://broker.hivemq.com:8883";
const BASE = process.env.MQTT_TOPIC ?? "sit/ufc-pi4/estacao01";
const DB = new URL("./data.json", import.meta.url);
const TZ = "America/Fortaleza";

if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
  console.error("Defina VAPID_PUBLIC_KEY e VAPID_PRIVATE_KEY (npm run keys) no arquivo .env.");
  process.exit(1);
}
webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);

// ------------------------------------------------------------ inscrições
/** @type {Record<string, {subscription: any, prefs: Record<string, boolean>, quiet: {on: boolean, from: string, to: string}}>} */
let subs = {};
try {
  if (existsSync(DB)) subs = JSON.parse(readFileSync(DB, "utf8"));
} catch {
  subs = {};
}
const save = () => {
  try {
    writeFileSync(DB, JSON.stringify(subs));
  } catch (e) {
    console.error("Não consegui gravar data.json:", e.message);
  }
};

// ------------------------------------------------------------ envio
const hm = (d) => new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
const inQuiet = (q, d) => {
  if (!q?.on) return false;
  const t = hm(d);
  return q.from <= q.to ? t >= q.from && t < q.to : t >= q.from || t < q.to; // intervalo pode cruzar a meia-noite
};

async function notify(pref, title, body, { urgent = false, tag = pref } = {}) {
  const now = new Date();
  for (const [id, s] of Object.entries(subs)) {
    if (!s.prefs?.[pref]) continue;
    if (!urgent && inQuiet(s.quiet, now)) continue;
    try {
      await webpush.sendNotification(s.subscription, JSON.stringify({ title, body, tag, url: "./" }), { TTL: 3600 });
    } catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) {
        delete subs[id]; // inscrição expirada ou removida pelo navegador
        save();
      } else console.error("Falha ao enviar push:", e.statusCode ?? e.message);
    }
  }
}

// ------------------------------------------------------------ regras
const LIMITS = { dpv: 1.8, heat: 35, dryAir: 40, staleMs: 15 * 60e3, longPumpMs: 30_000 };
const flags = {}; // condições já avisadas, para só avisar na entrada (e não a cada leitura)
let lastReadingAt = null;
let stationOnline = null;
const day = { key: "", regas: 0, tMin: Infinity, tMax: -Infinity, uMin: Infinity, dpvMax: -Infinity };
const week = { regas: 0, days: 0, tMax: -Infinity };
const lastSummary = { daily: "", weekly: "" };

function edge(name, active, fire) {
  if (active && !flags[name]) fire();
  flags[name] = active;
}

const n = (v) => (v === undefined || v.trim() === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const pt = (x, d = 1) => x.toLocaleString("pt-BR", { maximumFractionDigits: d });

function onReading(line) {
  const c = line.trim().split(",");
  if (c.length < 14) return;
  lastReadingAt = Date.now();
  flags.stale = false;
  const temp = n(c[6]), ar = n(c[7]), vpd = n(c[8]), u1h = n(c[11]), pump = n(c[12]);
  const ev = c.slice(13).join(",").trim().toLowerCase();

  if (ev.startsWith("rega")) {
    day.regas++;
    week.regas++;
    notify("rega", "Rega registrada", `A estação regou${pump ? ` por ${pt(pump / 1000)} s` : ""}.`);
  }
  if (pump && pump > LIMITS.longPumpMs) notify("long-pump", "Bomba ligada por muito tempo", `Rega de ${pt(pump / 1000)} s, acima do normal.`);
  if (ev.startsWith("boot")) notify("restart", "Estação reiniciada", "A estação reiniciou e já está enviando dados.");

  edge("dry", u1h !== null && u1h < 0, () => notify("dry", "Solo ficando seco", `O modelo prevê u = ${pt(u1h, 2)} em 1 h.`));
  edge("dpv", vpd !== null && vpd > LIMITS.dpv, () => notify("dpv", "DPV alto", `${pt(vpd, 2)} kPa: a planta está perdendo muita água.`));
  edge("heat", temp !== null && temp > LIMITS.heat, () => notify("heat", "Temperatura alta", `${pt(temp)} °C no ar.`));
  edge("dryAir", ar !== null && ar < LIMITS.dryAir, () => notify("dry-air", "Ar muito seco", `Umidade do ar em ${pt(ar, 0)} %.`));

  const key = new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());
  if (day.key !== key) {
    Object.assign(day, { key, regas: ev.startsWith("rega") ? 1 : 0, tMin: Infinity, tMax: -Infinity, uMin: Infinity, dpvMax: -Infinity });
  }
  if (temp !== null) {
    day.tMin = Math.min(day.tMin, temp);
    day.tMax = Math.max(day.tMax, temp);
  }
  const u = n(c[10]);
  if (u !== null) day.uMin = Math.min(day.uMin, u);
  if (vpd !== null) day.dpvMax = Math.max(day.dpvMax, vpd);
}

function onStatus(text) {
  const online = text.trim() === "online";
  if (stationOnline !== null && online !== stationOnline) {
    if (online) notify("online", "Estação de volta", "A estação voltou a se conectar.");
    else notify("offline", "Estação offline", "O broker informou que a estação desconectou.", { urgent: true });
  }
  stationOnline = online;
}

// verificações periódicas: leituras atrasadas e resumos
setInterval(() => {
  const now = Date.now();
  if (lastReadingAt && stationOnline !== false && now - lastReadingAt > LIMITS.staleMs && !flags.stale) {
    flags.stale = true;
    notify("stale", "Leituras desatualizadas", "Faz mais de 15 min sem leitura nova da estação.");
  }
  const d = new Date(now);
  const key = new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(d);
  const [h, m] = hm(d).split(":").map(Number);
  if (h === 20 && m < 5 && lastSummary.daily !== key && day.key === key) {
    lastSummary.daily = key;
    const t = Number.isFinite(day.tMin) ? ` Ar de ${pt(day.tMin, 0)} a ${pt(day.tMax, 0)} °C.` : "";
    notify("daily", "Resumo do dia", `${day.regas} ${day.regas === 1 ? "rega" : "regas"} hoje.${t}`);
    week.days++;
    week.tMax = Math.max(week.tMax, day.tMax);
  }
  const wd = new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "short" }).format(d);
  if (wd === "Mon" && h === 8 && m < 5 && lastSummary.weekly !== key) {
    lastSummary.weekly = key;
    notify("weekly", "Resumo da semana", `${week.regas} ${week.regas === 1 ? "rega" : "regas"} nos últimos ${Math.max(week.days, 1)} dias.`);
    Object.assign(week, { regas: 0, days: 0, tMax: -Infinity });
  }
}, 60e3);

// ------------------------------------------------------------ MQTT
const client = mqtt.connect(BROKER, { clientId: `sit-push-${Math.random().toString(16).slice(2, 10)}`, reconnectPeriod: 5000 });
client.on("connect", () => {
  console.log("MQTT conectado");
  client.subscribe([`${BASE}/leituras`, `${BASE}/status`]);
});
client.on("error", (e) => console.error("MQTT:", e.message));
client.on("message", (topic, payload) => {
  const text = payload.toString();
  if (topic.endsWith("/status")) onStatus(text);
  else onReading(text);
});

// ------------------------------------------------------------ HTTP
const cors = (req, res) => {
  const o = req.headers.origin;
  if (o && (ALLOW.includes(o) || ALLOW.includes("*"))) {
    res.setHeader("Access-Control-Allow-Origin", o);
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
};
const json = (res, code, body) => {
  res.writeHead(code, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
};
const body = (req) =>
  new Promise((ok, fail) => {
    let s = "";
    req.on("data", (d) => {
      s += d;
      if (s.length > 20_000) fail(new Error("corpo grande demais"));
    });
    req.on("end", () => {
      try {
        ok(JSON.parse(s || "{}"));
      } catch (e) {
        fail(e);
      }
    });
  });
const validSub = (s) => s && typeof s.endpoint === "string" && s.endpoint.startsWith("https://") && s.keys?.p256dh && s.keys?.auth;
const cleanPrefs = (p) => Object.fromEntries(Object.entries(p ?? {}).filter(([, v]) => typeof v === "boolean"));
const cleanQuiet = (q) => ({ on: !!q?.on, from: /^\d\d:\d\d$/.test(q?.from) ? q.from : "22:00", to: /^\d\d:\d\d$/.test(q?.to) ? q.to : "06:00" });

http
  .createServer(async (req, res) => {
    cors(req, res);
    if (req.method === "OPTIONS") return res.writeHead(204).end();
    try {
      if (req.method === "GET" && req.url === "/vapid") return json(res, 200, { publicKey: VAPID_PUBLIC_KEY });
      if (req.method === "GET" && req.url === "/health") return json(res, 200, { ok: true, inscritos: Object.keys(subs).length, mqtt: client.connected });
      if (req.method === "POST" && req.url === "/subscribe") {
        const b = await body(req);
        if (!validSub(b.subscription)) return json(res, 400, { error: "inscrição inválida" });
        subs[b.subscription.endpoint] = { subscription: b.subscription, prefs: cleanPrefs(b.prefs), quiet: cleanQuiet(b.quiet) };
        save();
        return json(res, 200, { ok: true });
      }
      if (req.method === "POST" && req.url === "/unsubscribe") {
        const b = await body(req);
        delete subs[b.endpoint];
        save();
        return json(res, 200, { ok: true });
      }
      if (req.method === "POST" && req.url === "/test") {
        const b = await body(req);
        const s = subs[b.endpoint];
        if (!s) return json(res, 404, { error: "inscrição não encontrada" });
        await webpush.sendNotification(s.subscription, JSON.stringify({ title: "Avisos do SIT ativados", body: "Você vai receber os avisos escolhidos, mesmo com o app fechado.", tag: "teste", url: "./" }));
        return json(res, 200, { ok: true });
      }
      json(res, 404, { error: "não encontrado" });
    } catch (e) {
      json(res, 400, { error: String(e.message ?? e) });
    }
  })
  .listen(PORT, () => console.log(`Push do SIT em http://localhost:${PORT}`));
