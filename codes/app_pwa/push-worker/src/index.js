// Worker de push do SIT: a cada minuto lê o ThingSpeak, aplica as regras de aviso e envia Web Push.
// Inscrições e preferências ficam no KV. A chave privada VAPID é um secret (wrangler secret put).
import { buildPushPayload } from "@block65/webcrypto-web-push";

const TZ = "America/Fortaleza";
const LIMITS = { dpv: 1.8, heat: 35, dryAir: 40, staleMs: 15 * 60e3, offlineMs: 25 * 60e3, longPumpMs: 30_000 };

const n = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const pt = (x, d = 1) => x.toLocaleString("pt-BR", { maximumFractionDigits: d });
const hm = (d) => new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
const dayKey = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(d);
const plural = (k, one, many) => `${k} ${k === 1 ? one : many}`;

const inQuiet = (q, d) => {
  if (!q?.on) return false;
  const t = hm(d);
  return q.from <= q.to ? t >= q.from && t < q.to : t >= q.from || t < q.to; // pode cruzar a meia-noite
};

async function sha(s) {
  const b = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

async function allSubs(env) {
  const out = [];
  let cursor;
  do {
    const l = await env.SIT_KV.list({ prefix: "sub:", cursor });
    for (const k of l.keys) {
      const v = await env.SIT_KV.get(k.name, "json");
      if (v) out.push({ key: k.name, ...v });
    }
    cursor = l.list_complete ? undefined : l.cursor;
  } while (cursor);
  return out;
}

async function sendTo(env, s, payload) {
  const vapid = { subject: env.VAPID_SUBJECT, publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY };
  const req = await buildPushPayload({ data: JSON.stringify(payload), options: { ttl: 3600 } }, s.subscription, vapid);
  const res = await fetch(s.subscription.endpoint, req);
  if (res.status === 404 || res.status === 410) await env.SIT_KV.delete(s.key); // inscrição expirada
  else if (!res.ok) console.log("push falhou", res.status);
}

async function notify(env, subs, pref, title, body, { urgent = false, tag = pref } = {}) {
  const now = new Date();
  for (const s of subs) {
    if (!s.prefs?.[pref]) continue;
    if (!urgent && inQuiet(s.quiet, now)) continue;
    try {
      await sendTo(env, s, { title, body, tag, url: "./" });
    } catch (e) {
      console.log("erro ao enviar", String(e));
    }
  }
}

async function feeds(env, query) {
  const r = await fetch(`https://api.thingspeak.com/channels/${env.THINGSPEAK_CHANNEL}/feeds.json?status=true&${query}`);
  if (!r.ok) throw new Error(`ThingSpeak ${r.status}`);
  return (await r.json()).feeds ?? [];
}

// Condição já avisada: só avisa na entrada, não a cada leitura.
function edge(st, name, active, fire) {
  if (active && !st.flags[name]) fire();
  st.flags[name] = active;
}

// Textos dos resumos, a partir dos dados reais do ThingSpeak.
async function dailyBody(env, key) {
  const today = (await feeds(env, "days=2&results=800")).filter((f) => dayKey(new Date(f.created_at)) === key);
  const regas = today.filter((f) => (f.status ?? "").toLowerCase().startsWith("rega")).length;
  const t = today.map((f) => n(f.field4)).filter((x) => x !== null);
  const range = t.length ? ` Ar de ${pt(Math.min(...t), 0)} a ${pt(Math.max(...t), 0)} °C.` : "";
  return `${plural(regas, "rega", "regas")} hoje.${range}`;
}
async function weeklyBody(env) {
  const week = await feeds(env, "days=7&results=8000");
  const regas = week.filter((f) => (f.status ?? "").toLowerCase().startsWith("rega")).length;
  return `${plural(regas, "rega", "regas")} nos últimos 7 dias.`;
}

async function run(env) {
  const subs = await allSubs(env);
  const st = (await env.SIT_KV.get("state", "json")) ?? { last: null, flags: {}, daily: "", weekly: "" };
  const before = JSON.stringify(st);
  const list = await feeds(env, "results=30");
  const jobs = [];
  const fire = (...a) => jobs.push(notify(env, subs, ...a));

  if (list.length) {
    const newest = list[list.length - 1];
    const fresh = st.last === null ? [] : list.filter((f) => f.entry_id > st.last); // 1ª execução só marca o ponto de partida
    for (const f of fresh) {
      const status = (f.status ?? "").trim().toLowerCase();
      const pump = n(f.field7);
      const u1h = n(f.field3), temp = n(f.field4), ar = n(f.field5), vpd = n(f.field6);
      if (st.flags.offline) fire("online", "Estação de volta", "A estação voltou a enviar leituras.");
      st.flags.offline = false;
      st.flags.stale = false;
      if (status.startsWith("rega") || (pump && pump > 0)) fire("rega", "Rega registrada", `A estação regou${pump ? ` por ${pt(pump / 1000)} s` : ""}.`);
      if (pump && pump > LIMITS.longPumpMs) fire("long-pump", "Bomba ligada por muito tempo", `Rega de ${pt(pump / 1000)} s, acima do normal.`);
      if (status.startsWith("boot")) fire("restart", "Estação reiniciada", "A estação reiniciou e já está enviando dados.");
      edge(st, "dry", u1h !== null && u1h < 0, () => fire("dry", "Solo ficando seco", `O modelo prevê u = ${pt(u1h, 2)} em 1 h.`));
      edge(st, "dpv", vpd !== null && vpd > LIMITS.dpv, () => fire("dpv", "DPV alto", `${pt(vpd, 2)} kPa: a planta está perdendo muita água.`));
      edge(st, "heat", temp !== null && temp > LIMITS.heat, () => fire("heat", "Temperatura alta", `${pt(temp)} °C no ar.`));
      edge(st, "dryAir", ar !== null && ar < LIMITS.dryAir, () => fire("dry-air", "Ar muito seco", `Umidade do ar em ${pt(ar, 0)} %.`));
    }
    st.last = newest.entry_id;

    const age = Date.now() - Date.parse(newest.created_at);
    if (age > LIMITS.staleMs && !st.flags.stale) {
      st.flags.stale = true;
      fire("stale", "Leituras desatualizadas", "Faz mais de 15 min sem leitura nova da estação.");
    }
    if (age > LIMITS.offlineMs && !st.flags.offline) {
      st.flags.offline = true;
      fire("offline", "Estação sem comunicação", "Sem leituras há mais de 25 min. A estação pode estar offline.", { urgent: true });
    }
  }

  // resumos
  const d = new Date();
  const key = dayKey(d);
  const [h, m] = hm(d).split(":").map(Number);
  if (h === 20 && m < 10 && st.daily !== key) {
    st.daily = key;
    fire("daily", "Resumo do dia", await dailyBody(env, key));
  }
  if (new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "short" }).format(d) === "Mon" && h === 8 && m < 10 && st.weekly !== key) {
    st.weekly = key;
    fire("weekly", "Resumo da semana", await weeklyBody(env));
  }

  await Promise.all(jobs);
  if (JSON.stringify(st) !== before) await env.SIT_KV.put("state", JSON.stringify(st)); // KV grátis: só grava se mudou
}

