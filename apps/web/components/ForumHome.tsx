'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { api, type Category, type Forum } from '../lib/api';
import { AccessSelect } from './AccessSelect';
import { StatCard } from './AppShell';
import { CommunityShell, type Session } from './CommunityShell';
import { componentSlot, TemplatePage, type TemplateComponents } from './CommunityCustomization';
import { EntityIcon, IconField } from './EntityIcon';

/** Portada del foro: categorías con sus foros y subforos. Los administradores pueden crearlos. */
export function ForumHome() {
  return <CommunityShell>{(session) => <Index session={session} />}</CommunityShell>;
}

function Index({ session }: { session: Session }) {
  const [categories, setCategories] = useState<Category[] | undefined>();
  const [forums, setForums] = useState<Forum[]>([]);
  const [error, setError] = useState<string | undefined>();
  const isAdmin = session.role === 'admin';

  const load = useCallback(async () => {
    const [cats, fors] = await Promise.all([
      api<{ categories: Category[] }>('/categories'),
      api<{ forums: Forum[] }>('/forums'),
    ]);
    if (!cats.ok) return setError(cats.message);
    if (!fors.ok) return setError(fors.message);
    setError(undefined);
    setCategories(cats.data.categories);
    setForums(fors.data.forums);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Datos de la plantilla templates/portada.html (mismos que pinta el diseño original).
  const templateData = useMemo(() => {
    if (!categories) return {};
    const forumView = (forum: Forum): Record<string, unknown> => ({
      id: forum.id,
      nombre: forum.name,
      descripcion: forum.description,
      icono: forum.icon ?? '',
      url: forum.accessible ? `/forums/${forum.id}` : '',
      accesible: forum.accessible,
      bloqueado: forum.isLocked,
      temas: forum.topicCount,
      acceso: isAdmin && forum.access ? componentSlot('acceso', { tipo: 'forums', id: forum.id }) : null,
      subforos: forums.filter((child) => child.parentForumId === forum.id).map(forumView),
    });
    return {
      categorias: categories.map((category) => ({
        id: category.id,
        nombre: category.name,
        icono: category.icon ?? '',
        acceso: isAdmin && category.access ? componentSlot('acceso', { tipo: 'categories', id: category.id }) : null,
        foros: forums.filter((forum) => forum.categoryId === category.id && forum.parentForumId === null).map(forumView),
      })),
      foros: forums.map(forumView),
      estadisticas: { temas: forums.reduce((sum, forum) => sum + forum.topicCount, 0), foros: forums.length },
    };
  }, [categories, forums, isAdmin]);

  const components: TemplateComponents = {
    administracion: () => (isAdmin && categories ? <AdminForms categories={categories} forums={forums} onChanged={load} /> : null),
    acceso: ({ tipo, id }) => {
      const item = tipo === 'categories' ? categories?.find((c) => c.id === id) : forums.find((f) => f.id === id);
      if (!isAdmin || !item?.access || !item.visibility) return null;
      return (
        <AccessSelect
          kind={tipo === 'categories' ? 'categories' : 'forums'}
          id={item.id}
          access={item.access}
          visibility={item.visibility}
          onSaved={() => void load()}
        />
      );
    },
  };

  if (error) return <p className="error">{error}</p>;
  if (!categories) return <p className="notice">Cargando…</p>;

  return <TemplatePage name="portada" data={templateData} components={components} fallback={<IndexDefault session={session} categories={categories} forums={forums} load={load} />} />;
}

/** Portada con el diseño de Goblins (sin plantilla publicada, o si la plantilla falla). */
function IndexDefault({
  session,
  categories,
  forums,
  load,
}: {
  session: Session;
  categories: Category[];
  forums: Forum[];
  load: () => Promise<void>;
}) {
  const isAdmin = session.role === 'admin';
  const topicTotal = forums.reduce((sum, forum) => sum + forum.topicCount, 0);

  return (
    <>
      <h1 className="hero-title">Hola, {session.displayName}</h1>
      <p className="subtitle">Esto es lo que hay hoy sobre la mesa.</p>
      <div className="stats-row">
        <StatCard label="Categorías" value={categories.length} note="para organizarlo todo" tone="lilac" />
        <StatCard label="Foros" value={forums.length} note="para charlar" tone="orchid" />
        <StatCard label="Temas" value={topicTotal} note="conversaciones" tone="periwinkle" />
      </div>

      {categories.length === 0 && (
        <p className="notice">
          {isAdmin ? 'Todavía no hay nada. Crea la primera categoría aquí abajo.' : 'Este foro aún está vacío.'}
        </p>
      )}

      {categories.map((category) => {
        const top = forums.filter((forum) => forum.categoryId === category.id && forum.parentForumId === null);
        return (
          <section key={category.id} className="category">
            <h2>
              <span className="hl">
                <EntityIcon name={category.icon} className="category-icon" />
                {category.name}
              </span>
              {isAdmin && category.access && category.visibility && (
                <>
                  {' '}
                  <AccessSelect
                    kind="categories"
                    id={category.id}
                    access={category.access}
                    visibility={category.visibility}
                    onSaved={() => void load()}
                  />
                </>
              )}
            </h2>
            <div className="card forum-card">
              {top.length === 0 ? (
                <p className="notice">Sin foros todavía.</p>
              ) : (
                <ul className="forum-list">
                  {top.map((forum) => (
                    <ForumRow key={forum.id} forum={forum} all={forums} depth={0} admin={isAdmin} onChanged={load} />
                  ))}
                </ul>
              )}
            </div>
          </section>
        );
      })}

      {isAdmin && <AdminForms categories={categories} forums={forums} onChanged={load} />}
    </>
  );
}

function ForumRow({
  forum,
  all,
  depth,
  admin,
  onChanged,
}: {
  forum: Forum;
  all: Forum[];
  depth: number;
  admin: boolean;
  onChanged: () => Promise<void>;
}) {
  const children = all.filter((other) => other.parentForumId === forum.id);
  return (
    <li>
      <div className="forum-row" style={{ paddingLeft: depth * 20 }}>
        <div>
          <EntityIcon name={forum.icon} className="forum-icon" />
          {forum.accessible ? <Link href={`/forums/${forum.id}`}>{forum.name}</Link> : <span>{forum.name}</span>}
          {!forum.accessible && <span className="badge neutral">privado</span>}
          {forum.isLocked && <span className="badge suspended">bloqueado</span>}
          {forum.description && <p className="muted">{forum.description}</p>}
          {admin && forum.access && forum.visibility && (
            <p>
              <AccessSelect
                kind="forums"
                id={forum.id}
                access={forum.access}
                visibility={forum.visibility}
                onSaved={() => void onChanged()}
              />
            </p>
          )}
        </div>
        <span className="muted count">
          {forum.topicCount} {forum.topicCount === 1 ? 'tema' : 'temas'}
        </span>
      </div>
      {children.length > 0 && (
        <ul className="forum-list">
          {children.map((child) => (
            <ForumRow key={child.id} forum={child} all={all} depth={depth + 1} admin={admin} onChanged={onChanged} />
          ))}
        </ul>
      )}
    </li>
  );
}

function AdminForms({
  categories,
  forums,
  onChanged,
}: {
  categories: Category[];
  forums: Forum[];
  onChanged: () => Promise<void>;
}) {
  const [categoryName, setCategoryName] = useState('');
  const [categoryIcon, setCategoryIcon] = useState('');
  const [forumIcon, setForumIcon] = useState('');
  const [categoryError, setCategoryError] = useState<string | undefined>();

  const [categoryId, setCategoryId] = useState('');
  const [parentId, setParentId] = useState('');
  const [forumName, setForumName] = useState('');
  const [description, setDescription] = useState('');
  const [forumError, setForumError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  // Si la categoría elegida ya no existe (o no se eligió ninguna), se usa la primera.
  const selected = categories.some((c) => c.id === categoryId) ? categoryId : (categories[0]?.id ?? '');
  const parents = forums.filter((forum) => forum.categoryId === selected && forum.accessible);

  /** Lo nuevo va al final de su lista. */
  const nextPosition = (siblings: { position: number }[]) => siblings.reduce((next, item) => Math.max(next, item.position + 1), 0);

  async function createCategory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setCategoryError(undefined);
    const result = await api('/categories', {
      method: 'POST',
      body: { name: categoryName, position: nextPosition(categories), ...(categoryIcon ? { icon: categoryIcon } : {}) },
    });
    setBusy(false);
    if (!result.ok) return setCategoryError(result.message);
    setCategoryName('');
    setCategoryIcon('');
    await onChanged();
  }

  async function createForum(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setForumError(undefined);
    const parent = parents.some((forum) => forum.id === parentId) ? parentId : null;
    const siblings = forums.filter((forum) => forum.categoryId === selected && forum.parentForumId === parent);
    const body: Record<string, string | number> = { categoryId: selected, name: forumName, position: nextPosition(siblings) };
    if (parent) body.parentForumId = parent;
    if (description.trim()) body.description = description;
    if (forumIcon) body.icon = forumIcon;
    const result = await api('/forums', { method: 'POST', body });
    setBusy(false);
    if (!result.ok) return setForumError(result.message);
    setForumName('');
    setDescription('');
    setForumIcon('');
    setParentId('');
    await onChanged();
  }

  return (
    <>
      <h2>Administración</h2>
      <form className="card form" onSubmit={createCategory}>
        <label>
          Nueva categoría
          <input required maxLength={100} value={categoryName} onChange={(e) => setCategoryName(e.target.value)} />
        </label>
        <IconField value={categoryIcon} onChange={setCategoryIcon} label="Icono (opcional)" />
        {categoryError && <p className="error">{categoryError}</p>}
        <button type="submit" disabled={busy}>
          Crear categoría
        </button>
      </form>

      {categories.length > 0 && (
        <form className="card form" onSubmit={createForum} style={{ marginTop: 16 }}>
          <label>
            Categoría
            <select value={selected} onChange={(e) => setCategoryId(e.target.value)}>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Dentro del foro <span className="muted">(opcional, para crear un subforo)</span>
            <select value={parentId} onChange={(e) => setParentId(e.target.value)}>
              <option value="">— ninguno, foro de primer nivel —</option>
              {parents.map((forum) => (
                <option key={forum.id} value={forum.id}>
                  {forum.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Nombre del foro
            <input required maxLength={100} value={forumName} onChange={(e) => setForumName(e.target.value)} />
          </label>
          <label>
            Descripción <span className="muted">(opcional)</span>
            <input maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} />
          </label>
          <IconField value={forumIcon} onChange={setForumIcon} label="Icono (opcional)" />
          {forumError && <p className="error">{forumError}</p>}
          <button type="submit" disabled={busy}>
            Crear foro
          </button>
        </form>
      )}
    </>
  );
}
