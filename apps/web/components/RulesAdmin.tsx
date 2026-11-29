'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  PERMISSIONS,
  api,
  permissionLabel,
  type Category,
  type CommunityMember,
  type Forum,
  type Group,
  type PermissionRule,
} from '../lib/api';

type Scope = 'community' | 'category' | 'forum';

/**
 * Reglas de permiso: qué puede (o no) hacer un grupo o una persona, en toda la comunidad o en una
 * categoría o un foro concretos. El ámbito más cercano gana y, entre grupos, negar gana a permitir.
 */
export function RulesAdmin() {
  const [rules, setRules] = useState<PermissionRule[] | undefined>();
  const [groups, setGroups] = useState<Group[]>([]);
  const [people, setPeople] = useState<CommunityMember[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [forums, setForums] = useState<Forum[]>([]);
  const [error, setError] = useState<string | undefined>();

  const load = useCallback(async () => {
    const [ruleList, groupList, memberList, categoryList, forumList] = await Promise.all([
      api<{ rules: PermissionRule[] }>('/permission-rules'),
      api<{ groups: Group[] }>('/groups'),
      api<{ members: CommunityMember[] }>('/members'),
      api<{ categories: Category[] }>('/categories'),
      api<{ forums: Forum[] }>('/forums'),
    ]);
    if (!ruleList.ok) return setError(ruleList.message);
    if (!memberList.ok) return setError(memberList.message);
    if (!categoryList.ok) return setError(categoryList.message);
    if (!forumList.ok) return setError(forumList.message);
    setError(undefined);
    setRules(ruleList.data.rules);
    // Listar grupos exige gestionar grupos: quien solo gestiona permisos verá reglas de personas.
    setGroups(groupList.ok ? groupList.data.groups : []);
    setPeople(memberList.data.members);
    setCategories(categoryList.data.categories);
    setForums(forumList.data.forums);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (error) return <p className="error">{error}</p>;
  if (!rules) return <p className="notice">Cargando…</p>;

  const groupName = (id: string) => groups.find((group) => group.id === id)?.name ?? 'un grupo';
  const personName = (id: string) => people.find((person) => person.userId === id)?.displayName ?? 'una persona';

  function subject(rule: PermissionRule): string {
    if (rule.groupId) return `Grupo ${groupName(rule.groupId)}`;
    if (rule.userId) return personName(rule.userId);
    return '—';
  }

  function scope(rule: PermissionRule): string {
    if (rule.categoryId) return `Categoría ${categories.find((c) => c.id === rule.categoryId)?.name ?? ''}`.trim();
    if (rule.forumId) return `Foro ${forums.find((f) => f.id === rule.forumId)?.name ?? ''}`.trim();
    if (rule.topicId) return 'Un tema concreto';
    return 'Toda la comunidad';
  }

  async function remove(rule: PermissionRule) {
    const result = await api(`/permission-rules/${rule.id}`, { method: 'DELETE' });
    if (!result.ok) return setError(result.message);
    await load();
  }

  return (
    <>
      <h2 className="page-title">Permisos</h2>
      <p className="muted">
        Sin reglas, un miembro puede leer, crear temas y responder, y los administradores pueden todo. Una regla
        concede o niega un permiso a un grupo o a una persona. Para entrar en algo privado hay que tener permiso de
        lectura en cada nivel (categoría, foro y subforos).
      </p>

      {rules.length === 0 ? (
        <p className="notice">Todavía no hay reglas.</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Quién</th>
                <th>Dónde</th>
                <th>Permiso</th>
                <th>Efecto</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rules.map((rule) => (
                <tr key={rule.id}>
                  <td>{subject(rule)}</td>
                  <td>{scope(rule)}</td>
                  <td>{permissionLabel(rule.permission)}</td>
                  <td>
                    <span className={`badge ${rule.allowed ? 'active' : 'suspended'}`}>
                      {rule.allowed ? 'permite' : 'niega'}
                    </span>
                  </td>
                  <td className="actions">
                    <button type="button" className="secondary small" onClick={() => remove(rule)}>
                      Borrar
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <NewRuleForm groups={groups} people={people} categories={categories} forums={forums} onSaved={load} />
    </>
  );
}

function NewRuleForm({
  groups,
  people,
  categories,
  forums,
  onSaved,
}: {
  groups: Group[];
  people: CommunityMember[];
  categories: Category[];
  forums: Forum[];
  onSaved: () => Promise<void>;
}) {
  const [subjectKind, setSubjectKind] = useState<'group' | 'user'>(groups.length > 0 ? 'group' : 'user');
  const [groupId, setGroupId] = useState('');
  const [userId, setUserId] = useState('');
  const [scopeKind, setScopeKind] = useState<Scope>('community');
  const [categoryId, setCategoryId] = useState('');
  const [forumId, setForumId] = useState('');
  const [permission, setPermission] = useState(PERMISSIONS[0]!.key);
  const [allowed, setAllowed] = useState(true);
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  const communityOnly = PERMISSIONS.find((item) => item.key === permission)?.communityOnly ?? false;
  const effectiveScope: Scope = communityOnly ? 'community' : scopeKind;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const chosenGroup = groupId || groups[0]?.id || '';
    const chosenUser = userId || people[0]?.userId || '';
    const chosenCategory = categoryId || categories[0]?.id || '';
    const chosenForum = forumId || forums[0]?.id || '';

    const body: Record<string, unknown> = { permission, allowed };
    if (subjectKind === 'group') body.groupId = chosenGroup;
    else body.userId = chosenUser;
    if (effectiveScope === 'category') body.categoryId = chosenCategory;
    if (effectiveScope === 'forum') body.forumId = chosenForum;

    setBusy(true);
    setError(undefined);
    const result = await api('/permission-rules', { method: 'PUT', body });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    await onSaved();
  }

  return (
    <>
      <h2>Nueva regla</h2>
      <form className="card form" onSubmit={submit}>
        <label>
          A quién se aplica
          <select value={subjectKind} onChange={(e) => setSubjectKind(e.target.value as 'group' | 'user')}>
            <option value="group" disabled={groups.length === 0}>
              A un grupo
            </option>
            <option value="user">A una persona</option>
          </select>
        </label>
        {subjectKind === 'group' ? (
          <label>
            Grupo
            <select value={groupId || groups[0]?.id || ''} onChange={(e) => setGroupId(e.target.value)} required>
              {groups.map((group) => (
                <option key={group.id} value={group.id}>
                  {group.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <label>
            Persona
            <select value={userId || people[0]?.userId || ''} onChange={(e) => setUserId(e.target.value)} required>
              {people.map((person) => (
                <option key={person.userId} value={person.userId}>
                  {person.displayName}
                </option>
              ))}
            </select>
          </label>
        )}

        <label>
          Permiso
          <select value={permission} onChange={(e) => setPermission(e.target.value)}>
            {PERMISSIONS.map((item) => (
              <option key={item.key} value={item.key}>
                {item.label}
                {item.communityOnly ? ' (solo toda la comunidad)' : ''}
              </option>
            ))}
          </select>
        </label>

        <label>
          Dónde
          <select value={effectiveScope} disabled={communityOnly} onChange={(e) => setScopeKind(e.target.value as Scope)}>
            <option value="community">En toda la comunidad</option>
            <option value="category" disabled={categories.length === 0}>
              En una categoría
            </option>
            <option value="forum" disabled={forums.length === 0}>
              En un foro (y sus subforos)
            </option>
          </select>
        </label>
        {effectiveScope === 'category' && (
          <label>
            Categoría
            <select value={categoryId || categories[0]?.id || ''} onChange={(e) => setCategoryId(e.target.value)}>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {effectiveScope === 'forum' && (
          <label>
            Foro
            <select value={forumId || forums[0]?.id || ''} onChange={(e) => setForumId(e.target.value)}>
              {forums.map((forum) => (
                <option key={forum.id} value={forum.id}>
                  {forum.name}
                </option>
              ))}
            </select>
          </label>
        )}

        <label>
          Efecto
          <select value={allowed ? 'allow' : 'deny'} onChange={(e) => setAllowed(e.target.value === 'allow')}>
            <option value="allow">Permitir</option>
            <option value="deny">Negar</option>
          </select>
        </label>

        {error && <p className="error">{error}</p>}
        <button type="submit" disabled={busy}>
          Guardar regla
        </button>
      </form>
    </>
  );
}
