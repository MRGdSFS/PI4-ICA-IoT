import { useEffect, useState, type ReactNode } from "react";
import { PageHeader } from "../../components/common";
import { usePwa } from "../../pwa/register";
import { disablePush, enablePush, pushState, syncPush, type PushState } from "../../pwa/push";
import { useTheme, type ThemePref } from "../../pwa/theme";
import { useStore } from "../../services/readings/context";
import { dateTime } from "../../services/readings/format";
import type { Scenario } from "../../services/readings/types";

const KEY = "sit.notif.prefs";
const GROUPS = [
  {
    title: "Estação",
    items: [
      { id: "offline", label: "Estação offline", help: "Quando o broker publicar “offline” (Last Will)." },
      { id: "online", label: "Estação de volta", help: "Quando a estação voltar a se conectar." },
      { id: "stale", label: "Leituras desatualizadas", help: "Quando passar de 15 min sem leitura nova." },
      { id: "restart", label: "Reinício da estação", help: "Quando a estação reiniciar." },
    ],
  },
  {
    title: "Irrigação",
    items: [
      { id: "rega", label: "Rega automática", help: "Quando a estação registrar uma rega." },
      { id: "dry", label: "Solo ficando seco", help: "Quando o índice u previsto em 1 h cair abaixo de 0." },
      { id: "long-pump", label: "Bomba ligada por muito tempo", help: "Quando uma rega durar mais que o normal." },
    ],
  },
  {
    title: "Clima",
    items: [
      { id: "dpv", label: "DPV alto", help: "Quando o DPV passar de 1,8 kPa (planta perdendo muita água)." },
      { id: "heat", label: "Temperatura alta", help: "Quando o ar passar de 35 °C." },
      { id: "dry-air", label: "Ar muito seco", help: "Quando a umidade do ar cair abaixo de 40 %." },
    ],
  },
  {
    title: "Resumos",
    items: [
      { id: "daily", label: "Resumo diário", help: "Regas, mínimas e máximas do dia, uma vez por dia." },
      { id: "weekly", label: "Resumo semanal", help: "Balanço da semana, toda segunda-feira." },
    ],
  },
] as const;
const QUIET_KEY = "sit.notif.quiet";

function loadQuiet(): { on: boolean; from: string; to: string } {
  try {
    return { on: false, from: "22:00", to: "06:00", ...JSON.parse(localStorage.getItem(QUIET_KEY) ?? "{}") };
  } catch {
    return { on: false, from: "22:00", to: "06:00" };
  }
}

function load(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}");
  } catch {
    return {};
  }
}

const SCENARIOS: { id: Scenario; label: string }[] = [
  { id: "normal", label: "Normal" },
  { id: "carregando", label: "Carregando" },
  { id: "sem-dados", label: "Sem dados no ThingSpeak" },
  { id: "erro-api", label: "Erro temporário da API" },
  { id: "mqtt-desconectado", label: "MQTT desconectado" },
  { id: "desatualizado", label: "Estação sem comunicação recente" },
  { id: "offline", label: "App offline (cache)" },
];

function Section({ title, desc, children }: { title: string; desc?: string; children: ReactNode }) {
  return (
    <section className="set-sec">
      <div className="set-head">
        <h2>{title}</h2>
        {desc && <p>{desc}</p>}
      </div>
      <div className="set-card">{children}</div>
    </section>
  );
}

function Row({ title, desc, id, stack, children }: { title: string; desc?: string; id?: string; stack?: boolean; children: ReactNode }) {
  return (
    <div className={`set-row${stack ? " stack" : ""}`}>
      <div className="set-text">
        <strong id={id}>{title}</strong>
        {desc && <p>{desc}</p>}
      </div>
      <div className="set-ctl">{children}</div>
    </div>
  );
}

const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);

