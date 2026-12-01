'use client';

import type { ReactNode } from 'react';

/**
 * Editor visual de config/theme.json (temas): colores, tipografías, formas, fondo y móvil, además
 * de la librería CSS y el interruptor del CSS base. Lee y escribe el mismo JSON que el editor de
 * código, así que se puede pasar de uno a otro; las claves que no conoce las conserva.
 */

const COLORS: { key: string; label: string; fallback: string }[] = [
  { key: 'principal', label: 'Principal (enlaces, botones de acción)', fallback: '#4f7f63' },
  { key: 'principal_oscuro', label: 'Principal oscuro (títulos)', fallback: '#2f5440' },
  { key: 'fondo', label: 'Fondo de la página', fallback: '#f9f5eb' },
  { key: 'texto', label: 'Texto', fallback: '#24382c' },
  { key: 'texto_suave', label: 'Texto suave (notas)', fallback: '#5b7566' },
  { key: 'panel', label: 'Paneles (barra lateral)', fallback: '#dff0e0' },
  { key: 'borde', label: 'Bordes', fallback: '#b6d6bb' },
  { key: 'acento', label: 'Acento', fallback: '#a26f99' },
  { key: 'boton', label: 'Botones', fallback: '#7a3768' },
  { key: 'texto_boton', label: 'Texto de los botones', fallback: '#ffffff' },
  { key: 'exito', label: 'Éxito', fallback: '#3fa865' },
  { key: 'error', label: 'Error', fallback: '#ea5455' },
];

const FONTS: { value: string; label: string }[] = [
  { value: '', label: 'La de Goblins' },
  { value: 'dm-sans', label: 'DM Sans' },
  { value: 'lora', label: 'Lora (con remates)' },
  { value: 'sistema', label: 'La del sistema' },
  { value: 'serif', label: 'Georgia (con remates)' },
  { value: 'redondeada', label: 'Redondeada' },
  { value: 'mono', label: 'Monoespaciada' },
];

const LIBRARIES = ['ninguna', 'tailwind', 'bootstrap', 'bulma', 'foundation', 'uikit', 'pure', 'milligram', 'skeleton', 'pico', 'spectre'];

type Json = Record<string, unknown>;

function section(theme: Json, key: string): Json {
  const value = theme[key];
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {};
}

/** Quita las claves vacías (y las secciones que se quedan sin nada) para que el JSON quede limpio. */
function clean(theme: Json): Json {
  const out: Json = {};
  for (const [key, value] of Object.entries(theme)) {
    if (value === undefined || value === '') continue;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const inner = clean(value as Json);
      if (Object.keys(inner).length) out[key] = inner;
    } else out[key] = value;
  }
  return out;
}

