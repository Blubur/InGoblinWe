'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, type CommunityMember, type Group, type GroupMember } from '../lib/api';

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
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    const body: Record<string, string> = { name };
    if (description.trim()) body.description = description;
    const result = await api('/groups', { method: 'POST', body });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    setName('');
    setDescription('');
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
  const [members, setMembers] = useState<GroupMember[] | undefined>();
  const [toAdd, setToAdd] = useState('');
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
    const result = await api(`/groups/${group.id}`, { method: 'PATCH', body: { name, description } });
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
    const result = await api(`/groups/${group.id}/members/${toAdd}`, { method: 'PUT' });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    setToAdd('');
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
          {!members ? (
            <p className="notice">Cargando…</p>
          ) : members.length === 0 ? (
            <p className="muted">Nadie en este grupo todavía.</p>
          ) : (
            <ul className="plain-list">
              {members.map((member) => (
                <li key={member.userId}>
                  {member.displayName}{' '}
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
