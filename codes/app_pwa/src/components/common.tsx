import type { ReactNode } from "react";
import { Icons } from "./icons";
import { useStore } from "../services/readings/context";
import { ago } from "../services/readings/format";

export const STALE_MS = 15 * 60e3;

export function useStatus() {
  const s = useStore();
  const last = s.readings.length ? s.readings[s.readings.length - 1] : null;
  const stale = last ? s.now - last.timestamp > STALE_MS : false;
  return { last, stale, store: s };
}

export function StatusBadges() {
  const { last, stale, store } = useStatus();
  const tone = store.phase === "loading" ? "" : store.mqtt === "conectado" && !stale ? "ok" : stale ? "warn" : "bad";
  const station =
    store.phase === "loading" ? "Verificando estação…"
    : tone === "ok" ? "Estação online"
    : stale ? "Dados desatualizados"
    : "Sem conexão ao vivo";
  const mqtt = store.mqtt === "conectado" ? "MQTT conectado" : store.mqtt === "conectando" ? "Conectando ao MQTT…" : "MQTT desconectado";
  return (
    <p className="statusline">
      <span className={`dot ${tone}`} aria-hidden="true" />
      <strong>{station}</strong>
      <span>{mqtt}</span>
      {last && <span>Última leitura {ago(last.timestamp, store.now)}</span>}
      {store.isDemo && <span className="demo-tag">Dados de demonstração</span>}
    </p>
  );
}

export function Skeleton({ h = 20, w = "100%" }: { h?: number; w?: string | number }) {
  return <div className="skeleton" style={{ height: h, width: w }} aria-hidden="true" />;
}

export function Empty({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="card empty">
      <div className="badge-ico"><Icons.gap /></div>
      <h2>{title}</h2>
      <p>{children}</p>
      {action}
    </div>
  );
}

export function PageHeader({ title, sub, right, eyebrow }: { title: string; sub?: string; right?: ReactNode; eyebrow?: string }) {
  return (
    <>
      <header className="topbar">
        <img className="topbar-art" src={`${import.meta.env.BASE_URL}banner.jpg`} alt="" />
        <div>
          {eyebrow && <p className="eyebrow">{eyebrow}</p>}
          <h1>{title}</h1>
          {sub && <p className="sub">{sub}</p>}
        </div>
      </header>
      {right && <div className="page-tools">{right}</div>}
    </>
  );
}
