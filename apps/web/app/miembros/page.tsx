'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Avatar } from '../../components/Avatar';
import { CommunityShell, type Session } from '../../components/CommunityShell';
import { componentSlot, TemplatePage } from '../../components/CommunityCustomization';
import { Pager } from '../../components/Pager';
import { api, type DirectoryMember, type Group, type ProfileField } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { userHref, useShortLinks } from '../../lib/shortLinks';

const PAGE = 30;

const SORTS = [
  { value: 'nombre', label: 'Nombre' },
  { value: 'alta', label: 'Fecha de alta' },
  { value: 'mensajes', label: 'Mensajes' },
  { value: 'temas', label: 'Temas' },
  { value: 'actividad', label: 'Última actividad' },
] as const;
type Sort = (typeof SORTS)[number]['value'];
type View = 'tabla' | 'tarjetas';

/** Estado del directorio; va en la dirección (?buscar=&orden=…) para poder enlazarlo. */
interface DirectoryState {
  buscar: string;
  rol: '' | 'admin' | 'member';
  grupo: string;
  orden: Sort;
  dir: 'asc' | 'desc';
  vista: View;
  pagina: number;
}

const DEFAULTS: DirectoryState = { buscar: '', rol: '', grupo: '', orden: 'nombre', dir: 'asc', vista: 'tabla', pagina: 1 };

function readState(): DirectoryState {
  const query = new URLSearchParams(window.location.search);
  const orden = SORTS.find((sort) => sort.value === query.get('orden'))?.value ?? DEFAULTS.orden;
  const rol = query.get('rol');
  return {
    buscar: (query.get('buscar') ?? '').slice(0, 64),
    rol: rol === 'admin' || rol === 'member' ? rol : '',
    grupo: query.get('grupo') ?? '',
    orden,
    dir: query.get('dir') === 'asc' || query.get('dir') === 'desc' ? (query.get('dir') as 'asc' | 'desc') : orden === 'nombre' ? 'asc' : 'desc',
    vista: query.get('vista') === 'tarjetas' ? 'tarjetas' : 'tabla',
    pagina: Math.max(1, Number(query.get('pagina')) || 1),
  };
}

function writeState(state: DirectoryState) {
  const query = new URLSearchParams();
  if (state.buscar) query.set('buscar', state.buscar);
  if (state.rol) query.set('rol', state.rol);
  if (state.grupo) query.set('grupo', state.grupo);
  if (state.orden !== DEFAULTS.orden) query.set('orden', state.orden);
  if (state.dir !== (state.orden === 'nombre' ? 'asc' : 'desc')) query.set('dir', state.dir);
  if (state.vista !== DEFAULTS.vista) query.set('vista', state.vista);
  if (state.pagina > 1) query.set('pagina', String(state.pagina));
  const search = query.toString();
  window.history.replaceState(window.history.state, '', `${window.location.pathname}${search ? `?${search}` : ''}`);
}

/**
 * Buscador. Si la plantilla se repinta al llegar los resultados, el campo se monta de nuevo: si se
 * estaba escribiendo hace un momento, recupera el foco con el cursor al final.
 */
function SearchInput({ value, onChange, refocus }: { value: string; onChange: (text: string) => void; refocus: () => boolean }) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const element = input.current;
    if (element && refocus() && document.activeElement !== element) {
      element.focus();
      element.setSelectionRange(element.value.length, element.value.length);
    }
    // Solo al montarse.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <input
      ref={input}
      className="directory-search"
      type="search"
      aria-label="Buscar por nombre"
      placeholder="Buscar por nombre…"
      value={value}
      maxLength={64}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

export default function MembersPage() {
  return <CommunityShell>{(session) => <Directory session={session} />}</CommunityShell>;
}

