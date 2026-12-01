'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, type CommunityMember, type Group, type GroupMember } from '../lib/api';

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
      <label>
        Al menos estos mensajes
        <input type="number" min={0} max={1000000} inputMode="numeric" value={posts} onChange={(e) => onPosts(e.target.value)} />
      </label>
      <label>
        Al menos estos días en la comunidad
        <input type="number" min={0} max={36500} inputMode="numeric" value={days} onChange={(e) => onDays(e.target.value)} />
      </label>
    </fieldset>
  );
}

/** Grupos de la comunidad: crear, renombrar, borrar y gestionar sus miembros. */
export function GroupsAdmin() {
  const [groups, setGroups] = useState<Group[] | undefined>();
  const [members, setMembers] = useState<CommunityMember[]>([]);
  const [error, setError] = useState<string | undefined>();

  const load = useCallback(async () => {
    const [list, people] = await Promise.all([
      api<{ groups: Group[] }>('/groups'),
      api<{ members: CommunityMember[] }>('/members'),
    ]);
    if (!list.ok) return setError(list.message);
    if (!people.ok) return setError(people.message);
    setError(undefined);
    setGroups(list.data.groups);
    setMembers(people.data.members);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (error) return <p className="error">{error}</p>;
  if (!groups) return <p className="notice">Cargando…</p>;

  return (
    <>
      <h2 className="page-title">Grupos</h2>
      <p className="muted">
        Los grupos sirven para dar o quitar permisos a varias personas a la vez. Qué puede hacer cada grupo se decide
        en Permisos.
      </p>

      {groups.length === 0 && <p className="notice">Todavía no hay grupos.</p>}
      {groups.map((group) => (
        <GroupCard key={group.id} group={group} people={members} onChanged={load} />
      ))}

      <NewGroupForm onCreated={load} />
    </>
  );
}

function NewGroupForm({ onCreated }: { onCreated: () => Promise<void> }) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [autoPosts, setAutoPosts] = useState('');
  const [autoDays, setAutoDays] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    const body: Record<string, string | number | null> = { name, autoMinPosts: optionalNumber(autoPosts), autoMinDays: optionalNumber(autoDays) };
    if (description.trim()) body.description = description;
    const result = await api('/groups', { method: 'POST', body });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    setName('');
    setDescription('');
    setAutoPosts('');
    setAutoDays('');
    await onCreated();
  }

  return (
    <>
      <h2>Nuevo grupo</h2>
      <form className="card form" onSubmit={submit}>
        <label>
          Nombre
          <input required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          Descripción <span className="muted">(opcional)</span>
          <input maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
        <AutoFields posts={autoPosts} days={autoDays} onPosts={setAutoPosts} onDays={setAutoDays} />
        {error && <p className="error">{error}</p>}
        <button type="submit" disabled={busy}>
          Crear grupo
        </button>
      </form>
    </>
  );
}