// ------------------------------------------------------------ HTTP
const json = (body, code, h) => new Response(JSON.stringify(body), { status: code, headers: { "Content-Type": "application/json", ...h } });
const validSub = (s) => s && typeof s.endpoint === "string" && s.endpoint.startsWith("https://") && s.keys?.p256dh && s.keys?.auth;
const cleanPrefs = (p) => Object.fromEntries(Object.entries(p ?? {}).filter(([, v]) => typeof v === "boolean"));
const cleanQuiet = (q) => ({ on: !!q?.on, from: /^\d\d:\d\d$/.test(q?.from) ? q.from : "22:00", to: /^\d\d:\d\d$/.test(q?.to) ? q.to : "06:00" });

async function handle(req, env) {
  const allow = (env.ALLOW_ORIGIN ?? "").split(",").map((s) => s.trim());
  const o = req.headers.get("Origin");
  const h = { "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Access-Control-Allow-Headers": "Content-Type", Vary: "Origin" };
  if (o && allow.includes(o)) h["Access-Control-Allow-Origin"] = o;
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: h });
  const { pathname } = new URL(req.url);
  try {
    if (req.method === "GET" && pathname === "/vapid") return json({ publicKey: env.VAPID_PUBLIC_KEY }, 200, h);
    if (req.method === "GET" && pathname === "/health") return json({ ok: true }, 200, h);
    if (req.method === "POST" && pathname === "/subscribe") {
      const b = await req.json();
      if (!validSub(b.subscription)) return json({ error: "inscrição inválida" }, 400, h);
      const sub = { subscription: { expirationTime: null, ...b.subscription }, prefs: cleanPrefs(b.prefs), quiet: cleanQuiet(b.quiet) };
      await env.SIT_KV.put(`sub:${await sha(b.subscription.endpoint)}`, JSON.stringify(sub));
      return json({ ok: true }, 200, h);
    }
    if (req.method === "POST" && pathname === "/unsubscribe") {
      const b = await req.json();
      if (typeof b.endpoint === "string") await env.SIT_KV.delete(`sub:${await sha(b.endpoint)}`);
      return json({ ok: true }, 200, h);
    }
    if (req.method === "POST" && pathname === "/test") {
      const b = await req.json();
      const key = `sub:${await sha(String(b.endpoint))}`;
      const s = await env.SIT_KV.get(key, "json");
      if (!s) return json({ error: "inscrição não encontrada" }, 404, h);
      await sendTo(env, { key, ...s }, { title: "Avisos do SIT ativados", body: "Você vai receber os avisos escolhidos, mesmo com o app fechado.", tag: "teste", url: "./" });
      return json({ ok: true }, 200, h);
    }
    // Teste de cada tipo de aviso: exige a senha TEST_TOKEN (secret) e ignora preferências e "não incomodar".
    if (req.method === "POST" && pathname === "/simulate") {
      if (!env.TEST_TOKEN || req.headers.get("X-Test-Token") !== env.TEST_TOKEN) return json({ error: "não encontrado" }, 404, h);
      const tipo = new URL(req.url).searchParams.get("tipo") ?? "all";
      const key = dayKey(new Date());
      const samples = {
        offline: ["Estação sem comunicação", "Sem leituras há mais de 25 min. A estação pode estar offline."],
        online: ["Estação de volta", "A estação voltou a enviar leituras."],
        stale: ["Leituras desatualizadas", "Faz mais de 15 min sem leitura nova da estação."],
        restart: ["Estação reiniciada", "A estação reiniciou e já está enviando dados."],
        rega: ["Rega registrada", "A estação regou por 1 s."],
        dry: ["Solo ficando seco", "O modelo prevê u = -0,12 em 1 h."],
        "long-pump": ["Bomba ligada por muito tempo", "Rega de 42 s, acima do normal."],
        dpv: ["DPV alto", "1,92 kPa: a planta está perdendo muita água."],
        heat: ["Temperatura alta", "36,4 °C no ar."],
        "dry-air": ["Ar muito seco", "Umidade do ar em 34 %."],
        daily: ["Resumo do dia", await dailyBody(env, key)],
        weekly: ["Resumo da semana", await weeklyBody(env)],
      };
      const tipos = tipo === "all" ? Object.keys(samples) : [tipo];
      if (tipos.some((t) => !samples[t])) return json({ error: "tipo inválido", validos: Object.keys(samples) }, 400, h);
      const subs = await allSubs(env);
      for (const t of tipos) {
        for (const s of subs) await sendTo(env, s, { title: `Teste · ${samples[t][0]}`, body: samples[t][1], tag: `teste-${t}`, url: "./" });
      }
      return json({ ok: true, enviados: tipos.length, inscritos: subs.length }, 200, h);
    }
    return json({ error: "não encontrado" }, 404, h);
  } catch (e) {
    return json({ error: String(e.message ?? e) }, 400, h);
  }
}

export default {
  fetch: handle,
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(run(env).catch((e) => console.log("falha no ciclo", String(e))));
  },
};
