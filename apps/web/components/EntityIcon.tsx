'use client';

import { useEffect, useState } from 'react';
import { useTemplateData } from './CommunityCustomization';
import { api, type SiteCustomization } from '../lib/api';
import { ICON_ALIASES, ICON_PATHS, lucideName, lucideSvg, type IconName } from '../lib/icons';

/**
 * Iconos de categorías, foros y grupos: el nombre de un icono de Lucide (o su alias en español,
 * como «dados») o el de un icono propio de la comunidad (icons/<nombre>.svg en Personalización,
 * que tiene prioridad, igual que en el filtro {{ "nombre" | icono }} de las plantillas).
 */

let customIconsPromise: Promise<Record<string, string>> | undefined;

/** Iconos propios publicados (nombre → SVG ya saneado al publicar). Se piden una vez. */
function loadCustomIcons(): Promise<Record<string, string>> {
  customIconsPromise ??= api<{ site: SiteCustomization | null }>('/customization/published').then((result) => {
    const zones = result.ok ? (result.data.site?.zones ?? {}) : {};
    return Object.fromEntries(
      Object.entries(zones)
        .filter(([key]) => key.startsWith('iconos/'))
        .map(([key, svg]) => [key.slice('iconos/'.length), svg]),
    );
  });
  return customIconsPromise;
}

export function useCustomIcons(): Record<string, string> {
  const { templates } = useTemplateData();
  const [loaded, setLoaded] = useState<Record<string, string>>({});
  // En las páginas del foro ya están las plantillas (publicadas o de la vista previa). Fuera de
  // ellas (Administración) el contexto viene vacío y se piden los iconos publicados.
  const own = Object.entries(templates ?? {}).filter(([key]) => key.startsWith('iconos/'));
  const fromContext = own.length > 0 ? Object.fromEntries(own.map(([key, svg]) => [key.slice('iconos/'.length), svg])) : undefined;
  useEffect(() => {
    if (fromContext) return;
    let cancelled = false;
    void loadCustomIcons().then((icons) => !cancelled && setLoaded(icons));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Boolean(fromContext)]);
  return fromContext ?? loaded;
}

/** El icono de una categoría, foro o grupo (nada si no tiene o no existe). Toma el color del texto. */
export function EntityIcon({ name, size, className }: { name: string | undefined | null; size?: number; className?: string }) {
  const custom = useCustomIcons();
  if (!name) return null;
  const extra = className ? ` ${className}` : '';
  const svg = custom[name];
  if (svg) {
    const style = size ? { width: size, height: size } : undefined;
    return <span className={`icono icono-propio icono-${name} entity-icon${extra}`} style={style} aria-hidden="true" dangerouslySetInnerHTML={{ __html: svg }} />;
  }
  const lucide = lucideName(name);
  if (!lucide) return null;
  return <span className={`entity-icon${extra}`} aria-hidden="true" dangerouslySetInnerHTML={{ __html: lucideSvg(lucide, size) }} />;
}

/** Alias en español de cada icono de Lucide. */
const SPANISH: Partial<Record<IconName, string>> = Object.fromEntries(Object.entries(ICON_ALIASES).map(([alias, name]) => [name, alias]));

/**
 * Campo para elegir el icono: muestra el actual y abre un selector con los de Lucide (por su
 * nombre en español), los propios de icons/ y «Sin icono».
 */
export function IconField({ value, onChange, label = 'Icono' }: { value: string; onChange: (name: string) => void; label?: string }) {
  const custom = useCustomIcons();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const matches = (...names: (string | undefined)[]) => !q || names.some((name) => name?.toLowerCase().includes(q));
  const lucide = (Object.keys(ICON_PATHS) as IconName[]).filter((name) => matches(name, SPANISH[name]));
  const customNames = Object.keys(custom)
    .sort()
    .filter((name) => matches(name));
  const choose = (name: string) => {
    onChange(name);
    setOpen(false);
    setQuery('');
  };
  const unknown = value && !custom[value] && !lucideName(value);

  return (
    <div className="icon-field">
      <span className="icon-field-label">{label}</span>
      <div className="icon-field-current">
        <span className="icon-field-preview">{value ? <EntityIcon name={value} size={20} /> : <span className="muted">—</span>}</span>
        <span>{value || 'Sin icono'}</span>
        {unknown && <span className="muted small-text">(no existe: súbelo a icons/ en Personalización)</span>}
        <button type="button" className="secondary small" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Cerrar' : value ? 'Cambiar' : 'Elegir'}
        </button>
        {value && (
          <button type="button" className="secondary small" onClick={() => choose('')}>
            Quitar
          </button>
        )}
      </div>
      {open && (
        <div className="icon-field-picker">
          <input type="search" placeholder="Buscar icono (dados, corona, libro…)" aria-label="Buscar icono" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus />
          <div className="icons-picker">
            {customNames.map((name) => (
              <button key={`propio-${name}`} type="button" className={`icons-picker-item${value === name ? ' selected' : ''}`} title={`icons/${name}.svg`} onClick={() => choose(name)}>
                <EntityIcon name={name} size={20} />
                <span>{name}</span>
              </button>
            ))}
            {lucide.map((name) => {
              const label = SPANISH[name] ?? name;
              return (
                <button
                  key={name}
                  type="button"
                  className={`icons-picker-item${value === label || value === name ? ' selected' : ''}`}
                  title={`${label} (Lucide: ${name})`}
                  onClick={() => choose(label)}
                >
                  <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: lucideSvg(name, 20) }} />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
          {customNames.length === 0 && (
            <p className="muted small-text">Para usar iconos propios, súbelos como SVG a la carpeta icons/ en Personalización y publica.</p>
          )}
        </div>
      )}
    </div>
  );
}
