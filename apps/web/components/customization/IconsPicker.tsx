'use client';

import { ICON_ALIASES, ICON_PATHS, lucideSvg, type IconName } from '../../lib/icons';

/** Alias en español de cada icono de Lucide (para enseñarlo y buscarlo). */
const SPANISH: Partial<Record<IconName, string>> = Object.fromEntries(Object.entries(ICON_ALIASES).map(([alias, name]) => [name, alias]));

/**
 * Selector de iconos del panel «Variables»: los de Lucide (con su nombre en español) y los propios
 * de icons/. Al pulsar uno se inserta {{ "nombre" | icono }} en el editor.
 */
export function IconsPicker({ query, customIcons, onInsert }: { query: string; customIcons: string[]; onInsert: (text: string) => void }) {
  const q = query.trim().toLowerCase();
  const matches = (...names: (string | undefined)[]) => !q || names.some((name) => name?.toLowerCase().includes(q));
  const lucide = (Object.keys(ICON_PATHS) as IconName[]).filter((name) => matches(name, SPANISH[name]));
  const custom = customIcons.filter((name) => matches(name));
  if (q && lucide.length === 0 && custom.length === 0) return null;
  return (
    <details className="variables-group" open={Boolean(q)}>
      <summary>Iconos</summary>
      <p className="muted small-text">
        {'{{ "nombre" | icono }}'} pinta el icono (toma el color del texto); {'{{ "dados" | icono: 24 }}'} le da tamaño. Sube los tuyos a{' '}
        <code>icons/</code>: si uno se llama como uno de Lucide, lo sustituye en todas las plantillas.
      </p>
      <div className="icons-picker">
        {custom.map((name) => (
          <button key={`propio-${name}`} type="button" className="icons-picker-item" title={`icons/${name}.svg`} onClick={() => onInsert(`{{ "${name}" | icono }}`)}>
            <span className="icons-picker-custom" aria-hidden="true">
              SVG
            </span>
            <span>{name}</span>
          </button>
        ))}
        {lucide.map((name) => {
          const label = SPANISH[name] ?? name;
          return (
            <button key={name} type="button" className="icons-picker-item" title={`${label} (Lucide: ${name})`} onClick={() => onInsert(`{{ "${label}" | icono }}`)}>
              <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: lucideSvg(name, 20) }} />
              <span>{label}</span>
            </button>
          );
        })}
      </div>
    </details>
  );
}
