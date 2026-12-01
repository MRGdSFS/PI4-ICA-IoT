import { num } from "../services/readings/format";

const MIN = -0.2;
const MAX = 1.1;

// Barra horizontal do índice u: zona de irrigação (abaixo de 0), marcador atual e previsão em 1 h.
export function UGauge({ u, predicted }: { u: number | null; predicted: number | null }) {
  const pos = (v: number) => ((Math.min(MAX, Math.max(MIN, v)) - MIN) / (MAX - MIN)) * 100;
  const zero = pos(0);
  const full = pos(1);
  return (
    <div className="gauge">
      <div className="big">
        <b className="num">{num(u, 2)}</b>
        <span>índice u agora</span>
      </div>
      <svg viewBox="0 0 400 64" role="img" aria-label={`Índice u ${num(u, 2)}; previsão em 1 hora ${num(predicted, 2)}; limiar de irrigação em 0.`}>
        <defs>
          <linearGradient id="gfill" x1="0" x2="1">
            <stop offset="0" className="g-s0" />
            <stop offset="1" className="g-s1" />
          </linearGradient>
        </defs>
        <rect x="0" y="26" width="400" height="12" rx="6" className="g-track" />
        <rect x="0" y="26" width={(zero / 100) * 400} height="12" rx="6" className="g-zone" />
        {u !== null && u > 0 && <rect x={(zero / 100) * 400} y="26" width={((pos(u) - zero) / 100) * 400} height="12" fill="url(#gfill)" rx="0" />}
        <line x1={(zero / 100) * 400} x2={(zero / 100) * 400} y1="16" y2="48" className="g-zero" strokeWidth="2" />
        <line x1={(full / 100) * 400} x2={(full / 100) * 400} y1="16" y2="48" className="g-full" strokeWidth="2" />
        {predicted !== null && (
          <g transform={`translate(${(pos(predicted) / 100) * 400},32)`}>
            <circle r="9" className="g-pred" strokeWidth="2" strokeDasharray="3 2" />
          </g>
        )}
        {u !== null && (
          <g transform={`translate(${(pos(u) / 100) * 400},32)`}>
            <circle r="9" className="g-now" strokeWidth="3" />
          </g>
        )}
      </svg>
      <div className="legend-row">
        <span className="zlabel">0 · hora de regar</span>
        <span className="plabel"><i aria-hidden="true" />em 1 h: <b className="num">{num(predicted, 2)}</b></span>
        <span>1 · recém-regado</span>
      </div>
    </div>
  );
}
