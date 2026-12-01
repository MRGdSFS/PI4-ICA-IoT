import { useEffect, useState } from "react";
import { dpvFrom } from "./openMeteo";

// Série horária do Open-Meteo para comparar com o sensor da estação (mesmas coordenadas do cartão de clima).
const LAT = Number(import.meta.env.VITE_LAT ?? -3.744691);
const LON = Number(import.meta.env.VITE_LON ?? -38.578224);

export interface ExtPoint { t: number; v: number }
export interface ExtSeries {
  status: "idle" | "loading" | "ok" | "error";
  temp: ExtPoint[];
  hum: ExtPoint[];
  dpv: ExtPoint[];
}

const IDLE: ExtSeries = { status: "idle", temp: [], hum: [], dpv: [] };

export function useOpenMeteoSeries(enabled: boolean, from: number, to: number): ExtSeries {
  const [s, setS] = useState<ExtSeries>(IDLE);
  const fromDay = Math.floor(from / 3600e3);
  const toDay = Math.floor(to / 3600e3);

  useEffect(() => {
    if (!enabled) {
      setS(IDLE);
      return;
    }
    let cancelled = false;
    setS((p) => ({ ...p, status: "loading" }));
    const pastDays = Math.min(92, Math.max(1, Math.ceil((Date.now() - from) / 86400e3)));
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${LAT}&longitude=${LON}` +
      `&hourly=temperature_2m,relative_humidity_2m&past_days=${pastDays}&forecast_days=1&timeformat=unixtime&timezone=America%2FFortaleza`;
    fetch(url)
      .then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.json();
      })
      .then((j) => {
        const times: number[] = j.hourly?.time ?? [];
        const temps: (number | null)[] = j.hourly?.temperature_2m ?? [];
        const hums: (number | null)[] = j.hourly?.relative_humidity_2m ?? [];
        const temp: ExtPoint[] = [];
        const hum: ExtPoint[] = [];
        const dpv: ExtPoint[] = [];
        times.forEach((t, i) => {
          const ms = t * 1000;
          if (ms < from || ms > to) return;
          const T = temps[i];
          const H = hums[i];
          if (typeof T === "number") temp.push({ t: ms, v: T });
          if (typeof H === "number") hum.push({ t: ms, v: H });
          if (typeof T === "number" && typeof H === "number") dpv.push({ t: ms, v: dpvFrom(T, H) });
        });
        if (!cancelled) setS({ status: "ok", temp, hum, dpv });
      })
      .catch(() => {
        if (!cancelled) setS({ ...IDLE, status: "error" });
      });
    return () => {
      cancelled = true;
    };
    // from/to variam a cada instante; reagrupa por hora para não refazer a consulta à toa
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, fromDay, toDay]);

  return s;
}
