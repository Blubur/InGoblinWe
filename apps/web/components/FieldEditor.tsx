'use client';

import { useState, type FormEvent } from 'react';
import { api, type ProfileField, type ProfileFieldValue } from '../lib/api';

/**
 * Formulario de los campos personalizados de una cuenta (path /profile-fields/mine) o de un
 * personaje (/characters/:id/fields). Dejar un campo vacío lo borra.
 */
export function FieldEditor({
  fields,
  values,
  path,
  onSaved,
}: {
  fields: ProfileField[];
  values: ProfileFieldValue[];
  path: string;
  onSaved: (values: ProfileFieldValue[]) => void;
}) {
  const initial = Object.fromEntries(fields.map((field) => [field.id, values.find((v) => v.fieldId === field.id)?.value ?? '']));
  const [draft, setDraft] = useState<Record<string, string>>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [ok, setOk] = useState(false);

  if (fields.length === 0) return null;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    setOk(false);
    const result = await api<{ values: ProfileFieldValue[] }>(path, { method: 'PUT', body: { values: draft } });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    setOk(true);
    onSaved(result.data.values);
  }

  const set = (id: string, value: string) => setDraft((current) => ({ ...current, [id]: value }));

  return (
    <form className="card form" onSubmit={save}>
      {fields.map((field) => (
        <label key={field.id}>
          {field.name}
          {field.kind === 'long_text' ? (
            <>
              <textarea rows={5} maxLength={5000} value={draft[field.id] ?? ''} onChange={(e) => set(field.id, e.target.value)} />
              <small className="muted">Admite BBCode: [b], [i], [u], [s], [color=…], [size=…], [url=…], [img], [list][*], [quote], [center].</small>
            </>
          ) : field.kind === 'select' ? (
            <select value={draft[field.id] ?? ''} onChange={(e) => set(field.id, e.target.value)}>
              <option value="">—</option>
              {field.options.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          ) : (
            <input
              type={field.kind === 'number' ? 'text' : field.kind === 'short_text' ? 'text' : 'url'}
              inputMode={field.kind === 'number' ? 'decimal' : undefined}
              maxLength={field.kind === 'short_text' ? 200 : 500}
              placeholder={field.kind === 'url' || field.kind === 'icon_link' ? 'https://…' : undefined}
              value={draft[field.id] ?? ''}
              onChange={(e) => set(field.id, e.target.value)}
            />
          )}
        </label>
      ))}
      {error && <p className="error">{error}</p>}
      {ok && <p className="success">Guardado.</p>}
      <button type="submit" disabled={busy}>
        {busy ? 'Guardando…' : 'Guardar campos'}
      </button>
    </form>
  );
}
