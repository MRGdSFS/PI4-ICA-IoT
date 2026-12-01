import { useEffect, useState } from "react";
import { isIos, usePwa } from "../pwa/register";

const KEY = "sit.install.dismissed";
const QUIET_DAYS = 7;

function dismissedRecently() {
  try {
    const t = Number(localStorage.getItem(KEY) ?? 0);
    return t > 0 && Date.now() - t < QUIET_DAYS * 86400e3;
  } catch {
    return false;
  }
}

// Atalho para instalar o app: aparece uma vez por semana, só quando dá para instalar e o app ainda não está instalado.
// No Android/Chrome abre o pedido do sistema; no iPhone não existe esse pedido, então mostra o passo a passo.
export function InstallPrompt() {
  const pwa = usePwa();
  const [wait, setWait] = useState(true);
  const [hidden, setHidden] = useState(dismissedRecently);
  const [steps, setSteps] = useState(false);

  useEffect(() => {
    const id = setTimeout(() => setWait(false), 4000); // deixa o app carregar antes de oferecer
    return () => clearTimeout(id);
  }, []);

  const available = pwa.canInstall || isIos;
  if (pwa.standalone || hidden || wait || !available) return null;

  const close = () => {
    setHidden(true);
    try {
      localStorage.setItem(KEY, String(Date.now()));
    } catch { /* sem armazenamento: some só nesta visita */ }
  };

  return (
    <aside className="install" role="dialog" aria-label="Instalar o SIT">
      <img src="./icon-192.png" alt="" width="44" height="44" />
      <div className="install-text">
        <strong>Instalar o SIT</strong>
        {steps ? (
          <ol>
            <li>Toque em <b>Compartilhar</b>, o quadrado com a seta.</li>
            <li>Escolha <b>Adicionar à Tela de Início</b>.</li>
          </ol>
        ) : (
          <p>Acesso rápido pela tela inicial, em tela cheia.</p>
        )}
      </div>
      <div className="install-actions">
        {pwa.canInstall ? (
          <button className="btn" onClick={() => { void pwa.install(); close(); }}>Instalar</button>
        ) : steps ? (
          <button className="btn" onClick={close}>Entendi</button>
        ) : (
          <button className="btn" onClick={() => setSteps(true)}>Como instalar</button>
        )}
        <button className="install-later" onClick={close}>Agora não</button>
      </div>
    </aside>
  );
}
