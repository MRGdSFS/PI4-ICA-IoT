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

export function useWeather(enabled: boolean, refreshKey: number): Weather {
  const [w, setW] = useState<Weather>(EMPTY);

  useEffect(() => {
    if (!enabled) {
      setW((p) => ({ ...p, status: "error" }));
      return;
    }
    let cancelled = false;
    async function load() {
      try {
        const res = await fetch(URL_API);
        if (!res.ok) throw new Error(String(res.status));
        const j = await res.json();
        const t = j.current?.temperature_2m;
        const h = j.current?.relative_humidity_2m;
        if (typeof t !== "number" || typeof h !== "number") throw new Error("resposta sem dados");
        if (!cancelled) setW({ status: "ok", tempC: t, humidityPercent: h, dpvKpa: dpvFrom(t, h), time: Date.now() });
      } catch {
        // mantém o último valor bom, se houver, e marca como indisponível
        if (!cancelled) setW((p) => ({ ...p, status: "error" }));
      }
    }
    setW((p) => (p.status === "ok" ? p : { ...p, status: "loading" }));
    load();
    const id = setInterval(load, REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [enabled, refreshKey]);

  return w;
}
