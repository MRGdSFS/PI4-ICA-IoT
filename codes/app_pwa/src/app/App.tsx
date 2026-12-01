import { useState } from "react";
import { STALE_MS } from "../components/common";
import { Icons } from "../components/icons";
import { InstallPrompt } from "../components/InstallPrompt";
import { Dashboard } from "../features/dashboard/Dashboard";
import { Events } from "../features/events/Events";
import { History } from "../features/history/History";
import { Settings } from "../features/notifications/Settings";
import { StoreProvider, useStore } from "../services/readings/context";
import { ago } from "../services/readings/format";
import { useTheme } from "../pwa/theme";

type Page = "overview" | "history" | "events" | "settings";

const NAV: { id: Page; label: string; icon: () => JSX.Element }[] = [
  { id: "overview", label: "Visão geral", icon: Icons.home },
  { id: "history", label: "Histórico", icon: Icons.chart },
  { id: "events", label: "Eventos", icon: Icons.bell },
  { id: "settings", label: "Ajustes", icon: Icons.gear },
];

function Shell() {
  const [page, setPage] = useState<Page>("overview");
  const s = useStore();
  const theme = useTheme();
  const go = (p: Page) => {
    setPage(p);
    window.scrollTo({ top: 0 });
  };
  const last = s.readings.length ? s.readings[s.readings.length - 1] : null;
  const stale = last ? s.now - last.timestamp > STALE_MS : false;
  const tone = s.phase === "loading" ? "" : s.mqtt === "conectado" && !stale ? "ok" : stale ? "warn" : "bad";
  const text = s.phase === "loading" ? "Verificando…" : tone === "ok" ? "Estação online" : stale ? "Dados desatualizados" : "Sem conexão ao vivo";

  return (
    <div className="shell">
      <nav className="nav" aria-label="Principal">
        <div className="brand">
          <img src="./icon.svg" alt="" />
          <div>
            <b>SIT</b>
            <span>Irrigação Inteligente</span>
          </div>
        </div>
        <div className="nav-items">
          {NAV.map(({ id, label, icon: I }) => (
            <button key={id} className="item" aria-current={page === id ? "page" : undefined} onClick={() => go(id)}>
              <I />
              <span>{label}</span>
            </button>
          ))}
        </div>
        <div className="nav-foot">
          <div className="row"><span className={`dot ${tone}`} />{text}</div>
          <div>{last ? `Última leitura ${ago(last.timestamp, s.now)}` : "Sem leituras"}</div>
          <button className="theme-toggle" onClick={() => theme.set(theme.resolved === "dark" ? "light" : "dark")} aria-label={theme.resolved === "dark" ? "Usar tema claro" : "Usar tema escuro"}>
            {theme.resolved === "dark" ? <Icons.sun /> : <Icons.moon />}
            {theme.resolved === "dark" ? "Tema claro" : "Tema escuro"}
          </button>
        </div>
      </nav>
      <main className="main">
        {s.isDemo && <p className="demo-strip"><span className="dot warn" aria-hidden="true" />Dados de demonstração</p>}
        {/* A Visão geral fica montada (só escondida) para a imagem do topo não ser recarregada e decodificada a cada volta. */}
        <div style={{ display: page === "overview" ? "contents" : "none" }}>
          <Dashboard goTo={go} />
        </div>
        {page === "history" && <History />}
        {page === "events" && <Events />}
        {page === "settings" && <Settings />}
      </main>
      <InstallPrompt />
    </div>
  );
}

export function App() {
  return (
    <StoreProvider>
      <Shell />
    </StoreProvider>
  );
}
