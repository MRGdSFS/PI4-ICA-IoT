import { useEffect, useState } from "react";

// Clima externo (Open-Meteo): API pública, sem chave. Coordenadas padrão: Bloco 725 (DETI), Campus do Pici, Fortaleza.
const LAT = Number(import.meta.env.VITE_LAT ?? -3.744691);
const LON = Number(import.meta.env.VITE_LON ?? -38.578224);
const URL_API = `https://api.open-meteo.com/v1/forecast?latitude=${LAT}&longitude=${LON}&current=temperature_2m,relative_humidity_2m&timezone=America%2FFortaleza`;
const REFRESH_MS = 15 * 60e3;

export interface Weather {
  status: "loading" | "ok" | "error";
  tempC: number | null;
  humidityPercent: number | null;
  dpvKpa: number | null;
  time: number | null;
}

const EMPTY: Weather = { status: "loading", tempC: null, humidityPercent: null, dpvKpa: null, time: null };

// Déficit de pressão de vapor (kPa) a partir de temperatura e umidade relativa.
export function dpvFrom(tempC: number, rhPercent: number): number {
  const es = 0.6108 * Math.exp((17.27 * tempC) / (tempC + 237.3));
  return Math.max(0, es * (1 - rhPercent / 100));
}

const CACHE_KEY = "sit.weather.v1";
const CACHE_MAX_MS = 3 * 3600e3; // valor guardado só vale por 3 h
const RETRY_MS = [20e3, 60e3, 3 * 60e3, 5 * 60e3]; // quando a API falha, tenta de novo cedo

function readCache(): Weather | null {
  try {
    const c = JSON.parse(localStorage.getItem(CACHE_KEY) ?? "null");
    if (c && typeof c.tempC === "number" && typeof c.humidityPercent === "number" && Date.now() - c.time < CACHE_MAX_MS) {
      return { status: "ok", tempC: c.tempC, humidityPercent: c.humidityPercent, dpvKpa: dpvFrom(c.tempC, c.humidityPercent), time: c.time };
    }
  } catch { /* sem cache */ }
  return null;
}

export function useWeather(enabled: boolean, refreshKey: number): Weather {
  const [w, setW] = useState<Weather>(() => readCache() ?? EMPTY);

  useEffect(() => {
    if (!enabled) {
      setW((p) => ({ ...p, status: "error" }));
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let fails = 0;
    async function load() {
      try {
        const res = await fetch(URL_API);
        if (!res.ok) throw new Error(String(res.status));
        const j = await res.json();
        const t = j.current?.temperature_2m;
        const h = j.current?.relative_humidity_2m;
        if (typeof t !== "number" || typeof h !== "number") throw new Error("resposta sem dados");
        fails = 0;
        const time = Date.now();
        try { localStorage.setItem(CACHE_KEY, JSON.stringify({ tempC: t, humidityPercent: h, time })); } catch { /* ok */ }
        if (!cancelled) setW({ status: "ok", tempC: t, humidityPercent: h, dpvKpa: dpvFrom(t, h), time });
        if (!cancelled) timer = setTimeout(load, REFRESH_MS);
      } catch {
        // mantém o último valor bom (se houver) e tenta de novo em breve
        if (!cancelled) setW((p) => (p.tempC !== null && p.time !== null && Date.now() - p.time < CACHE_MAX_MS ? p : { ...p, status: "error" }));
        if (!cancelled) timer = setTimeout(load, RETRY_MS[Math.min(fails++, RETRY_MS.length - 1)]);
      }
    }
    setW((p) => (p.status === "ok" ? p : { ...p, status: p.tempC !== null ? p.status : "loading" }));
    load();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [enabled, refreshKey]);

  return w;
}
