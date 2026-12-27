'use client';

import Link from 'next/link';
import { Fragment, useEffect, useState, type DragEvent, type FormEvent } from 'react';
import { api, type Category, type Forum, type Group, type ModerationLogEntry, type ModerationSettings, type ModerationSummary, type Report } from '../lib/api';
import { formatDate } from '../lib/format';
import { userHref, useShortLinks } from '../lib/shortLinks';
import { refreshModerationSummary, useAdminTools, useShellCommunityName, type Session } from './CommunityShell';
import { ACTION_LABELS } from './moderation/ModerationPage';
import { Workspace, WsEmpty, WsLoading, WsPage } from './admin/Workspace';
import { EntityIcon, IconField } from './EntityIcon';

/** «hace 12 min», «hace 3 h», «ayer» o la fecha. */
function timeAgo(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '';
  const minutes = Math.round((Date.now() - then) / 60_000);
  if (minutes < 1) return 'ahora mismo';
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `hace ${hours} h`;
  if (hours < 48) return 'ayer';
  return formatDate(iso);
}

const KIND_LABELS: Record<Report['targetKind'], string> = { mensaje: 'Mensaje', perfil: 'Perfil', privado: 'Privado' };

/** Qué se reportó, en una línea. */
function reportTitle(report: Report): string {
  const who = report.reportedUserName ?? 'alguien';
  if (report.targetKind === 'perfil') return `Perfil de ${who}`;
  if (report.targetKind === 'privado') return `Mensaje privado de ${who}`;
  return report.topicTitle ? `Mensaje de ${who} en «${report.topicTitle}»` : `Mensaje de ${who} (ya borrado)`;
}

function reportLink(report: Report): string | undefined {
  if (report.targetKind === 'mensaje' && report.topicId && report.postId) return `/topics/${report.topicId}#post-${report.postId}`;
  if (report.targetKind === 'perfil' && report.reportedUserId) return userHref(report.reportedUserId);
  return undefined;
}

/** Público, privado (se lista pero no se entra) o secreto (solo quien tiene permiso lo ve). */
function visibilityOf(item: { access?: string; visibility?: string }): { label: string; tone: string } | undefined {
  if (!item.access && !item.visibility) return undefined;
  if (item.visibility === 'secret') return { label: 'Secreto', tone: 'rose' };
  if (item.access === 'private') return { label: 'Privado', tone: 'butter' };
  return { label: 'Público', tone: 'mint' };
}

