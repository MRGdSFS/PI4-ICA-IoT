import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icons } from "../icons";

// Painel de tela cheia para um gráfico: cobre a tela, trava a rolagem da página, fecha com Esc e devolve o foco.
export function ChartFullscreen({ title, subtitle, tools, legend, navigator, onClose, onKey, children }: {
  title: string;
  subtitle: string;
  tools: ReactNode;
  legend: ReactNode;
  navigator?: ReactNode;
  onClose: () => void;
  onKey: (e: React.KeyboardEvent) => void;
  children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    root.current?.focus();
    return () => {
      document.body.style.overflow = overflow;
      before?.focus?.();
    };
  }, []);

  function keydown(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key === "Tab" && root.current) {
      // mantém o foco dentro do painel
      const items = Array.from(root.current.querySelectorAll<HTMLElement>("button:not(:disabled), [href], [tabindex]:not([tabindex='-1'])"));
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === root.current)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
      return;
    }
    onKey(e);
  }

  return createPortal(
    <div className="cfs" role="dialog" aria-modal="true" aria-label={`${title}, em tela cheia`} tabIndex={-1} ref={root} onKeyDown={keydown}>
      <header className="cfs-head">
        <div className="cfs-title">
          <h2>{title}</h2>
          <p>{subtitle}</p>
        </div>
        <div className="cfs-tools">
          {tools}
          <button className="ibtn" onClick={onClose} aria-label="Fechar tela cheia" title="Fechar (Esc)">
            <Icons.close />
          </button>
        </div>
      </header>
      {legend}
      <div className="cfs-body">{children}</div>
      {navigator}
      <p className="cfs-hint">
        <span className="hint-mouse">Arraste sobre o gráfico para ampliar um trecho · roda do mouse para o zoom · Shift + arrastar para mover · duplo clique restaura</span>
        <span className="hint-touch">Pince para ampliar · arraste para mover · toque para ver o valor</span>
      </p>
    </div>,
    document.body,
  );
}
