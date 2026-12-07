'use client';

import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { api, type LibraryVersionDiff } from '../../lib/api';

const VersionDiff = dynamic(() => import('../customization/VersionDiff'), {
  ssr: false,
  loading: () => <p className="notice">Cargando la comparación…</p>,
});

const STATUS_LABELS: Record<LibraryVersionDiff['files'][number]['status'], string> = {
  nuevo: 'Nuevo',
  borrado: 'Se quita',
  cambiado: 'Cambia',
};

/**
 * Comparación entre dos versiones de un recurso de la biblioteca: la lista de archivos que cambian
 * (nuevos, que se quitan o cambiados, con las líneas de más y de menos) y, del elegido, las dos
 * versiones lado a lado. `url` es la ruta de la API que devuelve `{ diff }`.
 */
export function VersionCompare({ url, onClose }: { url: string; onClose?: () => void }) {
  const [diff, setDiff] = useState<LibraryVersionDiff | null>(null);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(0);

  useEffect(() => {
    setDiff(null);
    setError('');
    setSelected(0);
    void api<{ diff: LibraryVersionDiff }>(url).then((result) => {
      if (result.ok) setDiff(result.data.diff);
      else setError(result.message);
    });
  }, [url]);

  if (error) return <p className="error">{error}</p>;
  if (!diff) return <p className="notice">Comparando versiones…</p>;
  const file = diff.files[selected];

  return (
    <div className="library-compare">
      <div className="library-compare-head">
        <p>
          {diff.from ? (
            <>
              De la v{diff.from.label} a la v{diff.to.label}
            </>
          ) : (
            <>v{diff.to.label}: es la primera versión, todo es nuevo</>
          )}
          <span className="muted small-text">
            {' '}
            · {diff.files.length} {diff.files.length === 1 ? 'archivo cambia' : 'archivos cambian'}, {diff.unchanged} sin cambios
          </span>
        </p>
        {onClose && (
          <button type="button" className="secondary small" onClick={onClose}>
            Cerrar
          </button>
        )}
      </div>
      {diff.files.length === 0 ? (
        <p className="muted">Los archivos son idénticos.</p>
      ) : (
        <div className="library-code">
          <ul>
            {diff.files.map((change, index) => (
              <li key={change.path}>
                <button
                  type="button"
                  className={index === selected ? 'small' : 'secondary small'}
                  aria-pressed={index === selected}
                  onClick={() => setSelected(index)}
                >
                  <span className={`library-change-status ${change.status}`}>{STATUS_LABELS[change.status]}</span> {change.path}
                  <span className="library-change-lines">
                    {change.added > 0 && <span className="plus">+{change.added}</span>}
                    {change.removed > 0 && <span className="minus">−{change.removed}</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {file && (
            <div className="library-compare-view">
              <p className="muted small-text">
                {diff.from ? `Izquierda: v${diff.from.label}` : 'Izquierda: nada'} · Derecha: v{diff.to.label}
              </p>
              <VersionDiff path={file.path} before={file.before ?? ''} after={file.after ?? ''} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
