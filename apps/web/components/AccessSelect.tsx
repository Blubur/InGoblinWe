'use client';

import { useState } from 'react';
import { api, type AccessMode, type VisibilityMode } from '../lib/api';

type Level = 'public' | 'private' | 'secret';

const LABELS: Record<Level, string> = {
  public: 'Público (todos los miembros)',
  private: 'Privado, se ve en los listados',
  secret: 'Privado y secreto (oculto)',
};

function levelOf(access: AccessMode, visibility: VisibilityMode): Level {
  if (visibility === 'secret') return 'secret';
  return access === 'private' ? 'private' : 'public';
}

function valuesOf(level: Level): { access: AccessMode; visibility: VisibilityMode } {
  if (level === 'public') return { access: 'public', visibility: 'visible' };
  if (level === 'private') return { access: 'private', visibility: 'visible' };
  // Un secreto tiene que ser privado: el servidor lo exige y aquí nunca se ofrece otra cosa.
  return { access: 'private', visibility: 'secret' };
}

/**
 * Elige quién puede entrar en una categoría, un foro o un tema. Un solo desplegable con las tres
 * combinaciones válidas; guarda al cambiar. A quién se concede el acceso privado se decide en
 * "Permisos".
 */
export function AccessSelect({
  kind,
  id,
  access,
  visibility,
  onSaved,
}: {
  kind: 'categories' | 'forums' | 'topics';
  id: string;
  access: AccessMode;
  visibility: VisibilityMode;
  onSaved: (access: AccessMode, visibility: VisibilityMode) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const current = levelOf(access, visibility);

  async function change(level: Level) {
    setBusy(true);
    setError(undefined);
    const values = valuesOf(level);
    const result = await api(`/${kind}/${id}/access`, { method: 'PATCH', body: values });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    onSaved(values.access, values.visibility);
  }

  return (
    <span className="access-select">
      <label>
        Acceso{' '}
        <select value={current} disabled={busy} onChange={(e) => void change(e.target.value as Level)}>
          {(Object.keys(LABELS) as Level[]).map((level) => (
            <option key={level} value={level}>
              {LABELS[level]}
            </option>
          ))}
        </select>
      </label>
      {error && <span className="error"> {error}</span>}
    </span>
  );
}
