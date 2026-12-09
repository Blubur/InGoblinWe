'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, type CommunityMember, type Group, type GroupMember } from '../lib/api';
import { EntityIcon, IconField } from './EntityIcon';
import { Icon } from './Icon';
import { Workspace, WsCard, WsEmpty, WsItem, WsList, WsListGroup, WsLoading, WsPane, WsSplit, useWs } from './admin/Workspace';

/** '' → null (sin condición); si no, el número entero. */
function optionalNumber(text: string): number | null {
  const value = text.trim();
  return value === '' ? null : Math.max(0, Math.floor(Number(value)));
}

/** «automático: 100 mensajes · 30 días», o '' si no lo es. */
function autoSummary(group: Pick<Group, 'autoMinPosts' | 'autoMinDays'>): string {
  const parts: string[] = [];
  if (group.autoMinPosts !== null) parts.push(`${group.autoMinPosts} ${group.autoMinPosts === 1 ? 'mensaje' : 'mensajes'}`);
  if (group.autoMinDays !== null) parts.push(`${group.autoMinDays} ${group.autoMinDays === 1 ? 'día' : 'días'} en la comunidad`);
  return parts.length ? `automático: entra quien tenga al menos ${parts.join(' y ')}` : '';
}

const membersLabel = (count: number) => `${count} ${count === 1 ? 'miembro' : 'miembros'}`;

/** Campos de un grupo automático (vacíos: no es automático). */
function AutoFields({
  posts,
  days,
  onPosts,
  onDays,
}: {
  posts: string;
  days: string;
  onPosts: (value: string) => void;
  onDays: (value: string) => void;
}) {
  return (
    <fieldset className="auto-group">
      <legend>Automático (opcional)</legend>
      <p className="muted small-text">
        Si rellenas alguno, entra solo quien lo cumpla, además de quien añadas a mano. Vacíos: no es automático.
      </p>
      <div className="ws-fields">
        <label>
          Al menos estos mensajes
          <input type="number" min={0} max={1000000} inputMode="numeric" value={posts} onChange={(e) => onPosts(e.target.value)} />
        </label>
        <label>
          Al menos estos días en la comunidad
          <input type="number" min={0} max={36500} inputMode="numeric" value={days} onChange={(e) => onDays(e.target.value)} />
        </label>
      </div>
    </fieldset>
  );
}

