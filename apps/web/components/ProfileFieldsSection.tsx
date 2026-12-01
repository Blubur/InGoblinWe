'use client';

import { useEffect, useState } from 'react';
import { api, type ProfileField, type ProfileFieldValue } from '../lib/api';
import { FieldEditor } from './FieldEditor';
import { FieldList } from './FieldValue';

/**
 * Campos personalizados en un perfil completo (cuenta) o en una ficha (personaje): se muestran
 * todos los que tienen valor y, si quien mira puede editarlos, el formulario.
 */
export function ProfileFieldsSection({
  target,
  ownerId,
  canEdit,
}: {
  target: 'account' | 'character';
  ownerId: string;
  canEdit: boolean;
}) {
  const [fields, setFields] = useState<ProfileField[]>([]);
  const [values, setValues] = useState<ProfileFieldValue[] | undefined>();
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [defs, vals] = await Promise.all([
        api<{ fields: ProfileField[] }>('/profile-fields'),
        api<{ values: ProfileFieldValue[] }>(target === 'account' ? `/users/${ownerId}/fields` : `/characters/${ownerId}/fields`),
      ]);
      if (cancelled) return;
      if (defs.ok) setFields(defs.data.fields.filter((field) => field.appliesTo === target));
      if (vals.ok) setValues(vals.data.values);
    })();
    return () => {
      cancelled = true;
    };
  }, [target, ownerId]);

  if (fields.length === 0 || !values) return null;

  return (
    <section>
      <h2>{target === 'account' ? 'Datos en esta comunidad' : 'Ficha'}</h2>
      {values.length > 0 ? (
        <div className="card">
          <FieldList fields={fields} values={values} />
        </div>
      ) : (
        !canEdit && <p className="notice">Sin datos.</p>
      )}
      {canEdit &&
        (editing ? (
          <FieldEditor
            fields={fields}
            values={values}
            path={target === 'account' ? '/profile-fields/mine' : `/characters/${ownerId}/fields`}
            onSaved={(saved) => {
              setValues(saved);
              setEditing(false);
            }}
          />
        ) : (
          <p>
            <button type="button" className="secondary small" onClick={() => setEditing(true)}>
              {values.length > 0 ? 'Editar' : 'Rellenar'} {target === 'account' ? 'mis datos' : 'la ficha'}
            </button>
          </p>
        ))}
    </section>
  );
}
