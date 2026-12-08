'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { api, type ProfileField, type ProfileSection } from '../lib/api';
import { Icon, type IconName } from './Icon';
import { Workspace, WsCard, WsEmpty, WsItem, WsList, WsListGroup, WsLoading, WsPane, WsSplit, useWs, type WsTab } from './admin/Workspace';

/** Pestañas de Administración › Perfil (las pone la página: Secciones y Campos). */
export interface ProfileAdminNav {
  tabs: readonly WsTab<'secciones' | 'campos'>[];
  tab: 'secciones' | 'campos';
  onTab: (key: 'secciones' | 'campos') => void;
}

/** La sección donde se ve un campo de la cuenta: la suya o, sin sección, la primera de campos. */
export function effectiveSection(field: ProfileField, sections: ProfileSection[]): ProfileSection | undefined {
  const groups = sections.filter((section) => section.kind === 'fields');
  return groups.find((section) => section.id === field.sectionId) ?? groups[0];
}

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
const targetLabel = (target: ProfileField['appliesTo']) => TARGETS.find((t) => t.value === target)?.label ?? target;
const parseOptions = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

/** Campos de perfil personalizados: la lista (cuenta y personajes) a la izquierda y el elegido a la derecha. */
export function ProfileFieldsAdmin({ nav }: { nav?: ProfileAdminNav }) {
  const [fields, setFields] = useState<ProfileField[] | undefined>();
  const [sections, setSections] = useState<ProfileSection[]>([]);
  const [icons, setIcons] = useState<string[]>([]);
  const [error, setError] = useState<string | undefined>();
  const [selected, setSelected] = useState<string | undefined>();

  async function load() {
    const result = await api<{ fields: ProfileField[]; icons: string[] }>('/profile-fields');
    if (!result.ok) return setError(result.message);
    setFields(result.data.fields);
    setIcons(result.data.icons);
    const layout = await api<{ sections: ProfileSection[] }>('/profile-sections');
    if (layout.ok) setSections(layout.data.sections);
  }

  useEffect(() => {
    void load();
  }, []);

  const ordered = TARGETS.flatMap((target) => (fields ?? []).filter((field) => field.appliesTo === target.value));
  const current = selected === 'new' ? undefined : (ordered.find((f) => f.id === selected) ?? (selected === undefined ? ordered[0] : undefined));

  const help = (
    <>
      <p>
        Campos que se rellenan en el perfil de cada cuenta o en la ficha de cada personaje (por ejemplo Raza, Edad, Gremio o un enlace a
        la ficha).
      </p>
      <p>Los marcados para el miniperfil se ven junto a cada mensaje.</p>
      <p>
        Los de la cuenta se muestran en una sección de campos del perfil (pestaña Secciones), y solo los ve quien puede ver esa sección:
        también en el miniperfil y en Miembros.
      </p>
      <p>El tipo y de quién es se eligen al crearlo y no se pueden cambiar después; borrar un campo borra lo que hayan escrito en él.</p>
    </>
  );

  return (
    <Workspace
      title="Perfil"
      tabs={nav?.tabs}
      tab={nav?.tab}
      onTab={nav?.onTab}
      help={help}
      actions={
        <button type="button" className="small" onClick={() => setSelected('new')}>
          Nuevo campo
        </button>
      }
    >
      {!fields ? (
        <WsLoading error={error} />
      ) : (
        <WsSplit
          list={
            <WsList
              title="Campos"
              count={fields.length}
              actions={
                <button type="button" className="ws-plain ws-icon-button" title="Nuevo campo" aria-label="Nuevo campo" onClick={() => setSelected('new')}>
                  <Icon name="plus" size={16} />
                </button>
              }
            >
              {TARGETS.map((target) => (
                <WsListGroup key={target.value} title={target.label} empty="Ningún campo todavía.">
                  {fields
                    .filter((field) => field.appliesTo === target.value)
                    .map((field) => (
                      <WsItem
                        key={field.id}
                        active={current?.id === field.id}
                        onSelect={() => setSelected(field.id)}
                        lead={field.kind === 'icon_link' ? <Icon name={(field.icon || 'link') as IconName} size={15} /> : undefined}
                        label={field.name}
                        meta={`${kindLabel(field.kind)}${field.showInMiniprofile ? ' · miniperfil' : ''}${
                          field.appliesTo === 'account' && effectiveSection(field, sections) ? ` · ${effectiveSection(field, sections)!.title}` : ''
                        }`}
                      />
                    ))}
                </WsListGroup>
              ))}
            </WsList>
          }
        >
          {selected === 'new' ? (
            <NewFieldPane
              fields={fields}
              icons={icons}
              sections={sections}
              onCreated={async (id) => {
                await load();
                setSelected(id);
              }}
              onCancel={() => setSelected(undefined)}
            />
          ) : current ? (
            <FieldPane
              key={current.id}
              field={current}
              siblings={fields.filter((f) => f.appliesTo === current.appliesTo)}
              icons={icons}
              sections={sections}
              onChanged={load}
              onDeleted={async () => {
                await load();
                setSelected(undefined);
              }}
            />
          ) : (
            <WsPane>
              <WsEmpty title="Todavía no hay campos">
                <p>Crea el primero con «Nuevo campo».</p>
              </WsEmpty>
            </WsPane>
          )}
        </WsSplit>
      )}
    </Workspace>
  );
}