/** Grupos de la comunidad: la lista a la izquierda y, a la derecha, los datos y los miembros del elegido. */
export function GroupsAdmin() {
  const [groups, setGroups] = useState<Group[] | undefined>();
  const [members, setMembers] = useState<CommunityMember[]>([]);
  const [error, setError] = useState<string | undefined>();
  const [filter, setFilter] = useState('');
  /** El grupo elegido, 'new' para crear uno o undefined (el primero). */
  const [selected, setSelected] = useState<string | undefined>();

  const load = useCallback(async () => {
    const [list, people] = await Promise.all([api<{ groups: Group[] }>('/groups'), api<{ members: CommunityMember[] }>('/members')]);
    if (!list.ok) return setError(list.message);
    if (!people.ok) return setError(people.message);
    setError(undefined);
    setGroups(list.data.groups);
    setMembers(people.data.members);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const needle = filter.trim().toLocaleLowerCase('es');
  const visible = (groups ?? []).filter((group) => !needle || group.name.toLocaleLowerCase('es').includes(needle));
  const current = selected === 'new' ? undefined : (groups?.find((group) => group.id === selected) ?? (selected === undefined ? groups?.[0] : undefined));

  const help = (
    <>
      <p>Los grupos sirven para dar o quitar permisos a varias personas a la vez. Qué puede hacer cada grupo se decide en Permisos.</p>
      <p>
        Un grupo <strong>automático</strong> incluye solo a quien cumpla sus condiciones (mensajes o días en la comunidad), además de
        quien se añada a mano.
      </p>
      <p>Al añadir a alguien a mano puedes poner una fecha de fin: a partir de ese día deja de contar (grupo temporal).</p>
    </>
  );

  return (
    <Workspace
      title="Grupos"
      help={help}
      actions={
        <button type="button" className="small" onClick={() => setSelected('new')}>
          Nuevo grupo
        </button>
      }
    >
      {!groups ? (
        <WsLoading error={error} />
      ) : (
        <WsSplit
          list={
            <WsList
              title="Grupos"
              count={groups.length}
              filter={filter}
              onFilter={groups.length > 6 ? setFilter : undefined}
              filterPlaceholder="Buscar un grupo…"
              actions={
                <button type="button" className="ws-plain ws-icon-button" title="Nuevo grupo" aria-label="Nuevo grupo" onClick={() => setSelected('new')}>
                  <Icon name="plus" size={16} />
                </button>
              }
            >
              <WsListGroup empty={groups.length === 0 ? 'Todavía no hay grupos.' : 'Ninguno coincide.'}>
                {visible.map((group) => (
                  <WsItem
                    key={group.id}
                    active={current?.id === group.id}
                    onSelect={() => setSelected(group.id)}
                    lead={group.icon ? <EntityIcon name={group.icon} /> : undefined}
                    label={group.name}
                    meta={autoSummary(group) ? `${membersLabel(group.memberCount)} · automático` : membersLabel(group.memberCount)}
                  />
                ))}
              </WsListGroup>
            </WsList>
          }
        >
          {selected === 'new' ? (
            <NewGroupPane
              onCreated={async (id) => {
                await load();
                setSelected(id);
              }}
              onCancel={() => setSelected(undefined)}
            />
          ) : current ? (
            <GroupPane
              key={current.id}
              group={current}
              people={members}
              onChanged={load}
              onDeleted={async () => {
                await load();
                setSelected(undefined);
              }}
            />
          ) : (
            <WsPane>
              <WsEmpty title="Todavía no hay grupos">
                <p>Crea el primero con «Nuevo grupo».</p>
              </WsEmpty>
            </WsPane>
          )}
        </WsSplit>
      )}
    </Workspace>
  );
}

function NewGroupPane({ onCreated, onCancel }: { onCreated: (id?: string) => Promise<void>; onCancel: () => void }) {
  const { notify } = useWs();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [autoPosts, setAutoPosts] = useState('');
  const [autoDays, setAutoDays] = useState('');
  const [icon, setIcon] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    const body: Record<string, string | number | null> = { name, autoMinPosts: optionalNumber(autoPosts), autoMinDays: optionalNumber(autoDays) };
    if (description.trim()) body.description = description;
    if (icon) body.icon = icon;
    const result = await api<{ group?: Group }>('/groups', { method: 'POST', body });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    notify(`Grupo «${name}» creado`);
    await onCreated(result.data?.group?.id);
  }

  return (
    <WsPane title="Nuevo grupo">
      <WsCard>
        <form className="form" onSubmit={submit}>
          <label>
            Nombre
            <input required autoFocus maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            Descripción <span className="muted">(opcional)</span>
            <input maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} />
          </label>
          <IconField value={icon} onChange={setIcon} label="Icono (opcional)" />
          <AutoFields posts={autoPosts} days={autoDays} onPosts={setAutoPosts} onDays={setAutoDays} />
          {error && <p className="error">{error}</p>}
          <div className="ws-actions">
            <button type="submit" disabled={busy}>
              {busy ? 'Creando…' : 'Crear grupo'}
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

function GroupPane({
  group,
  people,
  onChanged,
  onDeleted,
}: {
  group: Group;
  people: CommunityMember[];
  onChanged: () => Promise<void>;
  onDeleted: () => Promise<void>;
}) {
  const { notify, fail } = useWs();
  const [name, setName] = useState(group.name);
  const [description, setDescription] = useState(group.description);
  const [icon, setIcon] = useState(group.icon ?? '');
  const [autoPosts, setAutoPosts] = useState(group.autoMinPosts === null ? '' : String(group.autoMinPosts));
  const [autoDays, setAutoDays] = useState(group.autoMinDays === null ? '' : String(group.autoMinDays));
  const [members, setMembers] = useState<GroupMember[] | undefined>();
  const [toAdd, setToAdd] = useState('');
  /** Fecha (AAAA-MM-DD) hasta la que cuenta quien se añade; vacía: sin caducidad. */
  const [until, setUntil] = useState('');
  const [busy, setBusy] = useState(false);

  const loadMembers = useCallback(async () => {
    const result = await api<{ members: GroupMember[] }>(`/groups/${group.id}/members`);
    if (!result.ok) return fail(result.message);
    setMembers(result.data.members);
  }, [group.id, fail]);

  useEffect(() => {
    void loadMembers();
  }, [loadMembers]);

  const dirty =
    name !== group.name ||
    description !== group.description ||
    icon !== (group.icon ?? '') ||
    autoPosts !== (group.autoMinPosts === null ? '' : String(group.autoMinPosts)) ||
    autoDays !== (group.autoMinDays === null ? '' : String(group.autoMinDays));

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    const result = await api(`/groups/${group.id}`, {
      method: 'PATCH',
      body: { name, description, icon, autoMinPosts: optionalNumber(autoPosts), autoMinDays: optionalNumber(autoDays) },
    });
    setBusy(false);
    if (!result.ok) return fail(result.message);
    notify('Cambios guardados');
    await onChanged();
  }

  async function remove() {
    if (!window.confirm(`¿Borrar el grupo «${group.name}»? Sus reglas de permiso también se borran.`)) return;
    setBusy(true);
    const result = await api(`/groups/${group.id}`, { method: 'DELETE' });
    setBusy(false);
    if (!result.ok) return fail(result.message);
    notify(`Grupo «${group.name}» borrado`);
    await onDeleted();
  }

  async function add() {
    if (!toAdd) return;
    setBusy(true);
    // Hasta el final del día elegido, en la hora de quien lo pone.
    const expiresAt = until ? new Date(`${until}T23:59:59`).toISOString() : null;
    const result = await api(`/groups/${group.id}/members/${toAdd}`, { method: 'PUT', body: { expiresAt } });
    setBusy(false);
    if (!result.ok) return fail(result.message);
    setToAdd('');
    setUntil('');
    await Promise.all([loadMembers(), onChanged()]);
  }

  async function removeMember(userId: string) {
    setBusy(true);
    const result = await api(`/groups/${group.id}/members/${userId}`, { method: 'DELETE' });
    setBusy(false);
    if (!result.ok) return fail(result.message);
    await Promise.all([loadMembers(), onChanged()]);
  }

  const inGroup = new Set((members ?? []).map((member) => member.userId));
  const candidates = people.filter((person) => !inGroup.has(person.userId));

  return (
    <WsPane title={group.name} meta={membersLabel(group.memberCount)}>
      <div className="ws-grid">
        <WsCard title="Datos">
          <form className="form" onSubmit={save}>
            <label>
              Nombre
              <input required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <label>
              Descripción
              <input maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} />
            </label>
            <IconField value={icon} onChange={setIcon} />
            <AutoFields posts={autoPosts} days={autoDays} onPosts={setAutoPosts} onDays={setAutoDays} />
            <div className="ws-actions">
              <button type="submit" disabled={busy || !dirty}>
                Guardar
              </button>
              {dirty && (
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    setName(group.name);
                    setDescription(group.description);
                    setIcon(group.icon ?? '');
                    setAutoPosts(group.autoMinPosts === null ? '' : String(group.autoMinPosts));
                    setAutoDays(group.autoMinDays === null ? '' : String(group.autoMinDays));
                  }}
                >
                  Deshacer
                </button>
              )}
            </div>
          </form>
        </WsCard>

        <WsCard
          title="Miembros añadidos a mano"
          hint={
            autoSummary(group)
              ? `Además cuenta como miembro quien cumpla la condición (${autoSummary(group).replace('automático: ', '')}); el número de arriba los incluye.`
              : undefined
          }
        >
          {!members ? (
            <p className="ws-muted">Cargando…</p>
          ) : members.length === 0 ? (
            <p className="ws-muted">Nadie añadido a mano todavía.</p>
          ) : (
            <ul className="ws-rows">
              {members.map((member) => (
                <li key={member.userId}>
                  <strong>{member.displayName}</strong>
                  {member.expiresAt && <span className="ws-muted">hasta el {new Date(member.expiresAt).toLocaleDateString('es-ES')}</span>}
                  <span className="ws-row-end">
                    <button type="button" className="secondary small" onClick={() => void removeMember(member.userId)} disabled={busy}>
                      Quitar
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {candidates.length > 0 && (
            <div className="ws-actions">
              <select value={toAdd} onChange={(e) => setToAdd(e.target.value)} aria-label="Añadir miembro">
                <option value="">— elige a quién añadir —</option>
                {candidates.map((person) => (
                  <option key={person.userId} value={person.userId}>
                    {person.displayName}
                    {person.role === 'admin' ? ' (administrador)' : ''}
                  </option>
                ))}
              </select>
              <label className="inline-check">
                hasta{' '}
                <input
                  type="date"
                  value={until}
                  min={new Date().toISOString().slice(0, 10)}
                  onChange={(e) => setUntil(e.target.value)}
                  aria-label="Hasta cuándo (opcional)"
                  title="Opcional: a partir de ese día deja de contar (grupo temporal)"
                />
              </label>
              <button type="button" className="small" onClick={() => void add()} disabled={busy || !toAdd}>
                Añadir
              </button>
            </div>
          )}
        </WsCard>
      </div>

      <WsCard title="Borrar el grupo" className="danger-zone" hint="Se borran también sus reglas de permiso. Sus miembros no se ven afectados.">
        <button type="button" className="danger small" onClick={() => void remove()} disabled={busy}>
          Borrar «{group.name}»
        </button>
      </WsCard>
    </WsPane>
  );
}
