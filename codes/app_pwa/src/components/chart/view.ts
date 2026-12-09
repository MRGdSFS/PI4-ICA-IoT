// Janela de tempo visível de um gráfico: a matemática do zoom, sem desenho.

/** o menor trecho que se consegue ampliar: 30 min, ou o período inteiro se ele for menor */
export const MIN_SPAN = 30 * 60e3;

export type View = [number, number];

/** mantém a janela dentro do período e com um tamanho permitido */
export function clampView(a: number, b: number, from: number, to: number): View {
  const full = to - from;
  const span = Math.min(full, Math.max(Math.min(MIN_SPAN, full), b - a));
  let start = a;
  if (start < from) start = from;
  if (start + span > to) start = to - span;
  return [start, start + span];
}

/** muda o tamanho da janela por `factor` (< 1 aproxima), mantendo parado o ponto em `frac` (0 a 1) da janela */
export function zoomAround(a: number, b: number, factor: number, frac: number, from: number, to: number): View {
  const span = b - a;
  const next = span * factor;
  const fixed = a + span * frac;
  return clampView(fixed - next * frac, fixed + next * (1 - frac), from, to);
}

export const isWhole = (a: number, b: number, from: number, to: number) => b - a >= to - from - 1;

/** "6 h 20 min", "45 min", "2 dias 3 h" */
export function fmtSpan(ms: number): string {
  const min = Math.max(1, Math.round(ms / 60e3));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return min % 60 ? `${h} h ${min % 60} min` : `${h} h`;
  const d = Math.floor(h / 24);
  const rest = h % 24;
  return `${d} ${d === 1 ? "dia" : "dias"}${rest ? ` ${rest} h` : ""}`;
}
