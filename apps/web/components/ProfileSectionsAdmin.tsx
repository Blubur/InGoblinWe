'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { api, type Group, type ProfileField, type ProfileSection, type ProfileSectionKind, type ProfileVisibility } from '../lib/api';
import { profilePath } from '../lib/format';
import { Icon } from './Icon';
import { effectiveSection, type ProfileAdminNav } from './ProfileFieldsAdmin';
import { Workspace, WsCard, WsEmpty, WsItem, WsList, WsLoading, WsPane, WsSplit, useWs } from './admin/Workspace';

/** Tipos de sección: nombre, título por defecto y para qué sirve. */
const KINDS: { kind: ProfileSectionKind; label: string; title: string; help: string }[] = [
  { kind: 'bio', label: 'Biografía', title: 'Biografía', help: 'La biografía de la cuenta (es la misma en todas las comunidades).' },
  { kind: 'signature', label: 'Firma', title: 'Firma', help: 'La firma de la cuenta. Bajo los mensajes se sigue viendo siempre.' },
  { kind: 'fields', label: 'Campos', title: 'Datos', help: 'Un grupo de campos de perfil de la cuenta. Puedes tener varios (p. ej. «Personaje» y «Contacto»).' },
  { kind: 'stats', label: 'Actividad', title: 'Actividad', help: 'Cuántos temas y mensajes tiene, con enlaces a la lista completa.' },
  { kind: 'economy', label: 'Puntos e inventario', title: 'Puntos e inventario', help: 'Sus puntos y artículos (solo si la tienda está activa).' },
  { kind: 'communities', label: 'Comunidades', title: 'Comunidades', help: 'Comunidades que ha creado y a las que pertenece.' },
  { kind: 'recent', label: 'Últimos temas y mensajes', title: 'Últimos mensajes', help: 'Lo último que ha escrito en el foro (solo lo que quien mira puede abrir).' },
  { kind: 'characters', label: 'Personajes', title: 'Personajes', help: 'Sus personajes en esta comunidad, con enlace a su ficha.' },
  { kind: 'text', label: 'Texto libre', title: 'Sobre mí', help: 'Un bloque que cada miembro escribe con el editor de mensajes (HTML, sin scripts). Puedes tener varios.' },
];

const REPEATABLE: ProfileSectionKind[] = ['fields', 'text'];

const VISIBILITIES: { value: ProfileVisibility; label: string; help: string }[] = [
  { value: 'members', label: 'Todos los miembros', help: 'Cualquiera que pueda ver el perfil.' },
  { value: 'moderation', label: 'Solo moderación', help: 'Quien gestiona la moderación o modera algún foro.' },
  { value: 'owner', label: 'Solo la persona', help: 'Nadie más (salvo la administración).' },
  { value: 'groups', label: 'Grupos concretos', help: 'Solo quien esté en alguno de los grupos que elijas.' },
];

const kindInfo = (kind: ProfileSectionKind) => KINDS.find((k) => k.kind === kind)!;
const visibilityLabel = (value: ProfileVisibility) => VISIBILITIES.find((v) => v.value === value)?.label ?? value;

