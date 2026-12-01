'use client';

import { IconsPicker } from './IconsPicker';
import { useEffect, useState } from 'react';
import { api, type CustomizationFile, type CustomizationListing } from '../../lib/api';
import { TEMPLATE_CATALOG } from '../../lib/templateCatalog';
import { RESERVED_NAMES, VARIABLE_NAME } from '../../lib/templates';

const VARIABLES_PATH = 'config/variables.json';

interface Row {
  name: string;
  value: string;
}

/**
 * Panel «Variables» del editor: el catálogo común (igual en todas las comunidades), con un botón
 * para insertar cada variable o fragmento donde está el cursor, y las variables propias de la
 * comunidad (config/variables.json), que se editan en una tabla.
 */
export function VariablesPanel({
  path,
  customIcons = [],
  onInsert,
  onVariablesSaved,
}: {
  /** Archivo abierto: se muestran también las variables propias de su página. */
  path: string;
  /** Nombres de los iconos propios (icons/<nombre>.svg) del tema abierto. */
  customIcons?: string[];
  onInsert: (text: string) => void;
  onVariablesSaved: (file: CustomizationFile) => void;
}) {
  const [query, setQuery] = useState('');
  const [file, setFile] = useState<CustomizationFile | null | undefined>();
  const [rows, setRows] = useState<Row[]>([]);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  async function load() {
    const listing = await api<CustomizationListing>('/customization/files');
    if (!listing.ok) return setError(listing.message);
    const summary = listing.data.files.find((f) => f.path === VARIABLES_PATH);
    if (!summary) {
      setFile(null);
      setRows([]);
      return;
    }
    const result = await api<{ file: CustomizationFile }>(`/customization/files/${summary.id}`);
    if (!result.ok) return setError(result.message);
    setFile(result.data.file);
    try {
      const data = JSON.parse(result.data.file.content || '{}') as Record<string, unknown>;
      setRows(Object.entries(data).map(([name, value]) => ({ name, value: typeof value === 'string' ? value : JSON.stringify(value) })));
    } catch {
      setError(`${VARIABLES_PATH} no es JSON válido: corrígelo en el editor para usar la tabla.`);
      setRows([]);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  function problemsOf(list: Row[]): string[] {
    const problems: string[] = [];
    const seen = new Set<string>();
    for (const row of list) {
      if (!VARIABLE_NAME.test(row.name)) problems.push(`«${row.name || '(sin nombre)'}»: solo minúsculas, números y _`);
      else if ((RESERVED_NAMES as readonly string[]).includes(row.name)) problems.push(`«${row.name}» es una variable de Goblins`);
      else if (seen.has(row.name)) problems.push(`«${row.name}» está repetida`);
      seen.add(row.name);
    }
    return problems;
  }

  async function save() {
    const problems = problemsOf(rows);
    if (problems.length) return setError(problems.join(' · '));
    const data: Record<string, string | number | boolean> = {};
    for (const row of rows) {
      const trimmed = row.value.trim();
      // Números y verdadero/falso se guardan como tales; lo demás, como texto.
      if (trimmed === 'true' || trimmed === 'false') data[row.name] = trimmed === 'true';
      else if (/^-?\d+(\.\d+)?$/.test(trimmed)) data[row.name] = Number(trimmed);
      else data[row.name] = row.value;
    }
    const content = `${JSON.stringify(data, null, 2)}\n`;
    setBusy(true);
    setError(undefined);
    const result = file
      ? await api<{ file: CustomizationFile }>(`/customization/files/${file.id}`, {
          method: 'PUT',
          body: { content, baseVersion: file.version },
        })
      : await api<{ file: CustomizationFile }>('/customization/files', { method: 'POST', body: { path: VARIABLES_PATH, content } });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    setFile(result.data.file);
    setEditing(false);
    onVariablesSaved(result.data.file);
  }

  const q = query.trim().toLowerCase();
  const groups = TEMPLATE_CATALOG.filter((group) => !group.onlyFor || group.onlyFor === path).map((group) => ({
    ...group,
    items: group.items.filter((item) => !q || item.code.toLowerCase().includes(q) || item.description.toLowerCase().includes(q)),
  })).filter((group) => group.items.length > 0);

  return (
    <aside className="variables-panel" aria-label="Variables">
      <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar variable o icono…" aria-label="Buscar variable o icono" />
      {error && <p className="error small-text">{error}</p>}

      <details open className="variables-group">
        <summary>Mis variables</summary>
        {!editing ? (
          <>
            {rows.length === 0 ? (
              <p className="muted small-text">Aún no hay. Crea las tuyas (un texto, un número o HTML) y úsalas como {'{{ nombre }}'}.</p>
            ) : (
              <ul>
                {rows.map((row) => (
                  <li key={row.name}>
                    <button type="button" className="link-button" title="Insertar" onClick={() => onInsert(`{{ ${row.name} }}`)}>
                      <code>{`{{ ${row.name} }}`}</code>
                    </button>
                    <span className="muted small-text"> {row.value.length > 40 ? `${row.value.slice(0, 40)}…` : row.value}</span>
                  </li>
                ))}
              </ul>
            )}
            <button type="button" className="secondary small" onClick={() => setEditing(true)} disabled={file === undefined}>
              {rows.length ? 'Editar mis variables' : 'Crear variables'}
            </button>
          </>
        ) : (
          <div className="variables-editor">
            {rows.map((row, index) => (
              <div key={index} className="variable-row">
                <input
                  value={row.name}
                  placeholder="nombre"
                  aria-label="Nombre de la variable"
                  onChange={(e) => setRows(rows.map((r, i) => (i === index ? { ...r, name: e.target.value.toLowerCase() } : r)))}
                />
                <textarea
                  value={row.value}
                  placeholder="valor (texto, número o HTML)"
                  aria-label="Valor de la variable"
                  rows={2}
                  onChange={(e) => setRows(rows.map((r, i) => (i === index ? { ...r, value: e.target.value } : r)))}
                />
                <button type="button" className="link-button" aria-label="Quitar" onClick={() => setRows(rows.filter((_, i) => i !== index))}>
                  ×
                </button>
              </div>
            ))}
            <div className="row-actions">
              <button type="button" className="secondary small" onClick={() => setRows([...rows, { name: '', value: '' }])}>
                + variable
              </button>
              <button type="button" className="small" disabled={busy} onClick={() => void save()}>
                {busy ? 'Guardando…' : 'Guardar'}
              </button>
              <button
                type="button"
                className="link-button small-text"
                onClick={() => {
                  setEditing(false);
                  setError(undefined);
                  void load();
                }}
              >
                Cancelar
              </button>
            </div>
            <p className="muted small-text">Se guardan en {VARIABLES_PATH}. Como todo, se ven en el foro al publicar.</p>
          </div>
        )}
      </details>

      {groups.map((group) => (
        <details key={group.title} className="variables-group" open={Boolean(q) || Boolean(group.onlyFor)}>
          <summary>{group.title}</summary>
          <ul>
            {group.items.map((item) => (
              <li key={item.code}>
                <button type="button" className="link-button variable-code" title="Insertar en el cursor" onClick={() => onInsert(item.code)}>
                  <code>{item.code.split('\n')[0]}{item.code.includes('\n') ? ' …' : ''}</code>
                </button>
                <span className="muted small-text">{item.description}</span>
              </li>
            ))}
          </ul>
        </details>
      ))}
      <IconsPicker query={query} customIcons={customIcons} onInsert={onInsert} />
    </aside>
  );
}