export function Settings() {
  const s = useStore();
  const pwa = usePwa();
  const theme = useTheme();
  const [prefs, setPrefs] = useState(load);
  const [push, setPush] = useState<PushState | "ocupado">("desativado");
  useEffect(() => {
    pushState().then(setPush);
  }, []);

  function toggle(id: string) {
    const next = { ...prefs, [id]: !prefs[id] };
    setPrefs(next);
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch { /* armazenamento indisponível: a preferência vale só nesta sessão */ }
    void syncPush(next, quiet);
  }

  const [quiet, setQuiet] = useState(loadQuiet);
  function saveQuiet(q: typeof quiet) {
    setQuiet(q);
    try {
      localStorage.setItem(QUIET_KEY, JSON.stringify(q));
    } catch { /* vale só nesta sessão */ }
    void syncPush(prefs, q);
  }

  async function turnOn() {
    setPush("ocupado");
    try {
      setPush(await enablePush(prefs, quiet));
    } catch {
      setPush("desativado");
    }
  }
  async function turnOff() {
    setPush("ocupado");
    setPush(await disablePush());
  }

  const pushDesc: Record<PushState | "ocupado", string> = {
    indisponivel: "Este navegador não oferece push, ou o app não está instalado/servido em HTTPS.",
    "sem-servidor": "O servidor de avisos ainda não foi configurado (VITE_PUSH_URL).",
    negado: "Você bloqueou as notificações. Libere nas configurações do navegador para ativar.",
    desativado: "Receba os avisos escolhidos acima mesmo com o app fechado.",
    ativo: "Este aparelho recebe os avisos escolhidos acima, mesmo com o app fechado.",
    ocupado: "Aguarde…",
  };

  return (
    <>
      <PageHeader title="Ajustes" sub="Aparência, instalação, avisos e dados" />
      <div className="settings">
        <Section title="Aparência">
          <Row stack title="Tema" desc="Automático segue a configuração do aparelho.">
            <div className="seg" role="group" aria-label="Tema">
              {([["auto", "Automático"], ["light", "Claro"], ["dark", "Escuro"]] as [ThemePref, string][]).map(([id, label]) => (
                <button key={id} aria-pressed={theme.pref === id} onClick={() => theme.set(id)}>{label}</button>
              ))}
            </div>
          </Row>
        </Section>

        <Section title="Aplicativo" desc="Instalação e atualização dos dados.">
          <Row title="Instalar o SIT" desc={pwa.standalone ? "O SIT já está aberto como aplicativo." : pwa.canInstall ? "Abre em tela cheia, direto da tela inicial." : isIos ? "No iPhone: toque em Compartilhar e depois em Adicionar à Tela de Início." : "Se o botão não aparecer, abra o menu do navegador e escolha Instalar app ou Adicionar à tela inicial."}>
            {pwa.standalone ? <span className="set-state">Instalado</span>
              : pwa.canInstall ? <button className="btn" onClick={pwa.install}>Instalar</button>
              : <span className="set-state">Use o menu</span>}
          </Row>
          {pwa.updateAvailable && (
            <Row title="Nova versão disponível" desc="Seus dados salvos são mantidos.">
              <button className="btn" onClick={pwa.applyUpdate}>Atualizar</button>
            </Row>
          )}
          <Row title="Histórico" desc={`Última sincronização: ${s.lastSync ? dateTime(s.lastSync) : "—"}`}>
            <button className="btn secondary" onClick={s.refresh}>Atualizar</button>
          </Row>
        </Section>

        <Section title="Notificações" desc="Escolha o que avisar. Os avisos chegam por push neste aparelho depois que você ativar abaixo.">
          {GROUPS.map((g) => {
            const active = g.items.filter((p) => prefs[p.id]).length;
            return (
              <details key={g.title} className="set-fold">
                <summary>
                  <span className="t">{g.title}</span>
                  <span className="c">{active ? `${active} de ${g.items.length} ativos` : "nenhum ativo"}</span>
                  <span className="chev" aria-hidden="true" />
                </summary>
                {g.items.map((p) => (
                  <Row key={p.id} id={`l-${p.id}`} title={p.label} desc={p.help}>
                    <button className="switch" role="switch" aria-checked={!!prefs[p.id]} aria-labelledby={`l-${p.id}`} onClick={() => toggle(p.id)} />
                  </Row>
                ))}
              </details>
            );
          })}
          <Row title="Não incomodar" id="l-quiet" desc="Silencia os avisos neste intervalo, exceto estação offline.">
            <button className="switch" role="switch" aria-checked={quiet.on} aria-labelledby="l-quiet" onClick={() => saveQuiet({ ...quiet, on: !quiet.on })} />
          </Row>
          {quiet.on && (
            <Row title="Intervalo">
              <div className="field-inline">
                <input type="time" aria-label="Início" value={quiet.from} onChange={(e) => saveQuiet({ ...quiet, from: e.target.value })} />
                <span>às</span>
                <input type="time" aria-label="Fim" value={quiet.to} onChange={(e) => saveQuiet({ ...quiet, to: e.target.value })} />
              </div>
            </Row>
          )}
          <Row title="Avisos neste aparelho" desc={pushDesc[push]}>
            {push === "ativo" ? <button className="btn secondary" onClick={turnOff}>Desativar</button>
              : push === "desativado" ? <button className="btn" onClick={turnOn}>Ativar</button>
              : <span className="set-state">{push === "ocupado" ? "…" : push === "negado" ? "Bloqueado" : "Indisponível"}</span>}
          </Row>
        </Section>

        {s.isDemo && (
          <Section title="Demonstração" desc="Alterna estados para revisar cada tela. Os dados são fictícios.">
            <Row title="Cenário" id="scn-l">
              <select aria-labelledby="scn-l" value={s.scenario} onChange={(e) => s.setScenario(e.target.value as Scenario)}>
                {SCENARIOS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
              </select>
            </Row>
          </Section>
        )}
      </div>
    </>
  );
}