/** Las secciones del perfil: la lista ordenada a la izquierda y la elegida a la derecha. */
export function ProfileSectionsAdmin({ nav }: { nav?: ProfileAdminNav }) {
  const { fail } = useWs();
  const [sections, setSections] = useState<ProfileSection[] | undefined>();
  const [fields, setFields] = useState<ProfileField[]>([]);
  const [groups, setGroups] = useState<Group[] | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [selected, setSelected] = useState<string | undefined>();
  const [myNumber, setMyNumber] = useState<number | undefined>();

  async function load() {
    const [layout, defs] = await Promise.all([
      api<{ sections: ProfileSection[] }>('/profile-sections'),
      api<{ fields: ProfileField[] }>('/profile-fields'),
    ]);
    if (!layout.ok) return setError(layout.message);
    setSections(layout.data.sections);
    if (defs.ok) setFields(defs.data.fields.filter((field) => field.appliesTo === 'account'));
  }

  useEffect(() => {
    void load();
    // Los grupos (para la visibilidad por grupos); sin permiso para verlos, se avisa al elegir.
    void api<{ groups: Group[] }>('/groups').then((result) => setGroups(result.ok ? result.data.groups : []));
    // Mi número de miembro, para el enlace «Ver mi perfil».
    void api<{ account: { id: string } }>('/account').then(async (me) => {
      if (!me.ok) return;
      const profile = await api<{ profile: { memberNumber: number } }>(`/users/${me.data.account.id}`);
      if (profile.ok) setMyNumber(profile.data.profile.memberNumber);
    });
  }, []);

  const current = selected === 'new' ? undefined : (sections?.find((s) => s.id === selected) ?? (selected === undefined ? sections?.[0] : undefined));

  async function move(section: ProfileSection, delta: -1 | 1) {
    if (!sections) return;
    const index = sections.findIndex((s) => s.id === section.id);
    const target = index + delta;
    if (target < 0 || target >= sections.length) return;
    const order = sections.map((s) => s.id);
    [order[index], order[target]] = [order[target]!, order[index]!];
    const result = await api<{ sections: ProfileSection[] }>('/profile-sections/order', { method: 'PUT', body: { ids: order } });
    if (!result.ok) return fail(result.message);
    setSections(result.data.sections);
  }

  const help = (
    <>
      <p>
        Decide qué secciones tiene el perfil de los miembros de esta comunidad, en qué orden y quién ve cada una. La cabecera (avatar,
        nombre, rango, mensaje privado) va siempre arriba.
      </p>
      <p>
        <strong>La persona dueña del perfil y la administración ven siempre todas sus secciones.</strong> Lo que alguien no puede ver no le
        llega en ningún sitio: tampoco los campos de esa sección en el miniperfil ni en Miembros.
      </p>
      <p>
        Las secciones de <strong>campos</strong> agrupan los campos de perfil de la cuenta (pestaña Campos); un campo sin sección va a la
        primera. Las de <strong>texto libre</strong> las escribe cada miembro desde su propio perfil.
      </p>
      <p>
        Si has personalizado la plantilla <code>perfil.html</code> antes de esto, usa «Volver a la original» en Personalización (o
        añade el bucle <code>{'{% para seccion en perfil.secciones %}'}</code>) para que se vean las secciones nuevas.
      </p>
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
        <>
          {myNumber !== undefined && (
            <Link href={profilePath(myNumber)} className="button-link secondary small" target="_blank">
              Ver mi perfil
            </Link>
          )}
          <button type="button" className="small" onClick={() => setSelected('new')}>
            Nueva sección
          </button>
        </>
      }
    >
      {!sections ? (
        <WsLoading error={error} />
      ) : (
        <WsSplit
          list={
            <WsList
              title="Secciones (en orden)"
              count={sections.length}
              actions={
                <button type="button" className="ws-plain ws-icon-button" title="Nueva sección" aria-label="Nueva sección" onClick={() => setSelected('new')}>
                  <Icon name="plus" size={16} />
                </button>
              }
            >
              {sections.length === 0 && <p className="ws-empty">El perfil solo tiene la cabecera.</p>}
              {sections.map((section) => (
                <WsItem
                  key={section.id}
                  active={current?.id === section.id}
                  onSelect={() => setSelected(section.id)}
                  label={section.title}
                  meta={`${kindInfo(section.kind).label} · ${visibilityLabel(section.visibility)}`}
                  lead={section.visibility !== 'members' ? <Icon name="lock" size={14} /> : undefined}
                />
              ))}
            </WsList>
          }
        >
          {selected === 'new' ? (
            <NewSectionPane
              sections={sections}
              groups={groups}
              onCreated={async (id) => {
                await load();
                setSelected(id);
              }}
              onCancel={() => setSelected(undefined)}
            />
          ) : current ? (
            <SectionPane
              key={current.id}
              section={current}
              sections={sections}
              fields={fields}
              groups={groups}
              onMove={(delta) => void move(current, delta)}
              onChanged={load}
              onDeleted={async () => {
                await load();
                setSelected(undefined);
              }}
            />
          ) : (
            <WsPane>
              <WsEmpty title="El perfil no tiene secciones">
                <p>Añade la primera con «Nueva sección».</p>
              </WsEmpty>
            </WsPane>
          )}
        </WsSplit>
      )}
    </Workspace>
  );
}