function IconPicker({ icons, value, onChange }: { icons: string[]; value: string; onChange: (icon: string) => void }) {
  return (
    <label>
      Icono
      <span className="ws-with-icon">
        <select value={value} onChange={(e) => onChange(e.target.value)}>
          {icons.map((icon) => (
            <option key={icon} value={icon}>
              {icon}
            </option>
          ))}
        </select>
        <Icon name={value as IconName} size={20} />
      </span>
    </label>
  );
}

/** Elegir la sección de campos del perfil donde va un campo de la cuenta. */
function SectionPicker({ sections, value, onChange }: { sections: ProfileSection[]; value: string; onChange: (id: string) => void }) {
  const groups = sections.filter((section) => section.kind === 'fields');
  if (groups.length === 0) {
    return <p className="muted">El perfil no tiene ninguna sección de campos: créala en la pestaña Secciones para que se vean.</p>;
  }
  return (
    <label>
      Sección del perfil
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">La primera de campos ({groups[0]!.title})</option>
        {groups.map((section) => (
          <option key={section.id} value={section.id}>
            {section.title}
          </option>
        ))}
      </select>
    </label>
  );
}

function NewFieldPane({
  fields,
  icons,
  sections,
  onCreated,
  onCancel,
}: {
  fields: ProfileField[];
  icons: string[];
  sections: ProfileSection[];
  onCreated: (id?: string) => Promise<void>;
  onCancel: () => void;
}) {
  const { notify, fail } = useWs();
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    name: '',
    kind: 'short_text' as ProfileField['kind'],
    appliesTo: 'character' as ProfileField['appliesTo'],
    options: '',
    icon: 'link',
    showInMiniprofile: true,
    sectionId: '',
  });

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    const position = fields.filter((field) => field.appliesTo === form.appliesTo).length;
    const result = await api<{ field?: ProfileField }>('/profile-fields', {
      method: 'POST',
      body: {
        name: form.name,
        kind: form.kind,
        appliesTo: form.appliesTo,
        options: form.kind === 'select' ? parseOptions(form.options) : undefined,
        icon: form.kind === 'icon_link' ? form.icon : undefined,
        showInMiniprofile: form.showInMiniprofile,
        position,
        sectionId: form.appliesTo === 'account' && form.sectionId ? form.sectionId : undefined,
      },
    });
    setBusy(false);
    if (!result.ok) return fail(result.message);
    notify(`Campo «${form.name}» creado`);
    await onCreated(result.data?.field?.id);
  }

  return (
    <WsPane title="Nuevo campo">
      <WsCard>
        <form className="form" onSubmit={create}>
          <div className="ws-fields">
            <label>
              Nombre
              <input required autoFocus maxLength={60} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Raza" />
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
            {form.kind === 'icon_link' && <IconPicker icons={icons} value={form.icon} onChange={(icon) => setForm({ ...form, icon })} />}
            {form.appliesTo === 'account' && (
              <SectionPicker sections={sections} value={form.sectionId} onChange={(sectionId) => setForm({ ...form, sectionId })} />
            )}
          </div>
          {form.kind === 'select' && (
            <label>
              Opciones (una por línea)
              <textarea rows={4} value={form.options} onChange={(e) => setForm({ ...form, options: e.target.value })} />
            </label>
          )}
          <label className="inline-check">
            <input type="checkbox" checked={form.showInMiniprofile} onChange={(e) => setForm({ ...form, showInMiniprofile: e.target.checked })} /> Mostrar en el
            miniperfil de los mensajes
          </label>
          <div className="ws-actions">
            <button type="submit" disabled={busy}>
              {busy ? 'Creando…' : 'Crear campo'}
            </button>
            <button type="button" className="secondary" onClick={onCancel}>
              Cancelar
            </button>
          </div>
        </form>
      </WsCard>
    </WsPane>
  );
}

