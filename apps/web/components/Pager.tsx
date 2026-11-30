'use client';

/** Números de página: 1 … p-2 p-1 [p] p+1 p+2 … último. */
function pageList(page: number, total: number): (number | '…')[] {
  const pages = new Set<number>([1, total]);
  for (let n = page - 2; n <= page + 2; n++) if (n >= 1 && n <= total) pages.add(n);
  const sorted = [...pages].sort((a, b) => a - b);
  const result: (number | '…')[] = [];
  sorted.forEach((n, i) => {
    if (i > 0 && n - sorted[i - 1]! > 1) result.push('…');
    result.push(n);
  });
  return result;
}

/** Paginación numerada, con «Anterior», «Siguiente» e «Ir al último». No se muestra si hay una sola página. */
export function Pager({
  page,
  total,
  busy,
  onGo,
}: {
  page: number;
  total: number;
  busy?: boolean;
  onGo: (page: number) => void;
}) {
  if (total <= 1) return null;
  return (
    <nav className="pager" aria-label="Páginas">
      <button type="button" className="secondary small" disabled={busy || page <= 1} onClick={() => onGo(page - 1)}>
        Anterior
      </button>
      {pageList(page, total).map((item, i) =>
        item === '…' ? (
          <span key={`gap-${i}`} className="pager-gap">
            …
          </span>
        ) : (
          <button
            key={item}
            type="button"
            className={item === page ? 'small pager-current' : 'secondary small'}
            aria-current={item === page ? 'page' : undefined}
            disabled={busy || item === page}
            onClick={() => onGo(item)}
          >
            {item}
          </button>
        ),
      )}
      <button type="button" className="secondary small" disabled={busy || page >= total} onClick={() => onGo(page + 1)}>
        Siguiente
      </button>
      {page < total && (
        <button type="button" className="secondary small" disabled={busy} onClick={() => onGo(total)}>
          Ir al último
        </button>
      )}
    </nav>
  );
}