function Directory({ session }: { session: Session }) {
  const shortLinks = useShortLinks();
  const isAdmin = session.role === 'admin';
  const [state, setState] = useState<DirectoryState | undefined>();
  const [searchText, setSearchText] = useState('');
  const [result, setResult] = useState<{ members: DirectoryMember[]; total: number } | undefined>();
  const [fields, setFields] = useState<ProfileField[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  // Estado inicial desde la dirección; campos de perfil (los del miniperfil) y grupos (admins).
  useEffect(() => {
    const initial = readState();
    setState(initial);
    setSearchText(initial.buscar);
    void api<{ fields: ProfileField[] }>('/profile-fields').then((r) => {
      if (r.ok) setFields(r.data.fields.filter((field) => field.appliesTo === 'account' && field.showInMiniprofile));
    });
    if (isAdmin) void api<{ groups: Group[] }>('/groups').then((r) => r.ok && setGroups(r.data.groups));
  }, [isAdmin]);

  // La búsqueda se lanza al dejar de escribir (medio segundo).
  const firstSearch = useRef(true);
  useEffect(() => {
    if (firstSearch.current) {
      firstSearch.current = false;
      return;
    }
    const timer = window.setTimeout(() => setState((current) => (current && current.buscar !== searchText.trim() ? { ...current, buscar: searchText.trim(), pagina: 1 } : current)), 500);
    return () => window.clearTimeout(timer);
  }, [searchText]);

  useEffect(() => {
    if (!state) return;
    writeState(state);
    let cancelled = false;
    setBusy(true);
    const query = new URLSearchParams({ orden: state.orden, dir: state.dir, limit: String(PAGE), offset: String((state.pagina - 1) * PAGE) });
    if (state.buscar) query.set('buscar', state.buscar);
    if (state.rol) query.set('rol', state.rol);
    if (state.grupo && isAdmin) query.set('grupo', state.grupo);
    void api<{ members: DirectoryMember[]; total: number }>(`/directory?${query}`).then((r) => {
      if (cancelled) return;
      setBusy(false);
      if (!r.ok) return setError(r.message);
      setError(undefined);
      setResult(r.data);
    });
    return () => {
      cancelled = true;
    };
  }, [state, isAdmin]);

  /** Cuándo se escribió por última vez en el buscador (para devolverle el foco si se repinta). */
  const lastTyped = useRef(0);
  const change = (patch: Partial<DirectoryState>) => setState((current) => (current ? { ...current, pagina: 1, ...patch } : current));
  const totalPages = Math.max(1, Math.ceil((result?.total ?? 0) / PAGE));

  // Datos de la plantilla templates/miembros.html (los mismos que pinta el diseño original).
  const templateData = useMemo(() => {
    if (!state || !result) return {};
    return {
      miembros: result.members.map((member) => {
        const values = fields.filter((field) => member.fields[field.id]).map((field) => ({ nombre: field.name, valor: member.fields[field.id]! }));
        return {
          id: member.id,
          nombre: member.displayName,
          url: userHref(member.id),
          avatar_url: member.avatarUrl,
          avatar: componentSlot('avatar', { id: member.id }, true),
          es_admin: member.role === 'admin',
          rol: member.role === 'admin' ? 'administrador' : 'miembro',
          alta: member.joinedAt,
          temas: member.topics,
          mensajes: member.posts,
          ultimo_mensaje: member.lastPostAt ?? '',
          campos: values,
          campo: Object.fromEntries(values.map((value) => [value.nombre, value.valor])),
          grupos: member.groups?.map((group) => group.name) ?? [],
          es_yo: member.id === session.id,
          mensaje_privado_url: member.id === session.id ? '' : `/mensajes/nueva?para=${member.id}`,
        };
      }),
      total: result.total,
      campos_perfil: fields.map((field) => field.name),
      busqueda: state.buscar,
      orden: state.orden,
      dir: state.dir,
      rol_filtro: state.rol,
      vista: state.vista,
      pagina_actual: state.pagina,
      total_paginas: totalPages,
    };
  }, [state, result, fields, totalPages, session.id, shortLinks]);

  if (!state) return <p className="notice">Cargando…</p>;

  // Partes interactivas: las usan el diseño original y los {{ componentes.x }} de la plantilla.
  const searchBox = (
    <SearchInput
      value={searchText}
      onChange={(text) => {
        lastTyped.current = Date.now();
        setSearchText(text);
      }}
      refocus={() => Date.now() - lastTyped.current < 3000}
    />
  );
  const filters = (
    <span className="directory-filters">
      <select aria-label="Rol" value={state.rol} onChange={(e) => change({ rol: e.target.value as DirectoryState['rol'] })}>
        <option value="">Todos</option>
        <option value="admin">Administradores</option>
        <option value="member">Miembros</option>
      </select>
      {isAdmin && groups.length > 0 && (
        <select aria-label="Grupo" value={state.grupo} onChange={(e) => change({ grupo: e.target.value })}>
          <option value="">Cualquier grupo</option>
          {groups.map((group) => (
            <option key={group.id} value={group.id}>
              {group.name}
            </option>
          ))}
        </select>
      )}
    </span>
  );
  const sortControl = (
    <span className="directory-sort">
      <select aria-label="Ordenar por" value={state.orden} onChange={(e) => {
        const orden = e.target.value as Sort;
        change({ orden, dir: orden === 'nombre' ? 'asc' : 'desc' });
      }}>
        {SORTS.map((sort) => (
          <option key={sort.value} value={sort.value}>
            {sort.label}
          </option>
        ))}
      </select>
      <button type="button" className="secondary small" title="Cambiar el sentido" onClick={() => change({ dir: state.dir === 'asc' ? 'desc' : 'asc' })}>
        {state.dir === 'asc' ? '↑' : '↓'}
      </button>
    </span>
  );
  const viewToggle = (
    <span className="directory-view" role="group" aria-label="Vista">
      {(['tabla', 'tarjetas'] as const).map((view) => (
        <button key={view} type="button" className={state.vista === view ? 'small' : 'secondary small'} aria-pressed={state.vista === view} onClick={() => setState({ ...state, vista: view })}>
          {view === 'tabla' ? 'Tabla' : 'Tarjetas'}
        </button>
      ))}
    </span>
  );
  const pager = <Pager page={state.pagina} total={totalPages} busy={busy} onGo={(pagina) => setState({ ...state, pagina })} />;
  const avatarOf = (attrs: Record<string, string>) => {
    const member = result?.members.find((candidate) => candidate.id === attrs.id);
    return member ? <Avatar name={member.displayName} url={member.avatarUrl} size="sm" /> : null;
  };

  const members = result?.members ?? [];
  const fallback = (
    <>
      <p className="crumbs">
        <Link href="/">Inicio</Link>
        {' › Miembros'}
      </p>
      <h2 className="page-title">Miembros</h2>
      <div className="directory-bar">
        {searchBox}
        {filters}
        {sortControl}
        {viewToggle}
      </div>
      {result && <p className="muted">{result.total === 1 ? '1 miembro' : `${result.total} miembros`}</p>}
      {!result ? (
        <p className="notice">Cargando…</p>
      ) : members.length === 0 ? (
        <p className="notice">No hay nadie con esos filtros.</p>
      ) : state.vista === 'tarjetas' ? (
        <div className="member-cards">
          {members.map((member) => (
            <Link key={member.id} href={userHref(member.id)} className="card member-card plain">
              <Avatar name={member.displayName} url={member.avatarUrl} size="md" />
              <strong>{member.displayName}</strong>
              {member.role === 'admin' && <span className="badge active">administrador</span>}
              <small className="muted">
                {member.posts} {member.posts === 1 ? 'mensaje' : 'mensajes'} · {member.topics} {member.topics === 1 ? 'tema' : 'temas'}
              </small>
            </Link>
          ))}
        </div>
      ) : (
        <div className="table-wrap card">
          <table className="member-table">
            <thead>
              <tr>
                <th>Nombre</th>
                <th>Rol</th>
                {fields.map((field) => (
                  <th key={field.id}>{field.name}</th>
                ))}
                <th>Temas</th>
                <th>Mensajes</th>
                <th>Último mensaje</th>
                <th>Alta</th>
                {isAdmin && <th>Grupos</th>}
              </tr>
            </thead>
            <tbody>
              {members.map((member) => (
                <tr key={member.id}>
                  <td>
                    <Link href={userHref(member.id)} className="member-name">
                      <Avatar name={member.displayName} url={member.avatarUrl} size="sm" />
                      {member.displayName}
                    </Link>
                  </td>
                  <td>{member.role === 'admin' ? <span className="badge active">administrador</span> : 'miembro'}</td>
                  {fields.map((field) => (
                    <td key={field.id}>{member.fields[field.id] ?? ''}</td>
                  ))}
                  <td>{member.topics}</td>
                  <td>{member.posts}</td>
                  <td className="muted">{member.lastPostAt ? formatDate(member.lastPostAt) : '—'}</td>
                  <td className="muted">{formatDate(member.joinedAt)}</td>
                  {isAdmin && <td>{member.groups?.map((group) => group.name).join(', ')}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pager}
    </>
  );

  return (
    <>
      {error && <p className="error">{error}</p>}
      <TemplatePage
        name="miembros"
        data={templateData}
        components={{
          buscador: () => searchBox,
          filtros: () => filters,
          orden: () => sortControl,
          vista: () => viewToggle,
          paginacion: () => pager,
          avatar: avatarOf,
        }}
        fallback={fallback}
      />
    </>
  );
}