function FieldPane({
  field,
  siblings,
  icons,
  sections,
  onChanged,
  onDeleted,
}: {
  field: ProfileField;
  siblings: ProfileField[];
  icons: string[];
  sections: ProfileSection[];
  onChanged: () => Promise<void>;
  onDeleted: () => Promise<void>;
}) {
  const { notify, fail } = useWs();
  const [name, setName] = useState(field.name);
  const [options, setOptions] = useState(field.options.join('\n'));
  const [icon, setIcon] = useState(field.icon || 'link');
  const [mini, setMini] = useState(field.showInMiniprofile);
  const [sectionId, setSectionId] = useState(field.sectionId ?? '');
  const [busy, setBusy] = useState(false);
  const index = siblings.findIndex((f) => f.id === field.id);

  const changes: Partial<ProfileField> = {};
  if (name.trim() !== field.name) changes.name = name.trim();
  if (field.kind === 'select' && parseOptions(options).join('\n') !== field.options.join('\n')) changes.options = parseOptions(options);
  if (field.kind === 'icon_link' && icon !== (field.icon || 'link')) changes.icon = icon;
  if (mini !== field.showInMiniprofile) changes.showInMiniprofile = mini;
  if (field.appliesTo === 'account' && sectionId !== (field.sectionId ?? '')) changes.sectionId = sectionId || null;
  const dirty = Object.keys(changes).length > 0;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dirty) return;
    setBusy(true);
    const result = await api(`/profile-fields/${field.id}`, { method: 'PATCH', body: changes });
    setBusy(false);
    if (!result.ok) return fail(result.message);
    notify('Cambios guardados');
    await onChanged();
  }

  async function move(delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= siblings.length) return;
    const order = [...siblings];
    [order[index], order[target]] = [order[target]!, order[index]!];
    setBusy(true);
    for (const [position, item] of order.entries()) {
      if (item.position === position) continue;
      const result = await api(`/profile-fields/${item.id}`, { method: 'PATCH', body: { position } });
      if (!result.ok) {
        setBusy(false);
        return fail(result.message);
      }
    }
    setBusy(false);
    await onChanged();
  }

  async function remove() {
    if (!window.confirm(`¿Borrar el campo «${field.name}»? Se borrará lo que hayan escrito en él.`)) return;
    const result = await api(`/profile-fields/${field.id}`, { method: 'DELETE' });
    if (!result.ok) return fail(result.message);
    notify(`Campo «${field.name}» borrado`);
    await onDeleted();
  }

  return (
    <WsPane
      title={field.name}
      meta={`${targetLabel(field.appliesTo)} · ${kindLabel(field.kind)}`}
      actions={
        <>
          <button type="button" className="secondary small" disabled={busy || index <= 0} onClick={() => void move(-1)}>
            Subir
          </button>
          <button type="button" className="secondary small" disabled={busy || index >= siblings.length - 1} onClick={() => void move(1)}>
            Bajar
          </button>
        </>
      }
    >
      <WsCard title="Datos">
        <form className="form" onSubmit={save}>
          <div className="ws-fields">
            <label>
              Nombre
              <input required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            {field.kind === 'icon_link' && <IconPicker icons={icons} value={icon} onChange={setIcon} />}
            {field.appliesTo === 'account' && <SectionPicker sections={sections} value={sectionId} onChange={setSectionId} />}
          </div>
          {field.kind === 'select' && (
            <label>
              Opciones (una por línea)
              <textarea rows={5} value={options} onChange={(e) => setOptions(e.target.value)} />
            </label>
          )}
          <label className="inline-check">
            <input type="checkbox" checked={mini} onChange={(e) => setMini(e.target.checked)} /> Mostrar en el miniperfil de los mensajes
          </label>
          <div className="ws-actions">
            <button type="submit" disabled={busy || !dirty}>
              Guardar
            </button>
            {dirty && (
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setName(field.name);
                  setOptions(field.options.join('\n'));
                  setIcon(field.icon || 'link');
                  setMini(field.showInMiniprofile);
                  setSectionId(field.sectionId ?? '');
                }}
              >
                Deshacer
              </button>
            )}
          </div>
        </form>
      </WsCard>
      <WsCard title="Borrar el campo" className="danger-zone" hint="Se borrará lo que cada miembro haya escrito en él.">
        <button type="button" className="danger small" onClick={() => void remove()}>
          Borrar «{field.name}»
        </button>
      </WsCard>
    </WsPane>
  );
}