/** Quién la ve: los cuatro niveles y, con «grupos», los grupos. */
function VisibilityPicker({
  value,
  groupIds,
  groups,
  onChange,
}: {
  value: ProfileVisibility;
  groupIds: string[];
  groups: Group[] | undefined;
  onChange: (value: ProfileVisibility, groupIds: string[]) => void;
}) {
  return (
    <fieldset className="profile-visibility">
      <legend>Quién la ve</legend>
      {VISIBILITIES.map((option) => (
        <label key={option.value} className="inline-check">
          <input type="radio" name="visibility" checked={value === option.value} onChange={() => onChange(option.value, groupIds)} />
          <span>
            <strong>{option.label}</strong> <span className="muted">· {option.help}</span>
          </span>
        </label>
      ))}
      {value === 'groups' &&
        (!groups ? (
          <p className="muted">Cargando los grupos…</p>
        ) : groups.length === 0 ? (
          <p className="muted">No hay grupos (o no tienes permiso para verlos). Créalos en Administración › Grupos.</p>
        ) : (
          <div className="profile-visibility-groups">
            {groups.map((group) => (
              <label key={group.id} className="inline-check">
                <input
                  type="checkbox"
                  checked={groupIds.includes(group.id)}
                  onChange={(e) =>
                    onChange(value, e.target.checked ? [...groupIds, group.id] : groupIds.filter((id) => id !== group.id))
                  }
                />{' '}
                {group.name}
              </label>
            ))}
          </div>
        ))}
      <p className="muted small-text">La persona dueña del perfil y la administración la ven siempre.</p>
    </fieldset>
  );
}

/** Ajustes propios de algunos tipos. */
function SettingsFields({
  kind,
  settings,
  onChange,
}: {
  kind: ProfileSectionKind;
  settings: ProfileSection['settings'];
  onChange: (settings: ProfileSection['settings']) => void;
}) {
  if (kind === 'recent') {
    return (
      <div className="ws-fields">
        <label>
          Qué muestra
          <select value={settings.show ?? 'both'} onChange={(e) => onChange({ ...settings, show: e.target.value as 'both' | 'topics' | 'posts' })}>
            <option value="both">Temas y mensajes</option>
            <option value="topics">Solo temas</option>
            <option value="posts">Solo mensajes</option>
          </select>
        </label>
        <label>
          Cuántos
          <input
            type="number"
            min={1}
            max={20}
            value={settings.limit ?? 5}
            onChange={(e) => onChange({ ...settings, limit: Math.max(1, Math.min(20, Number(e.target.value) || 1)) })}
          />
        </label>
      </div>
    );
  }
  if (kind === 'text') {
    return (
      <label>
        Texto de ayuda (lo ve quien aún no la ha rellenado)
        <input maxLength={200} value={settings.placeholder ?? ''} onChange={(e) => onChange({ ...settings, placeholder: e.target.value })} placeholder="Cuéntanos algo de ti…" />
      </label>
    );
  }
  return null;
}

