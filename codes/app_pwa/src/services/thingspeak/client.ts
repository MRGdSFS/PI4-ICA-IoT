import { eventFrom } from "../readings/events";
import type { Reading, StationEvent } from "../readings/types";

// Canal público do ThingSpeak: a leitura não usa chave. A chave de escrita fica só no firmware.
const CHANNEL = import.meta.env.VITE_THINGSPEAK_CHANNEL ?? "3601200";
const DAYS = 30;

interface Feed {
  created_at: string;
  entry_id: number;
  field1: string | null;
  field2: string | null;
  field3: string | null;
  field4: string | null;
  field5: string | null;
  field6: string | null;
  field7: string | null;
  field8: string | null;
  status: string | null;
}

const n = (v: string | null | undefined) => {
  if (v === null || v === undefined || v === "") return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
};

export async function fetchThingSpeak(signal?: AbortSignal): Promise<{ readings: Reading[]; events: StationEvent[] }> {
  const url = `https://api.thingspeak.com/channels/${CHANNEL}/feeds.json?days=${DAYS}&results=8000&status=true`;
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`ThingSpeak respondeu ${res.status}`);
  const json = (await res.json()) as { feeds?: Feed[] };
  const readings: Reading[] = [];
  const events: StationEvent[] = [];
  for (const f of json.feeds ?? []) {
    const ts = Date.parse(f.created_at);
    if (!Number.isFinite(ts)) continue;
    const pump = n(f.field7);
    const status = (f.status ?? "").trim();
    const hasData = [f.field1, f.field2, f.field4, f.field5, f.field6].some((v) => n(v) !== null);
    if (hasData) {
      readings.push({
        id: `ts-${f.entry_id}`,
        timestamp: ts,
        timestampEstimated: /hora estimada/i.test(status),
        boot: n(f.field8),
        soilRaw: null,
        soilPercent: n(f.field1),
        airTemperatureC: n(f.field4),
        airHumidityPercent: n(f.field5),
        vpdKpa: n(f.field6),
        u: n(f.field2),
        predictedU1h: n(f.field3),
        pumpDurationMs: pump,
        event: status || null,
        source: "thingspeak",
      });
    }
    if (status) events.push(eventFrom(`ts-ev-${f.entry_id}`, ts, status, pump));
    else if (pump && pump > 0) events.push(eventFrom(`ts-ev-${f.entry_id}`, ts, "rega automatica", pump));
  }
  readings.sort((a, b) => a.timestamp - b.timestamp);
  return { readings, events };
}