export function AppearanceEditor({ value, onChange }: { value: string; onChange: (json: string) => void }) {
  let theme: Json;
  try {
    const parsed: unknown = value.trim() ? JSON.parse(value) : {};
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('no es un objeto');
    theme = parsed as Json;
  } catch {
    return <p className="error">Este archivo no es un JSON válido: arréglalo en «Código» y vuelve aquí.</p>;
  }

  const write = (next: Json) => onChange(`${JSON.stringify(clean(next), null, 2)}\n`);
  const setIn = (group: string, key: string, v: unknown) => write({ ...theme, [group]: { ...section(theme, group), [key]: v } });
  const colores = section(theme, 'colores');
  const tipografia = section(theme, 'tipografia');
  const formas = section(theme, 'formas');
  const movil = section(theme, 'movil');
  const num = (v: string) => (v.trim() === '' ? undefined : Number(v));
  const color = (key: string, fallback: string) => (typeof colores[key] === 'string' ? (colores[key] as string) : fallback);

  return (
    <div className="appearance-editor">
      <Group title="Base">
        <label>
          Librería CSS{' '}
          <select value={typeof theme.library === 'string' ? theme.library : 'ninguna'} onChange={(e) => write({ ...theme, library: e.target.value })}>
            {LIBRARIES.map((library) => (
              <option key={library} value={library}>
                {library}
              </option>
            ))}
          </select>
        </label>
        <label className="inline-check">
          <input type="checkbox" checked={theme.cssBase !== false} onChange={(e) => write({ ...theme, cssBase: e.target.checked })} /> Con el CSS
          base de Goblins (sin él, todo el aspecto es tuyo)
        </label>
        <label className="inline-check">
          <input type="checkbox" checked={theme.fondo_decorado !== false} onChange={(e) => write({ ...theme, fondo_decorado: e.target.checked ? undefined : false })} />{' '}
          Fondo decorado (degradados y puntos)
        </label>
      </Group>

      <Group title="Colores">
        <div className="appearance-colors">
          {COLORS.map(({ key, label, fallback }) => {
            const current = typeof colores[key] === 'string' ? (colores[key] as string) : '';
            return (
              <div key={key} className="appearance-color">
                <input
                  type="color"
                  aria-label={label}
                  value={/^#[0-9a-f]{6}$/i.test(current) ? current : fallback}
                  onChange={(e) => setIn('colores', key, e.target.value)}
                />
                <span>
                  {label}
                  <input
                    className="appearance-color-text"
                    placeholder={fallback}
                    value={current}
                    maxLength={40}
                    onChange={(e) => setIn('colores', key, e.target.value.trim() || undefined)}
                  />
                </span>
                {current && (
                  <button type="button" className="link-button small-text" onClick={() => setIn('colores', key, undefined)}>
                    quitar
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </Group>

      <Group title="Tipografía">
        {(['texto', 'titulos'] as const).map((key) => {
          const current = typeof tipografia[key] === 'string' ? (tipografia[key] as string) : '';
          const listed = FONTS.some((font) => font.value === current);
          return (
            <label key={key}>
              {key === 'texto' ? 'Texto' : 'Títulos'}{' '}
              <select value={listed ? current : 'otra'} onChange={(e) => setIn('tipografia', key, e.target.value === 'otra' ? current || 'Mi fuente' : e.target.value || undefined)}>
                {FONTS.map((font) => (
                  <option key={font.value} value={font.value}>
                    {font.label}
                  </option>
                ))}
                <option value="otra">Otra (la cargas tú en tu CSS)…</option>
              </select>
              {!listed && (
                <input value={current} maxLength={60} aria-label="Nombre de la familia" onChange={(e) => setIn('tipografia', key, e.target.value || undefined)} />
              )}
            </label>
          );
        })}
        <label>
          Tamaño del texto (px){' '}
          <input type="number" min={12} max={24} placeholder="16" value={String(tipografia.tamano ?? '')} onChange={(e) => setIn('tipografia', 'tamano', num(e.target.value))} />
        </label>
      </Group>

      <Group title="Formas">
        <label>
          Redondeo de tarjetas (px){' '}
          <input type="number" min={0} max={60} placeholder="24" value={String(formas.radio ?? '')} onChange={(e) => setIn('formas', 'radio', num(e.target.value))} />
        </label>
        <label>
          Redondeo pequeño (px){' '}
          <input type="number" min={0} max={40} placeholder="14" value={String(formas.radio_pequeno ?? '')} onChange={(e) => setIn('formas', 'radio_pequeno', num(e.target.value))} />
        </label>
        <label className="inline-check">
          <input type="checkbox" checked={formas.sombras !== false} onChange={(e) => setIn('formas', 'sombras', e.target.checked ? undefined : false)} /> Sombras
        </label>
      </Group>

      <Group title="Móvil (pantallas de menos de 900 px)">
        <label>
          Tamaño del texto (px){' '}
          <input type="number" min={12} max={24} placeholder="igual" value={String(movil.tamano ?? '')} onChange={(e) => setIn('movil', 'tamano', num(e.target.value))} />
        </label>
        <label>
          Redondeo de tarjetas (px){' '}
          <input type="number" min={0} max={60} placeholder="igual" value={String(movil.radio ?? '')} onChange={(e) => setIn('movil', 'radio', num(e.target.value))} />
        </label>
      </Group>

      <Group title="Muestra">
        <div
          className="appearance-sample"
          style={{
            background: color('fondo', '#f9f5eb'),
            color: color('texto', '#24382c'),
            borderColor: color('borde', '#b6d6bb'),
            borderRadius: `${typeof formas.radio === 'number' ? formas.radio : 24}px`,
          }}
        >
          <strong style={{ color: color('principal_oscuro', '#2f5440') }}>Título de ejemplo</strong>
          <p style={{ color: color('texto_suave', '#5b7566') }}>Un texto suave, con un <a style={{ color: color('principal', '#4f7f63') }}>enlace</a>.</p>
          <span
            className="appearance-sample-button"
            style={{ background: color('boton', '#7a3768'), color: color('texto_boton', '#ffffff'), borderRadius: `${typeof formas.radio_pequeno === 'number' ? formas.radio_pequeno : 14}px` }}
          >
            Botón
          </span>
        </div>
        <p className="muted small-text">Es solo una muestra: para ver el foro entero, guarda y abre la vista previa.</p>
      </Group>
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="appearance-group">
      <legend>{title}</legend>
      {children}
    </fieldset>
  );
}
