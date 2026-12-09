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
import { EntityIcon } from './EntityIcon';
import { Workspace, WsCard, WsItem, WsList, WsListGroup, WsLoading, WsPane, WsSplit, useWs } from './admin/Workspace';

type Scope = 'community' | 'category' | 'forum';

type Filter = 'all' | `g:${string}` | `u:${string}`;

/**
 * Reglas de permiso: qué puede (o no) hacer un grupo o una persona, en toda la comunidad o en una
 * categoría o un foro concretos. El ámbito más cercano gana y, entre grupos, negar gana a permitir.
 * A la izquierda, a quién afectan (todas, por grupo o por persona); a la derecha, sus reglas.
 */
export function RulesAdmin() {
  const { notify, fail } = useWs();
  const [rules, setRules] = useState<PermissionRule[] | undefined>();
  const [groups, setGroups] = useState<Group[]>([]);
  const [people, setPeople] = useState<CommunityMember[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [forums, setForums] = useState<Forum[]>([]);
  const [error, setError] = useState<string | undefined>();
  const [filter, setFilter] = useState<Filter>('all');
  const [adding, setAdding] = useState(false);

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
    if (!result.ok) return fail(result.message);
    notify('Regla borrada');
    await load();
  }

  const help = (
    <>
      <p>Sin reglas, un miembro puede leer, crear temas y responder, y los administradores pueden todo.</p>
      <p>Una regla concede o niega un permiso a un grupo o a una persona, en toda la comunidad, en una categoría o en un foro (y sus subforos).</p>
      <p>El ámbito más cercano gana y, entre grupos, negar gana a permitir.</p>
      <p>Para entrar en algo privado hay que tener permiso de lectura en cada nivel (categoría, foro y subforos).</p>
    </>
  );

  const all = rules ?? [];
  const count = (key: Filter) =>
    key === 'all' ? all.length : all.filter((rule) => (key.startsWith('g:') ? rule.groupId === key.slice(2) : rule.userId === key.slice(2))).length;
  const groupIds = [...new Set(all.map((rule) => rule.groupId).filter((id): id is string => Boolean(id)))];
  const userIds = [...new Set(all.map((rule) => rule.userId).filter((id): id is string => Boolean(id)))];
  const shown = filter === 'all' ? all : all.filter((rule) => (filter.startsWith('g:') ? rule.groupId === filter.slice(2) : rule.userId === filter.slice(2)));
  const filterTitle = filter === 'all' ? 'Todas las reglas' : filter.startsWith('g:') ? `Grupo ${groupName(filter.slice(2))}` : personName(filter.slice(2));

  return (
    <Workspace
      title="Permisos"
      help={help}
      actions={
        <button type="button" className="small" onClick={() => setAdding(true)}>
          Nueva regla
        </button>
      }
    >
      {!rules ? (
        <WsLoading error={error} />
      ) : (
        <WsSplit
          list={
            <WsList title="A quién" narrowLabel={filterTitle}>
              <WsListGroup>
                <WsItem active={filter === 'all'} onSelect={() => setFilter('all')} label="Todas las reglas" trail={all.length} />
              </WsListGroup>
              <WsListGroup title="Grupos" empty="Ningún grupo con reglas.">
                {groupIds.map((id) => (
                  <WsItem key={id} active={filter === `g:${id}`} onSelect={() => setFilter(`g:${id}`)} lead={<EntityIcon name={groups.find((group) => group.id === id)?.icon} />} label={groupName(id)} trail={count(`g:${id}`)} />
                ))}
              </WsListGroup>
              <WsListGroup title="Personas" empty="Ninguna persona con reglas.">
                {userIds.map((id) => (
                  <WsItem key={id} active={filter === `u:${id}`} onSelect={() => setFilter(`u:${id}`)} label={personName(id)} trail={count(`u:${id}`)} />
                ))}
              </WsListGroup>
            </WsList>
          }
        >
          <WsPane title={filterTitle} meta={`${shown.length} ${shown.length === 1 ? 'regla' : 'reglas'}`}>
            {adding && (
              <WsCard
                title="Nueva regla"
                actions={
                  <button type="button" className="secondary small" onClick={() => setAdding(false)}>
                    Cerrar
                  </button>
                }
              >
                <NewRuleForm
                  key={filter}
                  groups={groups}
                  people={people}
                  categories={categories}
                  forums={forums}
                  initialGroup={filter.startsWith('g:') ? filter.slice(2) : undefined}
                  initialUser={filter.startsWith('u:') ? filter.slice(2) : undefined}
                  onSaved={async () => {
                    notify('Regla guardada');
                    await load();
                  }}
                />
              </WsCard>
            )}
            <WsCard>
              {shown.length === 0 ? (
                <p className="ws-muted">Todavía no hay reglas: se aplica lo de siempre (los miembros leen, crean temas y responden).</p>
              ) : (
                <div className="ws-table">
                  <table>
                    <thead>
                      <tr>
                        {filter === 'all' && <th>Quién</th>}
                        <th>Dónde</th>
                        <th>Permiso</th>
                        <th>Efecto</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {shown.map((rule) => (
                        <tr key={rule.id}>
                          {filter === 'all' && <td>{subject(rule)}</td>}
                          <td>{scope(rule)}</td>
                          <td>{permissionLabel(rule.permission)}</td>
                          <td>
                            <span className={`badge ${rule.allowed ? 'active' : 'suspended'}`}>{rule.allowed ? 'permite' : 'niega'}</span>
                          </td>
                          <td className="actions">
                            <button type="button" className="secondary small" onClick={() => void remove(rule)}>
                              Borrar
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </WsCard>
          </WsPane>
        </WsSplit>
      )}
    </Workspace>
  );
}

function NewRuleForm({
  groups,
  people,
  categories,
  forums,
  initialGroup,
  initialUser,
  onSaved,
}: {
  groups: Group[];
  people: CommunityMember[];
  categories: Category[];
  forums: Forum[];
  initialGroup?: string;
  initialUser?: string;
  onSaved: () => Promise<void>;
}) {
  const [subjectKind, setSubjectKind] = useState<'group' | 'user'>(initialUser ? 'user' : groups.length > 0 ? 'group' : 'user');
  const [groupId, setGroupId] = useState(initialGroup ?? '');
  const [userId, setUserId] = useState(initialUser ?? '');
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
    <form className="form" onSubmit={submit}>
      <div className="ws-fields">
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

      </div>
      {error && <p className="error">{error}</p>}
      <div className="ws-actions">
        <button type="submit" disabled={busy}>
          Guardar regla
        </button>
      </div>
    </form>
  );
}