/** Cola de moderación: los reportes abiertos más recientes, con botones para cerrarlos aquí mismo. */
function ModerationQueue({ open }: { open: number }) {
  const [reports, setReports] = useState<Report[] | undefined>();
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();
  useShortLinks();

  useEffect(() => {
    void Promise.all([
      api<{ reports: Report[] }>('/moderation/reports?estado=abierto&limit=5'),
      api<{ settings: Pick<ModerationSettings, 'reportReasons'> }>('/moderation/settings'),
    ]).then(([list, settings]) => {
      if (list.ok) setReports(list.data.reports);
      else setError(list.message);
      if (settings.ok) setLabels(Object.fromEntries(settings.data.settings.reportReasons.map((reason) => [reason.clave, reason.etiqueta])));
    });
  }, []);

  async function close(report: Report, status: 'resuelto' | 'descartado') {
    setBusy(report.id);
    setError(undefined);
    const result = await api(`/moderation/reports/${report.id}/close`, { method: 'POST', body: { status, note: '' } });
    setBusy(undefined);
    if (!result.ok) return setError(result.message);
    setReports((current) => current?.filter((item) => item.id !== report.id));
    refreshModerationSummary();
  }

  return (
    <section className="admin-panel admin-queue" aria-labelledby="admin-queue-title">
      <div className="admin-panel-head">
        <h2 id="admin-queue-title">
          Cola de moderación {open > 0 && <span className="admin-accent">· {open}</span>}
        </h2>
        <Link href="/moderacion" className="admin-quiet-link">
          Ver todo
        </Link>
      </div>
      {error && <p className="error admin-panel-note">{error}</p>}
      {!reports ? (
        !error && <p className="admin-panel-note muted">Cargando…</p>
      ) : reports.length === 0 ? (
        <p className="admin-panel-note muted">No hay reportes abiertos. Todo en calma.</p>
      ) : (
        <ul className="admin-queue-list">
          {reports.map((report) => {
            const link = reportLink(report);
            return (
              <li key={report.id}>
                <span className={`admin-pill tone-${report.targetKind === 'perfil' ? 'lavender' : report.targetKind === 'privado' ? 'butter' : 'rose'}`}>
                  {KIND_LABELS[report.targetKind]}
                </span>
                <div className="admin-queue-text">
                  {link ? <Link href={link}>{reportTitle(report)}</Link> : <strong>{reportTitle(report)}</strong>}
                  <small>
                    {labels[report.reason] ?? report.reason} · lo reportó {report.reporterName ?? 'alguien'} · {timeAgo(report.createdAt)}
                  </small>
                </div>
                <span className="admin-queue-actions">
                  <button type="button" className="small" disabled={busy === report.id} onClick={() => void close(report, 'resuelto')}>
                    Resolver
                  </button>
                  <button type="button" className="small secondary" disabled={busy === report.id} onClick={() => void close(report, 'descartado')}>
                    Descartar
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** Guías para administradores, en la raíz del repositorio (se abren en GitHub). */
const GUIDES_BASE = 'https://github.com/Blubur/InGoblinWe/blob/main/';
const GUIDES = [
  {
    file: 'Guía del administrador de un foro en Goblins.md',
    title: 'Guía del administrador',
    note: 'Primeros pasos, permisos, moderación y aspecto del foro',
  },
  {
    file: 'Guía para crear componentes y JSON en Goblins.md',
    title: 'Crear componentes y JSON',
    note: 'Plantillas, theme.json, variables.json y extensiones',
  },
];

function GuidesBlock() {
  return (
    <section className="admin-block" aria-labelledby="admin-guides-title">
      <h2 id="admin-guides-title">Guías</h2>
      <ul className="admin-groups admin-guides">
        {GUIDES.map((guide) => (
          <li key={guide.file}>
            <a href={GUIDES_BASE + encodeURIComponent(guide.file)} target="_blank" rel="noopener noreferrer">
              {guide.title}
            </a>
            <span className="admin-guide-note">{guide.note}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

interface Stat {
  label: string;
  value: string;
  note: string;
  tone: 'mint' | 'lavender' | 'rose' | 'butter';
}

/**
 * /admin: el Escritorio. Cifras, la cola de moderación (si modera algo), la estructura del foro,
 * el registro del equipo y los grupos. Cada bloque sale solo si quien mira puede verlo.
 */
/**
 * Editar una categoría o un foro desde la tabla de Estructura: nombre, icono y (en los foros)
 * descripción. PATCH /categories/:id o /forums/:id.
 */
function StructureEditor({
  kind,
  item,
  onSaved,
  onCancel,
}: {
  kind: 'categories' | 'forums';
  item: Category | Forum;
  onSaved: (updated: Category | Forum) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(item.name);
  const [description, setDescription] = useState('description' in item ? item.description : '');
  const [icon, setIcon] = useState(item.icon ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    const body: Record<string, string> = { name, icon };
    if (kind === 'forums') body.description = description;
    const result = await api<{ category?: Category; forum?: Forum }>(`/${kind}/${item.id}`, { method: 'PATCH', body });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    const updated = kind === 'forums' ? result.data.forum : result.data.category;
    if (updated) onSaved({ ...item, ...updated });
  }

  return (
    <form className="structure-editor" onSubmit={save}>
      <div className="ws-fields">
        <label>
          Nombre
          <input required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        {kind === 'forums' && (
          <label>
            Descripción
            <input maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} />
          </label>
        )}
      </div>
      <IconField value={icon} onChange={setIcon} />
      {error && <p className="error">{error}</p>}
      <div className="ws-actions">
        <button type="submit" disabled={busy || !name.trim()}>
          {busy ? 'Guardando…' : 'Guardar'}
        </button>
        <button type="button" className="secondary" onClick={onCancel}>
          Cancelar
        </button>
      </div>
    </form>
  );
}

type StructureItem = { kind: 'categories'; item: Category } | { kind: 'forums'; item: Forum };

/**
 * Orden de una fila de Estructura: un asa para arrastrarla y su número (1 = la primera), que se
 * puede escribir. Con el número también se ordena en el móvil y con el teclado.
 */
function OrderCell({
  name,
  index,
  count,
  disabled,
  onMove,
  onDragStart,
  onDragEnd,
}: {
  name: string;
  index: number;
  count: number;
  disabled: boolean;
  onMove: (to: number) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
}) {
  const [draft, setDraft] = useState(String(index + 1));
  useEffect(() => setDraft(String(index + 1)), [index]);

  function commit() {
    const wanted = Number.parseInt(draft, 10);
    const to = Number.isNaN(wanted) ? index : Math.min(count, Math.max(1, wanted)) - 1;
    setDraft(String(to + 1));
    if (to !== index) onMove(to);
  }

  return (
    <span className="structure-order">
      <span
        className="structure-grip"
        aria-hidden="true"
        title="Arrastra para cambiar el orden"
        draggable={!disabled && count > 1}
        onDragStart={(event: DragEvent<HTMLSpanElement>) => {
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('text/plain', name);
          const row = event.currentTarget.closest('tr');
          if (row) event.dataTransfer.setDragImage(row, 12, 12);
          onDragStart();
        }}
        onDragEnd={onDragEnd}
      >
        ⠿
      </span>
      <input
        type="number"
        min={1}
        max={count}
        value={draft}
        disabled={disabled || count < 2}
        aria-label={`Orden de «${name}»`}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit();
          else if (event.key === 'Escape') setDraft(String(index + 1));
        }}
      />
    </span>
  );
}

export function AdminDashboard({ session }: { session: Session }) {
  const tools = useAdminTools();
  const communityName = useShellCommunityName();
  const [summary, setSummary] = useState<ModerationSummary | undefined>();
  const [members, setMembers] = useState<number | undefined>();
  const [categories, setCategories] = useState<Category[]>([]);
  const [forums, setForums] = useState<Forum[]>([]);
  const [groups, setGroups] = useState<Group[] | undefined>();
  const [log, setLog] = useState<ModerationLogEntry[] | undefined>();
  const [loadedAt] = useState(() => new Date());
  const canGroups = Boolean(tools?.includes('groups.manage'));
  const canAccess = Boolean(tools?.includes('access.manage'));
  const canLibrary = Boolean(tools?.includes('customization.edit') || tools?.includes('extensions.manage'));
  const [libraryUpdates, setLibraryUpdates] = useState(0);
  // Categoría o foro que se está editando en la tabla de Estructura.
  const [editing, setEditing] = useState<string | undefined>();
  const [deleting, setDeleting] = useState<string | undefined>();
  const [structureError, setStructureError] = useState<string | undefined>();
  // Reordenar: lo que se arrastra, la fila sobre la que está y si se está guardando.
  const [dragging, setDragging] = useState<StructureItem | undefined>();
  const [dropTarget, setDropTarget] = useState<string | undefined>();
  const [ordering, setOrdering] = useState(false);
  const isAdmin = session.role === 'admin';

  useEffect(() => {
    document.title = 'Escritorio · Administración';
    void Promise.all([
      api<ModerationSummary>('/moderation/summary'),
      api<{ total: number }>('/directory?limit=1'),
      api<{ categories: Category[] }>('/categories'),
      api<{ forums: Forum[] }>('/forums'),
    ]).then(([mod, dir, cats, fors]) => {
      if (mod.ok) setSummary(mod.data);
      if (dir.ok) setMembers(dir.data.total);
      if (cats.ok) setCategories(cats.data.categories);
      if (fors.ok) setForums(fors.data.forums);
    });
  }, []);

  useEffect(() => {
    if (!canGroups) return;
    void api<{ groups: Group[] }>('/groups').then((result) => result.ok && setGroups(result.data.groups));
  }, [canGroups]);

  useEffect(() => {
    if (!canLibrary) return;
    void api<{ installs: { hasUpdate?: boolean }[] }>('/library/installed').then(
      (result) => result.ok && setLibraryUpdates(result.data.installs.filter((install) => install.hasUpdate).length),
    );
  }, [canLibrary]);

  useEffect(() => {
    if (!summary?.canManage) return;
    void api<{ entries: ModerationLogEntry[] }>('/moderation/log?limit=6').then((result) => result.ok && setLog(result.data.entries));
  }, [summary?.canManage]);

  // Mantener al día la cifra de reportes cuando se cierra uno desde la cola.
  useEffect(() => {
    const reload = () => void api<ModerationSummary>('/moderation/summary').then((result) => result.ok && setSummary(result.data));
    window.addEventListener('goblins:moderacion', reload);
    return () => window.removeEventListener('goblins:moderacion', reload);
  }, []);

  /**
   * Borra una categoría o un foro vacíos. Si tienen algo dentro, el servidor lo impide (409) y se
   * enseña su explicación.
   */
  async function removeItem(kind: 'categories' | 'forums', item: Category | Forum) {
    setStructureError(undefined);
    const what = kind === 'categories' ? 'la categoría' : 'el foro';
    if (!window.confirm(`¿Borrar ${what} «${item.name}»? Se borran también sus reglas de permiso. No se puede deshacer.`)) return;
    setDeleting(item.id);
    const result = await api(`/${kind}/${item.id}`, { method: 'DELETE' });
    setDeleting(undefined);
    if (!result.ok) return setStructureError(`No se ha borrado «${item.name}». ${result.message}`);
    if (kind === 'categories') setCategories((list) => list.filter((category) => category.id !== item.id));
    else setForums((list) => list.filter((forum) => forum.id !== item.id));
    if (editing === item.id) setEditing(undefined);
    window.dispatchEvent(new Event('goblins:estructura'));
  }

  /** Los que se ordenan entre sí: las categorías, o los foros de la misma categoría y el mismo foro padre. */
  function siblingsOf(entry: StructureItem): (Category | Forum)[] {
    const list: (Category | Forum)[] =
      entry.kind === 'categories'
        ? categories
        : forums.filter((forum) => forum.categoryId === entry.item.categoryId && forum.parentForumId === entry.item.parentForumId);
    return [...list].sort((a, b) => a.position - b.position);
  }

  /** Lleva una categoría o un foro al puesto `to` (desde 0) y guarda los puestos que cambian. */
  async function moveItem(entry: StructureItem, to: number) {
    const order = siblingsOf(entry).filter((sibling) => sibling.id !== entry.item.id);
    order.splice(to, 0, entry.item);
    const changed = order.map((item, position) => ({ item, position })).filter(({ item, position }) => item.position !== position);
    if (changed.length === 0) return;
    const positions = new Map(changed.map(({ item, position }) => [item.id, position]));
    const place = <T extends { id: string; position: number }>(list: T[]) =>
      list.map((item) => ({ ...item, position: positions.get(item.id) ?? item.position }));
    setStructureError(undefined);
    setOrdering(true);
    if (entry.kind === 'categories') setCategories(place);
    else setForums(place);
    for (const { item, position } of changed) {
      const result = await api(`/${entry.kind}/${item.id}`, { method: 'PATCH', body: { position } });
      if (result.ok) continue;
      setStructureError(`No se ha guardado el orden. ${result.message}`);
      // Se enseña el orden que de verdad ha quedado guardado.
      const [cats, fors] = await Promise.all([api<{ categories: Category[] }>('/categories'), api<{ forums: Forum[] }>('/forums')]);
      if (cats.ok) setCategories(cats.data.categories);
      if (fors.ok) setForums(fors.data.forums);
      break;
    }
    setOrdering(false);
    window.dispatchEvent(new Event('goblins:estructura'));
  }

  /** Fila de la tabla como destino: solo admite lo que se ordena con ella. */
  function dropProps(entry: StructureItem) {
    const to = dragging && dragging.kind === entry.kind ? siblingsOf(dragging).findIndex((sibling) => sibling.id === entry.item.id) : -1;
    if (!dragging || to < 0 || dragging.item.id === entry.item.id) return {};
    return {
      onDragOver: (event: DragEvent<HTMLTableRowElement>) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        setDropTarget(entry.item.id);
      },
      onDragLeave: () => setDropTarget((current) => (current === entry.item.id ? undefined : current)),
      onDrop: (event: DragEvent<HTMLTableRowElement>) => {
        event.preventDefault();
        setDragging(undefined);
        setDropTarget(undefined);
        void moveItem(dragging, to);
      },
    };
  }

  const rowClass = (id: string, base = '') =>
    [base, dropTarget === id ? 'structure-drop' : '', dragging?.item.id === id ? 'structure-dragging' : ''].filter(Boolean).join(' ') || undefined;

  /** Primera celda de cada fila: asa y número de orden (solo administradores). */
  function orderCell(entry: StructureItem) {
    if (!isAdmin) return null;
    const siblings = siblingsOf(entry);
    return (
      <td className="structure-order-cell">
        <OrderCell
          name={entry.item.name}
          index={siblings.findIndex((sibling) => sibling.id === entry.item.id)}
          count={siblings.length}
          disabled={ordering}
          onMove={(to) => void moveItem(entry, to)}
          onDragStart={() => setDragging(entry)}
          onDragEnd={() => {
            setDragging(undefined);
            setDropTarget(undefined);
          }}
        />
      </td>
    );
  }

  if (tools === undefined || !summary) {
    return (
      <Workspace title="Escritorio">
        <WsLoading />
      </Workspace>
    );
  }
  if (tools.length === 0 && !summary.canModerate) {
    return (
      <Workspace title="Escritorio">
        <WsPage>
          <WsEmpty title="No tienes ninguna herramienta de administración en esta comunidad" />
        </WsPage>
      </Workspace>
    );
  }

  const topics = forums.reduce((total, forum) => total + forum.topicCount, 0);
  const stats: Stat[] = [
    { label: 'Miembros', value: members === undefined ? '—' : String(members), note: 'en la comunidad', tone: 'mint' },
    { label: 'Temas', value: String(topics), note: `en ${forums.length} ${forums.length === 1 ? 'foro' : 'foros'}`, tone: 'lavender' },
  ];
  if (summary.canModerate) {
    stats.push({ label: 'Reportes', value: String(summary.openReports), note: 'por revisar', tone: 'rose' });
  }
  if (groups) stats.push({ label: 'Grupos', value: String(groups.length), note: 'en la comunidad', tone: 'butter' });
  else stats.push({ label: 'Categorías', value: String(categories.length), note: 'en el foro', tone: 'butter' });

  const sortedCategories = [...categories].sort((a, b) => a.position - b.position);
  const byPosition = (a: Forum, b: Forum) => a.position - b.position;
  /** Foros de una categoría en orden, cada subforo justo debajo de su foro. */
  const forumsOf = (categoryId: string): { forum: Forum; depth: number }[] => {
    const out: { forum: Forum; depth: number }[] = [];
    const walk = (parent: string | null, depth: number) => {
      forums
        .filter((forum) => forum.categoryId === categoryId && forum.parentForumId === parent)
        .sort(byPosition)
        .forEach((forum) => {
          out.push({ forum, depth });
          walk(forum.id, depth + 1);
        });
    };
    walk(null, 0);
    return out;
  };

  return (
    <Workspace
      title="Escritorio"
      extra={
        <span className="ws-chip" title="Cuándo se cargaron estas cifras">
          {communityName} · hoy, {loadedAt.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}
        </span>
      }
    >
    <WsPage>
    <div className="admin-dashboard">

      <div className="admin-stats">
        {stats.map((stat) => (
          <div key={stat.label} className={`admin-stat tone-${stat.tone}`}>
            <span className="admin-stat-label">{stat.label}</span>
            <strong>{stat.value}</strong>
            <span className="admin-stat-note">{stat.note}</span>
          </div>
        ))}
      </div>

      {libraryUpdates > 0 && (
        <p className="notice">
          {libraryUpdates === 1 ? 'Hay una versión nueva' : `Hay ${libraryUpdates} versiones nuevas`} de lo que tenéis instalado de la biblioteca.{' '}
          <Link href="/admin/biblioteca">Ver en la biblioteca</Link>
        </p>
      )}

      <GuidesBlock />

      {summary.canModerate && <ModerationQueue open={summary.openReports} />}

      <section className="admin-block" aria-labelledby="admin-structure-title">
        <div className="admin-block-head">
          <h2 id="admin-structure-title">Estructura</h2>
          {session.role === 'admin' && (
            <Link href="/" className="admin-accent-link">
              + Crear en la portada
            </Link>
          )}
        </div>
        {isAdmin && sortedCategories.length > 0 && (
          <p className="muted small-text">
            Para cambiar el orden, arrastra ⠿ o escribe el número. Los foros se ordenan dentro de su categoría, y los subforos dentro de su foro.
          </p>
        )}
        {structureError && (
          <p className="error" role="alert">
            {structureError}
          </p>
        )}
        {sortedCategories.length === 0 ? (
          <p className="muted">Todavía no hay categorías.</p>
        ) : (
          <div className="table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  {isAdmin && <th scope="col">Orden</th>}
                  <th scope="col">Foro</th>
                  <th scope="col">Visibilidad</th>
                  <th scope="col">Temas</th>
                  <th scope="col">
                    <span className="visually-hidden">Acciones</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {sortedCategories.map((category) => {
                  const catVisibility = visibilityOf(category);
                  return (
                    <Fragment key={category.id}>
                      <tr id={`categoria-${category.id}`} className={rowClass(category.id, 'admin-cat-row')} {...dropProps({ kind: 'categories', item: category })}>
                        {orderCell({ kind: 'categories', item: category })}
                        <th scope="colgroup" colSpan={isAdmin ? 3 : 4}>
                          <EntityIcon name={category.icon} className="category-icon" />
                          {category.name}
                          {catVisibility && catVisibility.label !== 'Público' && <span className={`admin-pill tone-${catVisibility.tone}`}>{catVisibility.label}</span>}
                        </th>
                        {isAdmin && (
                          <td className="actions">
                            <button type="button" className="ws-plain small" onClick={() => setEditing(editing === category.id ? undefined : category.id)}>
                              Editar
                            </button>
                            <button
                              type="button"
                              className="ws-plain small"
                              disabled={deleting === category.id}
                              aria-label={`Borrar «${category.name}»`}
                              onClick={() => void removeItem('categories', category)}
                            >
                              {deleting === category.id ? 'Borrando…' : 'Borrar'}
                            </button>
                          </td>
                        )}
                      </tr>
                      {editing === category.id && (
                        <tr>
                          <td colSpan={isAdmin ? 5 : 4}>
                            <StructureEditor
                              kind="categories"
                              item={category}
                              onCancel={() => setEditing(undefined)}
                              onSaved={(updated) => {
                                setCategories((list) => list.map((c) => (c.id === updated.id ? (updated as Category) : c)));
                                setEditing(undefined);
                              }}
                            />
                          </td>
                        </tr>
                      )}
                      {forumsOf(category.id).map(({ forum, depth }) => {
                        const visibility = visibilityOf(forum);
                        return (
                          <Fragment key={forum.id}>
                          <tr className={rowClass(forum.id)} {...dropProps({ kind: 'forums', item: forum })}>
                            {orderCell({ kind: 'forums', item: forum })}
                            <td style={{ paddingLeft: `${16 + depth * 20}px` }}>
                              <EntityIcon name={forum.icon} className="forum-icon" />
                              <span className="admin-forum-name">{forum.name}</span>
                              {forum.isLocked && <span className="muted"> · cerrado</span>}
                            </td>
                            <td>{visibility ? <span className={`admin-pill tone-${visibility.tone}`}>{visibility.label}</span> : <span className="muted">—</span>}</td>
                            <td>{forum.topicCount}</td>
                            <td className="actions">
                              <Link href={`/forums/${forum.id}`}>Abrir</Link>
                              {isAdmin && (
                                <button type="button" className="ws-plain small" onClick={() => setEditing(editing === forum.id ? undefined : forum.id)}>
                                  Editar
                                </button>
                              )}
                              {canAccess && <Link href="/admin/permissions">Permisos</Link>}
                              {isAdmin && (
                                <button
                                  type="button"
                                  className="ws-plain small"
                                  disabled={deleting === forum.id}
                                  aria-label={`Borrar «${forum.name}»`}
                                  onClick={() => void removeItem('forums', forum)}
                                >
                                  {deleting === forum.id ? 'Borrando…' : 'Borrar'}
                                </button>
                              )}
                            </td>
                          </tr>
                          {editing === forum.id && (
                            <tr>
                              <td colSpan={isAdmin ? 5 : 4}>
                                <StructureEditor
                                  kind="forums"
                                  item={forum}
                                  onCancel={() => setEditing(undefined)}
                                  onSaved={(updated) => {
                                    setForums((list) => list.map((f) => (f.id === updated.id ? (updated as Forum) : f)));
                                    setEditing(undefined);
                                  }}
                                />
                              </td>
                            </tr>
                          )}
                          </Fragment>
                        );
                      })}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {(log || groups) && (
        <div className="admin-two">
          {log && (
            <section className="admin-block" aria-labelledby="admin-log-title">
              <h2 id="admin-log-title">Registro del equipo</h2>
              {log.length === 0 ? (
                <p className="muted">Todavía no hay acciones de moderación.</p>
              ) : (
                <ul className="admin-log">
                  {log.map((entry) => (
                    <li key={entry.id}>
                      <strong>{entry.actorName ?? 'Automático'}</strong> {(ACTION_LABELS[entry.action] ?? entry.action).toLocaleLowerCase('es')}
                      {entry.targetUserName ? ` a ${entry.targetUserName}` : ''} <span className="muted">{timeAgo(entry.createdAt)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
          {groups && (
            <section className="admin-block" aria-labelledby="admin-groups-title">
              <h2 id="admin-groups-title">Grupos</h2>
              {groups.length === 0 ? (
                <p className="muted">
                  Aún no hay grupos. <Link href="/admin/groups">Crear uno</Link>
                </p>
              ) : (
                <ul className="admin-groups">
                  {groups.map((group) => (
                    <li key={group.id}>
                      <Link href="/admin/groups">
                        <EntityIcon name={group.icon} className="group-icon" />
                        {group.name}
                      </Link>
                      <span>{group.memberCount}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </div>
      )}
    </div>
    </WsPage>
    </Workspace>
  );
}
