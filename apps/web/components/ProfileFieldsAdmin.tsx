'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { api, type ProfileField } from '../lib/api';
import { Icon, type IconName } from './Icon';

const KINDS: { value: ProfileField['kind']; label: string }[] = [
  { value: 'short_text', label: 'Texto corto' },
  { value: 'long_text', label: 'Texto largo (BBCode)' },
  { value: 'select', label: 'Lista de opciones' },
  { value: 'number', label: 'Número' },
  { value: 'url', label: 'Enlace' },
  { value: 'icon_link', label: 'Enlace con icono' },
];

const TARGETS: { value: ProfileField['appliesTo']; label: string; help: string }[] = [
  { value: 'account', label: 'De la cuenta', help: 'Cada miembro lo rellena en su perfil.' },
  { value: 'character', label: 'De los personajes', help: 'Se rellena en cada personaje (fichas de rol).' },
];

const kindLabel = (kind: ProfileField['kind']) => KINDS.find((k) => k.value === kind)?.label ?? kind;
const parseOptions = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

/** Campos de perfil personalizados de la comunidad (panel del administrador). */
export function ProfileFieldsAdmin() {
  const [fields, setFields] = useState<ProfileField[] | undefined>();
  const [icons, setIcons] = useState<string[]>([]);
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    name: '',
    kind: 'short_text' as ProfileField['kind'],
    appliesTo: 'character' as ProfileField['appliesTo'],
    options: '',
    icon: 'link',
    showInMiniprofile: true,
  });

  async function load() {
    const result = await api<{ fields: ProfileField[]; icons: string[] }>('/profile-fields');
    if (!result.ok) return setError(result.message);
    setFields(result.data.fields);
    setIcons(result.data.icons);
  }

  useEffect(() => {
    void load();
  }, []);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    const position = fields?.filter((field) => field.appliesTo === form.appliesTo).length ?? 0;
    const result = await api('/profile-fields', {
      method: 'POST',
      body: {
        name: form.name,
        kind: form.kind,
        appliesTo: form.appliesTo,
        options: form.kind === 'select' ? parseOptions(form.options) : undefined,
        icon: form.kind === 'icon_link' ? form.icon : undefined,
        showInMiniprofile: form.showInMiniprofile,
        position,
      },
    });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    setForm({ ...form, name: '', options: '' });
    await load();
  }

  async function update(field: ProfileField, changes: Partial<ProfileField>) {
    setError(undefined);
    const result = await api(`/profile-fields/${field.id}`, { method: 'PATCH', body: changes });
    if (!result.ok) return setError(result.message);
    await load();
  }

  async function remove(field: ProfileField) {
    if (!window.confirm(`¿Borrar el campo «${field.name}»? Se borrará lo que hayan escrito en él.`)) return;
    const result = await api(`/profile-fields/${field.id}`, { method: 'DELETE' });
    if (!result.ok) return setError(result.message);
    await load();
  }

  async function moveUp(list: ProfileField[], index: number) {
    if (index === 0) return;
    const order = [...list];
    [order[index - 1], order[index]] = [order[index]!, order[index - 1]!];
    for (const [position, field] of order.entries()) {
      if (field.position !== position) await api(`/profile-fields/${field.id}`, { method: 'PATCH', body: { position } });
    }
    await load();
  }

  return (
    <>
      <h2 className="page-title">Campos de perfil</h2>
      <p className="muted">
        Campos que se rellenan en el perfil de cada cuenta o en la ficha de cada personaje (por ejemplo Raza, Edad, Gremio o
        un enlace a la ficha). Los marcados para el miniperfil se ven junto a cada mensaje.
      </p>
      {error && <p className="error">{error}</p>}
      {!fields && !error && <p className="notice">Cargando…</p>}
      {fields &&
        TARGETS.map((target) => {
          const list = fields.filter((field) => field.appliesTo === target.value);
          return (
            <section key={target.value}>
              <h2>{target.label}</h2>
              <div className="card">
                {list.length === 0 && <p className="notice">Ningún campo todavía.</p>}
                <ul className="notice-list">
                  {list.map((field, index) => (
                    <li key={field.id} className="notice-item" style={{ flexWrap: 'wrap' }}>
                      {field.kind === 'icon_link' && <Icon name={(field.icon || 'link') as IconName} />}
                      <strong>{field.name}</strong>
                      <span className="muted" style={{ marginLeft: 0 }}>
                        {kindLabel(field.kind)}
                        {field.kind === 'select' && `: ${field.options.join(', ')}`}
                      </span>
                      <span className="row-actions" style={{ marginLeft: 'auto' }}>
                        <label className="split-pick" style={{ margin: 0 }}>
                          <input
                            type="checkbox"
                            checked={field.showInMiniprofile}
                            onChange={(e) => void update(field, { showInMiniprofile: e.target.checked })}
                          />{' '}
                          En el miniperfil
                        </label>
                        <button
                          type="button"
                          className="secondary small"
                          onClick={() => {
                            const name = window.prompt('Nombre del campo', field.name);
                            if (name && name.trim() && name !== field.name) void update(field, { name: name.trim() });
                          }}
                        >
                          Renombrar
                        </button>
                        {field.kind === 'select' && (
                          <button
                            type="button"
                            className="secondary small"
                            onClick={() => {
                              const text = window.prompt('Opciones separadas por comas', field.options.join(', '));
                              if (text !== null) {
                                const options = text.split(',').map((o) => o.trim()).filter(Boolean);
                                if (options.length > 0) void update(field, { options });
                              }
                            }}
                          >
                            Opciones
                          </button>
                        )}
                        {field.kind === 'icon_link' && (
                          <select value={field.icon} onChange={(e) => void update(field, { icon: e.target.value })} aria-label="Icono">
                            {icons.map((icon) => (
                              <option key={icon} value={icon}>
                                {icon}
                              </option>
                            ))}
                          </select>
                        )}
                        <button type="button" className="secondary small" disabled={index === 0} onClick={() => void moveUp(list, index)}>
                          Subir
                        </button>
                        <button type="button" className="secondary small" onClick={() => void remove(field)}>
                          Borrar
                        </button>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </section>
          );
        })}

      <h2>Nuevo campo</h2>
      <form className="card form" onSubmit={create}>
        <label>
          Nombre
          <input required maxLength={60} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Raza" />
        </label>
        <label>
          De quién es
          <select value={form.appliesTo} onChange={(e) => setForm({ ...form, appliesTo: e.target.value as ProfileField['appliesTo'] })}>
            {TARGETS.map((target) => (
              <option key={target.value} value={target.value}>
                {target.label}: {target.help}
              </option>
            ))}
          </select>
        </label>
        <label>
          Tipo
          <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as ProfileField['kind'] })}>
            {KINDS.map((kind) => (
              <option key={kind.value} value={kind.value}>
                {kind.label}
              </option>
            ))}
          </select>
        </label>
        {form.kind === 'select' && (
          <label>
            Opciones (una por línea)
            <textarea rows={4} value={form.options} onChange={(e) => setForm({ ...form, options: e.target.value })} />
          </label>
        )}
        {form.kind === 'icon_link' && (
          <label>
            Icono
            <span className="row-actions">
              <select value={form.icon} onChange={(e) => setForm({ ...form, icon: e.target.value })}>
                {icons.map((icon) => (
                  <option key={icon} value={icon}>
                    {icon}
                  </option>
                ))}
              </select>
              <Icon name={form.icon as IconName} size={20} />
            </span>
          </label>
        )}
        <label className="split-pick">
          <input
            type="checkbox"
            checked={form.showInMiniprofile}
            onChange={(e) => setForm({ ...form, showInMiniprofile: e.target.checked })}
          />{' '}
          Mostrar en el miniperfil de los mensajes
        </label>
        <button type="submit" disabled={busy}>
          {busy ? 'Creando…' : 'Crear campo'}
        </button>
      </form>
    </>
  );
}