function GroupCard({
  group,
  people,
  onChanged,
}: {
  group: Group;
  people: CommunityMember[];
  onChanged: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(group.name);
  const [description, setDescription] = useState(group.description);
  const [autoPosts, setAutoPosts] = useState(group.autoMinPosts === null ? '' : String(group.autoMinPosts));
  const [autoDays, setAutoDays] = useState(group.autoMinDays === null ? '' : String(group.autoMinDays));
  const [members, setMembers] = useState<GroupMember[] | undefined>();
  const [toAdd, setToAdd] = useState('');
  /** Fecha (AAAA-MM-DD) hasta la que cuenta quien se añade; vacía: sin caducidad. */
  const [until, setUntil] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  const loadMembers = useCallback(async () => {
    const result = await api<{ members: GroupMember[] }>(`/groups/${group.id}/members`);
    if (!result.ok) return setError(result.message);
    setMembers(result.data.members);
  }, [group.id]);

  useEffect(() => {
    if (open) void loadMembers();
  }, [open, loadMembers]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    const result = await api(`/groups/${group.id}`, {
      method: 'PATCH',
      body: { name, description, autoMinPosts: optionalNumber(autoPosts), autoMinDays: optionalNumber(autoDays) },
    });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    setEditing(false);
    await onChanged();
  }

  async function remove() {
    if (!window.confirm(`¿Borrar el grupo «${group.name}»? Sus reglas de permiso también se borran.`)) return;
    setBusy(true);
    setError(undefined);
    const result = await api(`/groups/${group.id}`, { method: 'DELETE' });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    await onChanged();
  }

  async function add() {
    if (!toAdd) return;
    setBusy(true);
    setError(undefined);
    // Hasta el final del día elegido, en la hora de quien lo pone.
    const expiresAt = until ? new Date(`${until}T23:59:59`).toISOString() : null;
    const result = await api(`/groups/${group.id}/members/${toAdd}`, { method: 'PUT', body: { expiresAt } });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    setToAdd('');
    setUntil('');
    await Promise.all([loadMembers(), onChanged()]);
  }

  async function removeMember(userId: string) {
    setBusy(true);
    setError(undefined);
    const result = await api(`/groups/${group.id}/members/${userId}`, { method: 'DELETE' });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    await Promise.all([loadMembers(), onChanged()]);
  }

  const inGroup = new Set((members ?? []).map((member) => member.userId));
  const candidates = people.filter((person) => !inGroup.has(person.userId));

  return (
    <section className="card group-card">
      {editing ? (
        <form className="form" onSubmit={save}>
          <label>
            Nombre
            <input required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            Descripción
            <input maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} />
          </label>
          <AutoFields posts={autoPosts} days={autoDays} onPosts={setAutoPosts} onDays={setAutoDays} />
          <div className="row-actions">
            <button type="submit" disabled={busy}>
              Guardar
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setEditing(false);
                setName(group.name);
                setDescription(group.description);
                setAutoPosts(group.autoMinPosts === null ? '' : String(group.autoMinPosts));
                setAutoDays(group.autoMinDays === null ? '' : String(group.autoMinDays));
              }}
            >
              Cancelar
            </button>
          </div>
        </form>
      ) : (
        <div className="group-head">
          <div>
            <strong>{group.name}</strong>{' '}
            <span className="muted">
              · {group.memberCount} {group.memberCount === 1 ? 'miembro' : 'miembros'}
            </span>
            {autoSummary(group) && <span className="badge neutral">{autoSummary(group)}</span>}
            {group.description && <p className="muted">{group.description}</p>}
          </div>
          <div className="row-actions">
            <button type="button" className="secondary" onClick={() => setOpen((value) => !value)}>
              {open ? 'Ocultar miembros' : 'Miembros'}
            </button>
            <button type="button" className="secondary" onClick={() => setEditing(true)}>
              Editar
            </button>
            <button type="button" className="secondary" onClick={remove} disabled={busy}>
              Borrar
            </button>
          </div>
        </div>
      )}
      {error && <p className="error">{error}</p>}

      {open && (
        <div className="group-members">
          {autoSummary(group) && (
            <p className="muted small-text">
              Aquí salen los añadidos a mano. Además, cuenta como miembro quien cumpla las condiciones automáticas (el
              número de arriba los incluye).
            </p>
          )}
          {!members ? (
            <p className="notice">Cargando…</p>
          ) : members.length === 0 ? (
            <p className="muted">Nadie añadido a mano todavía.</p>
          ) : (
            <ul className="plain-list">
              {members.map((member) => (
                <li key={member.userId}>
                  {member.displayName}{' '}
                  {member.expiresAt && (
                    <span className="muted small-text">hasta el {new Date(member.expiresAt).toLocaleDateString('es-ES')} </span>
                  )}
                  <button type="button" className="secondary small" onClick={() => removeMember(member.userId)} disabled={busy}>
                    Quitar
                  </button>
                </li>
              ))}
            </ul>
          )}
          {candidates.length > 0 && (
            <div className="row-actions">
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
              <button type="button" onClick={add} disabled={busy || !toAdd}>
                Añadir
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
