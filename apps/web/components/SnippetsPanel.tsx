'use client';

import { useEffect, useState } from 'react';
import { api, type Snippet } from '../lib/api';

/**
 * Biblioteca personal de códigos dentro del editor: insertar uno guardado (se añade al final del
 * mensaje), guardar lo escrito como código nuevo, actualizar uno con lo escrito y borrar.
 * Es de la cuenta: la misma en todas las comunidades.
 */
export function SnippetsPanel({ value, onInsert }: { value: string; onInsert: (html: string) => void }) {
  const [snippets, setSnippets] = useState<Snippet[] | undefined>();
  const [error, setError] = useState<string | undefined>();

  async function load() {
    const result = await api<{ snippets: Snippet[] }>('/account/snippets');
    if (!result.ok) return setError(result.message);
    setSnippets(result.data.snippets);
  }

  useEffect(() => {
    void load();
  }, []);

  async function saveCurrent() {
    if (!value.trim()) return setError('El mensaje está vacío: escribe o pega el código antes de guardarlo');
    const name = window.prompt('Nombre del código (por ejemplo, «Ficha de personaje»)');
    if (!name?.trim()) return;
    setError(undefined);
    const result = await api('/account/snippets', { method: 'POST', body: { name: name.trim(), body: value } });
    if (!result.ok) return setError(result.message);
    await load();
  }

  async function overwrite(snippet: Snippet) {
    if (!value.trim()) return setError('El mensaje está vacío');
    if (!window.confirm(`¿Sustituir «${snippet.name}» por lo que hay escrito ahora?`)) return;
    const result = await api(`/account/snippets/${snippet.id}`, { method: 'PATCH', body: { body: value } });
    if (!result.ok) return setError(result.message);
    await load();
  }

  async function remove(snippet: Snippet) {
    if (!window.confirm(`¿Borrar «${snippet.name}» de tu biblioteca?`)) return;
    const result = await api(`/account/snippets/${snippet.id}`, { method: 'DELETE' });
    if (!result.ok) return setError(result.message);
    await load();
  }

  return (
    <div className="snippets-panel">
      <div className="snippet-row">
        <strong>Mis códigos</strong>
        <button type="button" className="secondary small" onClick={saveCurrent}>
          Guardar lo escrito
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      {!snippets && !error && <p className="muted">Cargando…</p>}
      {snippets?.length === 0 && <p className="muted">Aún no tienes códigos guardados.</p>}
      {snippets?.map((snippet) => (
        <div key={snippet.id} className="snippet-row">
          <strong>{snippet.name}</strong>
          <button type="button" className="small" onClick={() => onInsert(snippet.body)}>
            Insertar
          </button>
          <button type="button" className="secondary small" onClick={() => void overwrite(snippet)}>
            Actualizar
          </button>
          <button type="button" className="secondary small" onClick={() => void remove(snippet)}>
            Borrar
          </button>
        </div>
      ))}
    </div>
  );
}