function NewSectionPane({
  sections,
  groups,
  onCreated,
  onCancel,
}: {
  sections: ProfileSection[];
  groups: Group[] | undefined;
  onCreated: (id?: string) => Promise<void>;
  onCancel: () => void;
}) {
  const { notify, fail } = useWs();
  const available = KINDS.filter((k) => REPEATABLE.includes(k.kind) || !sections.some((s) => s.kind === k.kind));
  const [kind, setKind] = useState<ProfileSectionKind>(available[0]?.kind ?? 'text');
  const [title, setTitle] = useState(kindInfo(available[0]?.kind ?? 'text').title);
  const [titleTouched, setTitleTouched] = useState(false);
  const [visibility, setVisibility] = useState<ProfileVisibility>('members');
  const [groupIds, setGroupIds] = useState<string[]>([]);
  const [settings, setSettings] = useState<ProfileSection['settings']>({});
  const [busy, setBusy] = useState(false);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    const result = await api<{ section?: ProfileSection }>('/profile-sections', {
      method: 'POST',
      body: { kind, title, visibility, groupIds: visibility === 'groups' ? groupIds : undefined, settings },
    });
    setBusy(false);
    if (!result.ok) return fail(result.message);
    notify(`Sección «${title}» añadida al final del perfil`);
    await onCreated(result.data?.section?.id);
  }

  return (
    <WsPane title="Nueva sección">
      <WsCard>
        <form className="form" onSubmit={create}>
          <div className="ws-fields">
            <label>
              Tipo
              <select
                value={kind}
                onChange={(e) => {
                  const next = e.target.value as ProfileSectionKind;
                  setKind(next);
                  setSettings({});
                  if (!titleTouched) setTitle(kindInfo(next).title);
                }}
              >
                {available.map((k) => (
                  <option key={k.kind} value={k.kind}>
                    {k.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Título
              <input
                required
                maxLength={80}
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  setTitleTouched(true);
                }}
              />
            </label>
          </div>
          <p className="muted">{kindInfo(kind).help}</p>
          <SettingsFields kind={kind} settings={settings} onChange={setSettings} />
          <VisibilityPicker
            value={visibility}
            groupIds={groupIds}
            groups={groups}
            onChange={(v, ids) => {
              setVisibility(v);
              setGroupIds(ids);
            }}
          />
          <div className="ws-actions">
            <button type="submit" disabled={busy || (visibility === 'groups' && groupIds.length === 0)}>
              {busy ? 'Añadiendo…' : 'Añadir sección'}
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

function SectionPane({
  section,
  sections,
  fields,
  groups,
  onMove,
  onChanged,
  onDeleted,
}: {
  section: ProfileSection;
  sections: ProfileSection[];
  fields: ProfileField[];
  groups: Group[] | undefined;
  onMove: (delta: -1 | 1) => void;
  onChanged: () => Promise<void>;
  onDeleted: () => Promise<void>;
}) {
  const { notify, fail } = useWs();
  const [title, setTitle] = useState(section.title);
  const [visibility, setVisibility] = useState(section.visibility);
  const [groupIds, setGroupIds] = useState(section.groupIds);
  const [settings, setSettings] = useState(section.settings);
  const [busy, setBusy] = useState(false);
  const index = sections.findIndex((s) => s.id === section.id);
  const info = kindInfo(section.kind);

  const changes: Record<string, unknown> = {};
  if (title.trim() !== section.title) changes.title = title.trim();
  if (visibility !== section.visibility) changes.visibility = visibility;
  if (visibility === 'groups' && [...groupIds].sort().join() !== [...section.groupIds].sort().join()) changes.groupIds = groupIds;
  if (JSON.stringify(settings) !== JSON.stringify(section.settings)) changes.settings = settings;
  const dirty = Object.keys(changes).length > 0;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dirty) return;
    setBusy(true);
    const result = await api(`/profile-sections/${section.id}`, { method: 'PATCH', body: changes });
    setBusy(false);
    if (!result.ok) return fail(result.message);
    notify('Cambios guardados');
    await onChanged();
  }

  async function remove() {
    const warning =
      section.kind === 'text'
        ? ' Se borrará lo que cada miembro haya escrito en ella.'
        : section.kind === 'fields'
          ? ' Sus campos no se borran: pasan a la primera sección de campos que quede y los verá quien pueda ver esa (si no queda ninguna, todos los miembros).'
          : '';
    if (!window.confirm(`¿Quitar la sección «${section.title}» del perfil?${warning}`)) return;
    const result = await api(`/profile-sections/${section.id}`, { method: 'DELETE' });
    if (!result.ok) return fail(result.message);
    notify(`Sección «${section.title}» quitada`);
    await onDeleted();
  }

  /** Mete o saca un campo de esta sección. */
  async function toggleField(field: ProfileField, include: boolean) {
    const result = await api(`/profile-fields/${field.id}`, { method: 'PATCH', body: { sectionId: include ? section.id : null } });
    if (!result.ok) return fail(result.message);
    await onChanged();
  }

  const firstFields = sections.find((s) => s.kind === 'fields');

  return (
    <WsPane
      title={section.title}
      meta={info.label}
      actions={
        <>
          <button type="button" className="secondary small" disabled={index <= 0} onClick={() => onMove(-1)}>
            Subir
          </button>
          <button type="button" className="secondary small" disabled={index >= sections.length - 1} onClick={() => onMove(1)}>
            Bajar
          </button>
        </>
      }
    >
      <WsCard title="Sección" hint={info.help}>
        <form className="form" onSubmit={save}>
          <label>
            Título
            <input required maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <SettingsFields kind={section.kind} settings={settings} onChange={setSettings} />
          <VisibilityPicker
            value={visibility}
            groupIds={groupIds}
            groups={groups}
            onChange={(v, ids) => {
              setVisibility(v);
              setGroupIds(ids);
            }}
          />
          <div className="ws-actions">
            <button type="submit" disabled={busy || !dirty || (visibility === 'groups' && groupIds.length === 0)}>
              Guardar
            </button>
            {dirty && (
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setTitle(section.title);
                  setVisibility(section.visibility);
                  setGroupIds(section.groupIds);
                  setSettings(section.settings);
                }}
              >
                Deshacer
              </button>
            )}
          </div>
        </form>
      </WsCard>

      {section.kind === 'fields' && (
        <WsCard
          title="Campos de esta sección"
          hint={
            firstFields?.id === section.id
              ? 'Es la primera sección de campos: aquí van también los que no tienen sección.'
              : 'Marca los campos de la cuenta que van aquí. Se crean en la pestaña Campos.'
          }
        >
          {fields.length === 0 ? (
            <p className="muted">Todavía no hay campos de la cuenta. Créalos en la pestaña Campos.</p>
          ) : (
            <div className="profile-field-picks">
              {fields.map((field) => {
                const where = effectiveSection(field, sections);
                const here = where?.id === section.id;
                // Los que están aquí por ser la primera sección (sin sección propia) no se pueden «sacar»: hay que moverlos a otra.
                const byDefault = here && field.sectionId !== section.id;
                return (
                  <label key={field.id} className="inline-check">
                    <input type="checkbox" checked={here} disabled={byDefault} onChange={(e) => void toggleField(field, e.target.checked)} />{' '}
                    {field.name}
                    {!here && where && <span className="muted"> · ahora en «{where.title}»</span>}
                    {byDefault && <span className="muted"> · sin sección propia (para quitarlo, márcalo en otra)</span>}
                  </label>
                );
              })}
            </div>
          )}
        </WsCard>
      )}

      <WsCard
        title="Quitar la sección"
        className="danger-zone"
        hint={
          section.kind === 'text'
            ? 'Se borrará lo que cada miembro haya escrito en ella.'
            : section.kind === 'fields'
              ? 'Sus campos pasan a la primera sección de campos que quede: ojo si esta era más privada.'
              : undefined
        }
      >
        <button type="button" className="danger small" onClick={() => void remove()}>
          Quitar «{section.title}»
        </button>
      </WsCard>
    </WsPane>
  );
}
