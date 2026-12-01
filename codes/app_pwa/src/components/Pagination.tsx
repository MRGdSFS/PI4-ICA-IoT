interface Props {
  total: number;
  page: number;
  pageSize: number;
  sizes?: number[];
  onPage: (p: number) => void;
  onPageSize: (n: number) => void;
  noun?: string;
}

function pageList(page: number, pages: number): (number | "…")[] {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  const out: (number | "…")[] = [1];
  const lo = Math.max(2, page - 1);
  const hi = Math.min(pages - 1, page + 1);
  if (lo > 2) out.push("…");
  for (let p = lo; p <= hi; p++) out.push(p);
  if (hi < pages - 1) out.push("…");
  out.push(pages);
  return out;
}

export function Pagination({ total, page, pageSize, sizes = [10, 25, 50], onPage, onPageSize, noun = "itens" }: Props) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const cur = Math.min(page, pages);
  const first = total ? (cur - 1) * pageSize + 1 : 0;
  const last = Math.min(total, cur * pageSize);
  if (total <= Math.min(...sizes)) return <p className="pg-info" role="status">{total} {noun}</p>;

  return (
    <nav className="pg" aria-label="Paginação">
      <p className="pg-info" role="status">{first}–{last} de {total} {noun}</p>
      <div className="pg-nav">
        <button className="pg-btn" onClick={() => onPage(cur - 1)} disabled={cur <= 1} aria-label="Página anterior">‹</button>
        {pageList(cur, pages).map((p, i) =>
          p === "…" ? (
            <span key={`e${i}`} className="pg-gap" aria-hidden="true">…</span>
          ) : (
            <button key={p} className="pg-btn" aria-current={p === cur ? "page" : undefined} aria-label={`Página ${p}`} onClick={() => onPage(p)}>{p}</button>
          ),
        )}
        <button className="pg-btn" onClick={() => onPage(cur + 1)} disabled={cur >= pages} aria-label="Próxima página">›</button>
      </div>
      <label className="pg-size">
        Por página
        <select value={pageSize} onChange={(e) => onPageSize(Number(e.target.value))}>
          {sizes.map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </label>
    </nav>
  );
}
