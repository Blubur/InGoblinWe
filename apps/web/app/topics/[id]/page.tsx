'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { AccessSelect } from '../../../components/AccessSelect';
import { Avatar } from '../../../components/Avatar';
import { PostBody } from '../../../components/PostBody';
import { CopyLink } from '../../../components/CopyLink';
import { PostEditor } from '../../../components/PostEditor';
import { quoteHtml } from '../../../lib/quote';
import { Pager } from '../../../components/Pager';
import { DraftNotice, useDraft } from '../../../components/useDraft';
import { PostHistory } from '../../../components/PostHistory';
import { TopicModeration } from '../../../components/TopicModeration';
import { PrefixBadge, prefixBadgeHtml } from '../../../components/PrefixBadge';
import { componentSlot, TemplatePage, type TemplateComponents } from '../../../components/CommunityCustomization';
import { TrustedHtml } from '../../../lib/templates';
import { PollView } from '../../../components/PollView';
import { DiceRolls } from '../../../components/DiceRolls';
import { ReportButton } from '../../../components/moderation/ReportButton';
import { DiceRollInput, rollsPayload, type RollRequest } from '../../../components/DiceRollInput';
import { CharacterPicker } from '../../../components/CharacterPicker';
import { Miniprofile } from '../../../components/Miniprofile';
import type { Miniprofiles, ProfileField } from '../../../lib/api';
import type { TopicPrefix } from '../../../lib/api';
import { CommunityShell, type Session } from '../../../components/CommunityShell';
import { api, type DeletePostResult, type Forum, type Post, type Topic } from '../../../lib/api';
import { authorLabel, formatDate } from '../../../lib/format';
import { userHref, characterHref, useShortLinks } from '../../../lib/shortLinks';

const PAGE = 20;

export default function TopicPage() {
  const { id } = useParams<{ id: string }>();
  return <CommunityShell>{(session) => <TopicThread topicId={id} session={session} />}</CommunityShell>;
}

function TopicThread({ topicId, session }: { topicId: string; session: Session }) {
  const router = useRouter();
  const shortLinks = useShortLinks();
  const [topic, setTopic] = useState<Topic | undefined>();
  const [forums, setForums] = useState<Forum[]>([]);
  const [posts, setPosts] = useState<Post[]>([]);
  const [profiles, setProfiles] = useState<Miniprofiles | undefined>();
  const [fields, setFields] = useState<ProfileField[]>([]);
  useEffect(() => {
    void api<{ fields: ProfileField[] }>('/profile-fields').then((result) => {
      if (result.ok) setFields(result.data.fields);
    });
  }, []);
  const [page, setPage] = useState(1);
  const [error, setError] = useState<string | undefined>();
  const [loadingPage, setLoadingPage] = useState(false);
  /** Mensaje que abre el tema (aunque se esté en otra página): borrarlo borra el tema entero. */
  const [firstPost, setFirstPost] = useState<Post | undefined>();

  const [body, setBody] = useState('');
  const [characterId, setCharacterId] = useState('');
  const [rolls, setRolls] = useState<RollRequest[]>([]);
  const replyForm = useRef<HTMLFormElement>(null);
  const [formError, setFormError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const draft = useDraft(`reply:${topicId}`, body, setBody);

  /** Carga una página de mensajes, la marca como leída y deja la URL con ?pagina= y el #post- si lo hay. */
  const loadPage = useCallback(
    async (number: number, hash = '') => {
      setLoadingPage(true);
      const result = await api<{ posts: Post[]; profiles?: Miniprofiles }>(
        `/topics/${topicId}/posts?limit=${PAGE}&offset=${(number - 1) * PAGE}`,
      );
      setLoadingPage(false);
      if (!result.ok) return setError(result.message);
      setPosts(result.data.posts);
      setProfiles(result.data.profiles);
      setPage(number);
      if (number === 1) setFirstPost(result.data.posts.find((post) => post.isFirst));
      else {
        void api<{ posts: Post[] }>(`/topics/${topicId}/posts?limit=1&offset=0`).then((first) => {
          if (first.ok) setFirstPost(first.data.posts.find((post) => post.isFirst));
        });
      }
      const url = `/topics/${topicId}${number > 1 ? `?pagina=${number}` : ''}${hash}`;
      if (`${window.location.pathname}${window.location.search}${window.location.hash}` !== url) {
        window.history.replaceState(window.history.state, '', url);
      }
      const last = result.data.posts[result.data.posts.length - 1];
      if (last) void api(`/topics/${topicId}/read`, { method: 'POST', body: { postId: last.id } });
      // Baja hasta el mensaje del enlace, o al principio de la página.
      window.requestAnimationFrame(() => {
        const target = hash ? document.getElementById(hash.slice(1)) : null;
        if (target) target.scrollIntoView({ block: 'start' });
        else if (number > 1 || hash) window.scrollTo({ top: 0 });
      });
    },
    [topicId],
  );

  /** Página en la que está un mensaje (según cuántos tiene delante). */
  async function pageOfPost(postId: string): Promise<number | null> {
    const position = await api<{ topicId: string; index: number }>(`/posts/${postId}/position`);
    if (!position.ok || position.data.topicId !== topicId) return null;
    return Math.floor(position.data.index / PAGE) + 1;
  }

  // Al entrar: el mensaje del enlace (#post-<id>), el primero sin leer (?primer-no-leido), la
  // página pedida (?pagina=N) o la primera.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [t, list] = await Promise.all([api<{ topic: Topic }>(`/topics/${topicId}`), api<{ forums: Forum[] }>('/forums')]);
      if (cancelled) return;
      if (!t.ok) return setError(t.message);
      setTopic(t.data.topic);
      if (list.ok) setForums(list.data.forums);
      const params = new URLSearchParams(window.location.search);
      let hash = window.location.hash.startsWith('#post-') ? window.location.hash : '';
      if (!hash && params.has('primer-no-leido') && t.data.topic.firstUnreadPostId) {
        hash = `#post-${t.data.topic.firstUnreadPostId}`;
      }
      let number = Math.max(1, Number.parseInt(params.get('pagina') ?? '1', 10) || 1);
      if (hash) number = (await pageOfPost(hash.slice('#post-'.length))) ?? number;
      if (!cancelled) await loadPage(number, hash);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topicId, loadPage]);

  const postCount = topic?.postCount ?? (topic ? topic.replyCount + 1 : 0);
  const totalPages = Math.max(1, Math.ceil(postCount / PAGE));

  async function reply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setFormError(undefined);
    const result = await api<{ post: Post }>(`/topics/${topicId}/posts`, {
      method: 'POST',
      body: { body, characterId: characterId || undefined, rolls: rollsPayload(rolls) },
    });
    setBusy(false);
    if (!result.ok) return setFormError(result.message);
    draft.clear();
    setBody('');
    setRolls([]);
    const newCount = postCount + 1;
    setTopic((current) =>
      current ? { ...current, replyCount: current.replyCount + 1, postCount: newCount } : current,
    );
    // Se va a la última página, al mensaje recién publicado.
    await loadPage(Math.ceil(newCount / PAGE), `#post-${result.data.post.id}`);
  }

  const [splitting, setSplitting] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);

  async function toggleSubscription() {
    if (!topic) return;
    const subscribed = !topic.subscribed;
    const result = await api(`/topics/${topicId}/subscription`, { method: 'PUT', body: { subscribed } });
    if (result.ok) setTopic((current) => (current ? { ...current, subscribed } : current));
  }

  const [modBusy, setModBusy] = useState(false);
  const [modError, setModError] = useState<string | undefined>();

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [prefixDraft, setPrefixDraft] = useState('');
  const [prefixes, setPrefixes] = useState<TopicPrefix[]>([]);
  useEffect(() => {
    void api<{ prefixes: TopicPrefix[] }>('/prefixes').then((result) => {
      if (result.ok) setPrefixes(result.data.prefixes);
    });
  }, []);

  async function saveTitle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setModBusy(true);
    setModError(undefined);
    const result = await api<{ topic: Topic }>(`/topics/${topicId}`, {
      method: 'PATCH',
      body: { title: titleDraft, prefixId: prefixDraft || null },
    });
    setModBusy(false);
    if (!result.ok) return setModError(result.message);
    setTopic((current) => ({ ...current, ...result.data.topic }));
    setEditingTitle(false);
  }

  /** Fijar/desfijar o cerrar/reabrir. Después se recargan los mensajes: cerrar cambia quién puede editar o borrar. */
  async function moderate(changes: { isPinned?: boolean; isLocked?: boolean }) {
    setModBusy(true);
    setModError(undefined);
    const result = await api<{ topic: Topic }>(`/topics/${topicId}`, { method: 'PATCH', body: changes });
    if (!result.ok) {
      setModBusy(false);
      return setModError(result.message);
    }
    setTopic((current) => ({ ...current, ...result.data.topic }));
    if (changes.isLocked !== undefined) await loadPage(page);
    setModBusy(false);
  }

  /** Borra el tema entero (con su primer mensaje, que es como lo hace la API) y vuelve al foro. */
  async function removeTopic() {
    if (!topic || !firstPost) return;
    const replies = topic.replyCount === 0 ? '' : topic.replyCount === 1 ? ' con su respuesta' : ` con sus ${topic.replyCount} respuestas`;
    if (!window.confirm(`¿Borrar el tema «${topic.title}»${replies}? No se puede deshacer.`)) return;
    setModBusy(true);
    setModError(undefined);
    const result = await api<DeletePostResult>(`/posts/${firstPost.id}`, { method: 'DELETE' });
    setModBusy(false);
    if (!result.ok) return setModError(`No se ha borrado el tema. ${result.message}`);
    if (result.data.deleted === 'topic') return router.push(`/forums/${result.data.forumId}`);
    await loadPage(1);
  }

  const [postUi, setPostUi] = useState<Record<string, PostUi>>({});
  const uiOf = (postId: string): PostUi => postUi[postId] ?? NO_UI;
  const patchUi: PatchUi = useCallback(
    (postId, patch) => setPostUi((current) => ({ ...current, [postId]: { ...(current[postId] ?? NO_UI), ...patch } })),
    [],
  );

  const forum = topic ? forums.find((candidate) => candidate.id === topic.forumId) : undefined;
  const trail: Forum[] = [];
  for (let current = forum; current; current = forums.find((f) => f.id === current!.parentForumId)) {
    trail.unshift(current);
    if (trail.length > 20) break;
  }
  const trailKey = trail.map((f) => `${f.id}:${f.name}`).join('|');

  // Datos de las plantillas templates/tema.html y mensaje.html (los mismos que pinta el diseño
  // original). Nada de lo que cambia al editar un mensaje entra aquí: así la plantilla no se
  // vuelve a pintar (ni se reinician los editores) mientras se escribe.
  const templateData = useMemo(() => {
    if (!topic) return {};
    return {
      tema: {
        id: topic.id,
        titulo: topic.title,
        url: `/topics/${topic.id}`,
        prefijo: topic.prefixName ?? '',
        prefijo_html: new TrustedHtml(prefixBadgeHtml(topic.prefixName, topic.prefixColor)),
        fijado: topic.isPinned,
        cerrado: topic.isLocked,
        seguido: Boolean(topic.subscribed),
        mensajes: postCount,
        respuestas: topic.replyCount,
      },
      foro: forum ? { nombre: forum.name, url: `/forums/${forum.id}` } : { nombre: '', url: '/' },
      migas: trail.map((step) => ({ nombre: step.name, url: `/forums/${step.id}` })),
      pagina_actual: page,
      total_paginas: totalPages,
      mensajes: posts.map((post) => {
        const account = post.authorId ? profiles?.users[post.authorId] : undefined;
        return {
          id: post.id,
          url: `/topics/${post.topicId}#post-${post.id}`,
          fecha: post.createdAt,
          fecha_edicion: post.editedAt ?? '',
          firma: post.signature,
          borrado: Boolean(post.deletedAt),
          oculto: Boolean(post.hiddenAt),
          es_primero: post.isFirst,
          autor: post.characterName ?? authorLabel(post.authorName),
          cuenta: authorLabel(post.authorName),
          personaje: post.characterName ?? '',
          autor_url: post.characterId ? characterHref(post.characterId) : post.authorId ? userHref(post.authorId) : '',
          cuenta_url: post.authorId ? userHref(post.authorId) : '',
          avatar_url: post.characterId ? post.characterAvatarUrl : post.authorAvatarUrl,
          tiradas: (post.rolls ?? []).map((roll) => ({
            notacion: roll.notation,
            motivo: roll.reason,
            total: roll.total,
            detalle: roll.detail,
            terminos: roll.result.terminos,
            fecha: roll.createdAt,
          })),
          mensajes_autor: account?.posts ?? 0,
          temas_autor: account?.topics ?? 0,
          rango_autor: account?.rank ?? '',
          miniperfil: componentSlot('miniperfil', { id: post.id }),
          seleccionar: splitting && !post.isFirst ? componentSlot('seleccionar', { id: post.id }) : null,
          editado: post.editedAt ? componentSlot('editado', { id: post.id }, true) : null,
          enlace: componentSlot('enlace', { id: post.id }, true),
          historial: componentSlot('historial', { id: post.id }),
          cuerpo: componentSlot('cuerpo', { id: post.id }),
          acciones: componentSlot('acciones', { id: post.id }),
          avatar: componentSlot('avatar', { id: post.id }, true),
        };
      }),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topic, posts, profiles, page, totalPages, postCount, splitting, trailKey, shortLinks]);

  if (error) {
    return (
      <>
        <p className="crumbs">
          <Link href="/">Inicio</Link>
        </p>
        <p className="error">{error}</p>
      </>
    );
  }
  if (!topic) return <p className="notice">Cargando…</p>;

  const canWrite = !topic.isLocked && !forum?.isLocked && topic.canReply !== false;

  /** Añade el mensaje citado al final de la respuesta y lleva hasta el formulario. */
  function quote(post: Post) {
    setBody((current) => current + quoteHtml(post));
    replyForm.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // ---------- Piezas (las usan el diseño original y los componentes de las plantillas) ----------

  const titlePart: ReactNode = editingTitle ? (
    <form className="form title-form" onSubmit={saveTitle}>
      {prefixes.length > 0 && (
        <label>
          Prefijo
          <select value={prefixDraft} onChange={(e) => setPrefixDraft(e.target.value)}>
            <option value="">— ninguno —</option>
            {prefixes.map((prefix) => (
              <option key={prefix.id} value={prefix.id}>
                {prefix.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        Título
        <input required maxLength={200} value={titleDraft} onChange={(e) => setTitleDraft(e.target.value)} />
      </label>
      {modError && <p className="error">{modError}</p>}
      <div className="row-actions">
        <button type="submit" className="small" disabled={modBusy}>
          {modBusy ? 'Guardando…' : 'Guardar título'}
        </button>
        <button
          type="button"
          className="secondary small"
          disabled={modBusy}
          onClick={() => {
            setEditingTitle(false);
            setModError(undefined);
          }}
        >
          Cancelar
        </button>
      </div>
    </form>
  ) : (
    <h2 className="page-title">
      <PrefixBadge name={topic.prefixName ?? null} color={topic.prefixColor ?? null} />
      {topic.title}
      {topic.isPinned && <span className="badge active">fijado</span>}
      {topic.isLocked && <span className="badge suspended">cerrado</span>}
      <CopyLink path={`/topics/${topic.id}`} label="Copiar el enlace del tema" />
    </h2>
  );

  const moderationPart: ReactNode =
    (topic.canLock || topic.canEditTitle || firstPost?.canDelete) && !editingTitle ? (
      <div className="row-actions">
        {topic.canEditTitle && (
          <button
            type="button"
            className="secondary small"
            disabled={modBusy}
            onClick={() => {
              setTitleDraft(topic.title);
              setPrefixDraft(topic.prefixId ?? '');
              setModError(undefined);
              setEditingTitle(true);
            }}
          >
            Editar título y prefijo
          </button>
        )}
        {topic.canLock && (
          <>
            <button type="button" className="secondary small" disabled={modBusy} onClick={() => moderate({ isPinned: !topic.isPinned })}>
              {topic.isPinned ? 'Desfijar' : 'Fijar'}
            </button>
            <button type="button" className="secondary small" disabled={modBusy} onClick={() => moderate({ isLocked: !topic.isLocked })}>
              {topic.isLocked ? 'Reabrir tema' : 'Cerrar tema'}
            </button>
          </>
        )}
        {firstPost?.canDelete && (
          <button type="button" className="secondary small" disabled={modBusy} onClick={() => void removeTopic()}>
            Borrar tema
          </button>
        )}
        {modError && <span className="error">{modError}</span>}
      </div>
    ) : null;

  const followPart: ReactNode = (
    <div className="row-actions">
      <button type="button" className="secondary small" onClick={toggleSubscription} title="Recibir avisos de las respuestas">
        {topic.subscribed ? 'Dejar de seguir' : 'Seguir el tema'}
      </button>
      {topic.canModerate && (
        <TopicModeration
          topic={topic}
          forums={forums}
          selected={selected}
          splitting={splitting}
          onSplittingChange={(on) => {
            setSplitting(on);
            setSelected([]);
          }}
          onMoved={(moved) => setTopic((current) => (current ? { ...current, forumId: moved.forumId } : current))}
          onSplit={(created) => router.push(`/topics/${created.id}`)}
          onMerged={(target) => router.push(`/topics/${target.id}`)}
        />
      )}
    </div>
  );

  const accessPart: ReactNode =
    session.role === 'admin' && topic.access && topic.visibility ? (
      <p>
        <AccessSelect
          kind="topics"
          id={topic.id}
          access={topic.access}
          visibility={topic.visibility}
          onSaved={(access, visibility) => setTopic((current) => (current ? { ...current, access, visibility } : current))}
        />
      </p>
    ) : null;

  const pager: ReactNode = <Pager page={page} total={totalPages} busy={loadingPage} onGo={(n) => void loadPage(n)} />;

  const replyPart: ReactNode =
    topic.isLocked || forum?.isLocked ? (
      <p className="notice">Este tema está cerrado: no admite respuestas.</p>
    ) : topic.canReply === false ? (
      <p className="notice">No tienes permiso para responder en este tema.</p>
    ) : (
      <form ref={replyForm} className="card form" onSubmit={reply}>
        <div className="field">
          <span>Mensaje</span>
          <PostEditor value={body} onChange={setBody} disabled={busy} />
        </div>
        <DraftNotice draft={draft} />
        <CharacterPicker accountName={session.displayName} value={characterId} onChange={setCharacterId} />
        <DiceRollInput value={rolls} onChange={setRolls} disabled={busy} />
        {formError && <p className="error">{formError}</p>}
        <button type="submit" disabled={busy}>
          {busy ? 'Publicando…' : 'Responder'}
        </button>
      </form>
    );

  const canSeeHistory = (post: Post) => post.authorId === session.id || Boolean(post.canDelete) || Boolean(topic.canLock);
  const toggleSelected = (postId: string) =>
    setSelected((current) => (current.includes(postId) ? current.filter((id) => id !== postId) : [...current, postId]));
  const onPostChanged = (updated: Post) => setPosts((current) => current.map((p) => (p.id === updated.id ? updated : p)));
  const onTopicDeleted = (forumId: string) => router.push(`/forums/${forumId}`);
  const miniprofileOf = (post: Post) => <Miniprofile post={post} profiles={profiles} fields={fields} isMine={post.authorId === session.id} />;

  // Componentes de las plantillas: los del tema, y los de cada mensaje (por su id).
  const postById = (attrs: Record<string, string>) => posts.find((p) => p.id === attrs.id);
  const components: TemplateComponents = {
    titulo: () => titlePart,
    moderacion: () => moderationPart,
    seguir: () => followPart,
    acceso: () => accessPart,
    encuesta: () => <PollView topicId={topic.id} />,
    paginacion: () => pager,
    responder: () => replyPart,
    miniperfil: (attrs) => {
      const post = postById(attrs);
      return post ? miniprofileOf(post) : null;
    },
    seleccionar: (attrs) => {
      const post = postById(attrs);
      return post && splitting && !post.isFirst ? (
        <SplitPickPart checked={selected.includes(post.id)} onToggle={() => toggleSelected(post.id)} />
      ) : null;
    },
    editado: (attrs) => {
      const post = postById(attrs);
      return post ? <PostEditedPart post={post} canSeeHistory={canSeeHistory(post)} ui={uiOf(post.id)} patchUi={patchUi} /> : null;
    },
    enlace: (attrs) => {
      const post = postById(attrs);
      return post ? <CopyLink path={`/topics/${post.topicId}#post-${post.id}`} label="Copiar el enlace del mensaje" /> : null;
    },
    historial: (attrs) => {
      const post = postById(attrs);
      return post ? <PostHistoryPart post={post} ui={uiOf(post.id)} patchUi={patchUi} /> : null;
    },
    cuerpo: (attrs) => {
      const post = postById(attrs);
      return post ? (
        <PostContentPart
          post={post}
          ui={uiOf(post.id)}
          patchUi={patchUi}
          isMine={post.authorId === session.id}
          accountName={session.displayName}
          onChanged={onPostChanged}
        />
      ) : null;
    },
    acciones: (attrs) => {
      const post = postById(attrs);
      return post ? (
        <PostActionsPart
          post={post}
          ui={uiOf(post.id)}
          patchUi={patchUi}
          onQuote={canWrite ? quote : undefined}
          onChanged={onPostChanged}
          onTopicDeleted={onTopicDeleted}
          canReport={post.authorId !== session.id && post.deletedAt === null && !post.hiddenAt}
        />
      ) : null;
    },
    avatar: (attrs) => {
      const post = postById(attrs);
      return post ? <Avatar name={post.authorName} url={post.authorAvatarUrl} size="sm" /> : null;
    },
  };

  const fallback = (
    <>
      <p className="crumbs">
        <Link href="/">Inicio</Link>
        {trail.map((step) => (
          <span key={step.id}>
            {' › '}
            <Link href={`/forums/${step.id}`}>{step.name}</Link>
          </span>
        ))}
      </p>
      {titlePart}
      {moderationPart}
      {followPart}
      {accessPart}

      <PollView topicId={topic.id} />
      {pager}
      {posts.map((post) => (
        <PostCard
          key={post.id}
          post={post}
          canSeeHistory={canSeeHistory(post)}
          isMine={post.authorId === session.id}
          accountName={session.displayName}
          miniprofile={miniprofileOf(post)}
          splitPick={splitting && !post.isFirst ? { checked: selected.includes(post.id), onToggle: () => toggleSelected(post.id) } : undefined}
          ui={uiOf(post.id)}
          patchUi={patchUi}
          onQuote={canWrite ? quote : undefined}
          onChanged={onPostChanged}
          onTopicDeleted={onTopicDeleted}
        />
      ))}
      {pager}

      <h2 id="responder">Responder</h2>
      {replyPart}
    </>
  );

  return (
    <TemplatePage
      name="tema"
      data={templateData}
      components={components}
      fallback={fallback}
      items={{ list: 'mensajes', template: 'mensaje', as: 'mensaje' }}
    />
  );
}

/** Estado de pantalla de cada mensaje (compartido por el diseño original y las plantillas). */
interface PostUi {
  editing: boolean;
  historyOpen: boolean;
  busy: boolean;
  error?: string;
}

const NO_UI: PostUi = { editing: false, historyOpen: false, busy: false };

type PatchUi = (postId: string, patch: Partial<PostUi>) => void;

/** «editado»: abre el historial a quien puede verlo; a los demás solo se lo indica. */
function PostEditedPart({ post, canSeeHistory, ui, patchUi }: { post: Post; canSeeHistory: boolean; ui: PostUi; patchUi: PatchUi }) {
  if (!post.editedAt) return null;
  if (!canSeeHistory) return <span title={`Editado el ${formatDate(post.editedAt)}`}> · editado</span>;
  return (
    <>
      {' · '}
      <button
        type="button"
        className="link-button"
        title={`Editado el ${formatDate(post.editedAt)}: ver versiones anteriores`}
        aria-expanded={ui.historyOpen}
        onClick={() => patchUi(post.id, { historyOpen: !ui.historyOpen })}
      >
        editado
      </button>
    </>
  );
}

function PostHistoryPart({ post, ui, patchUi }: { post: Post; ui: PostUi; patchUi: PatchUi }) {
  return ui.historyOpen ? <PostHistory postId={post.id} onClose={() => patchUi(post.id, { historyOpen: false })} /> : null;
}

/** Formulario para editar un mensaje (con su borrador y, si es propio, el personaje). */
function PostEditForm({
  post,
  isMine,
  accountName,
  patchUi,
  onChanged,
}: {
  post: Post;
  isMine: boolean;
  accountName: string;
  patchUi: PatchUi;
  onChanged: (post: Post) => void;
}) {
  const [draft, setDraft] = useState(post.body);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [draftCharacter, setDraftCharacter] = useState(post.characterId ?? '');
  const editDraft = useDraft(`edit:${post.id}`, draft, setDraft);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    const result = await api<{ post: Post }>(`/posts/${post.id}`, {
      method: 'PATCH',
      body: isMine ? { body: draft, characterId: draftCharacter || null } : { body: draft },
    });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    editDraft.clear();
    patchUi(post.id, { editing: false, historyOpen: false, error: undefined });
    onChanged(result.data.post);
  }

  return (
    <form className="form" onSubmit={save}>
      <PostEditor value={draft} onChange={setDraft} disabled={busy} />
      {isMine && <CharacterPicker accountName={accountName} value={draftCharacter} onChange={setDraftCharacter} />}
      <DraftNotice draft={{ ...editDraft, discard: () => { editDraft.clear(); setDraft(post.body); } }} />
      {error && <p className="error">{error}</p>}
      <div className="row-actions">
        <button type="submit" className="small" disabled={busy}>
          {busy ? 'Guardando…' : 'Guardar'}
        </button>
        <button
          type="button"
          className="secondary small"
          disabled={busy}
          onClick={() => {
            editDraft.clear();
            patchUi(post.id, { editing: false });
          }}
        >
          Cancelar
        </button>
      </div>
    </form>
  );
}

/** El texto del mensaje, o el editor mientras se edita. */
function PostContentPart({
  post,
  ui,
  patchUi,
  isMine,
  accountName,
  onChanged,
}: {
  post: Post;
  ui: PostUi;
  patchUi: PatchUi;
  isMine: boolean;
  accountName: string;
  onChanged: (post: Post) => void;
}) {
  // Las tiradas van con el cuerpo (también al editar: no cambian), en todas las plantillas.
  if (ui.editing) {
    return (
      <>
        <PostEditForm post={post} isMine={isMine} accountName={accountName} patchUi={patchUi} onChanged={onChanged} />
        <DiceRolls rolls={post.rolls} />
      </>
    );
  }
  // Oculto por moderación: a quien no es su autor ni lo modera, la API se lo manda vacío.
  if (post.hiddenAt && post.body === '') {
    return <p className="post-body muted post-hidden-note">Mensaje oculto: los moderadores lo están revisando.</p>;
  }
  // HTML ya limpio por la API; con scripts va en una caja aislada (ver PostBody).
  return (
    <>
      {post.hiddenAt && <p className="notice small-text post-hidden-note">Oculto por moderación: solo lo ven su autor y los moderadores.</p>}
      <PostBody html={post.body} hasScripts={post.hasScripts} />
      <DiceRolls rolls={post.rolls} />
    </>
  );
}

/** Citar, editar, borrar, ocultar y reportar (no se muestran mientras se edita). */
function PostActionsPart({
  post,
  ui,
  patchUi,
  onQuote,
  onChanged,
  onTopicDeleted,
  canReport = false,
}: {
  post: Post;
  ui: PostUi;
  patchUi: PatchUi;
  onQuote?: (post: Post) => void;
  onChanged: (post: Post) => void;
  onTopicDeleted: (forumId: string) => void;
  /** Mensaje ajeno y no borrado: se puede reportar a los moderadores. */
  canReport?: boolean;
}) {
  if (ui.editing) return null;

  async function remove() {
    const question = post.isFirst
      ? 'Es el mensaje que abre el tema: se borrará el tema entero con todas sus respuestas. ¿Seguir?'
      : '¿Borrar este mensaje? Quedará un aviso de «Mensaje borrado» en su lugar.';
    if (!window.confirm(question)) return;
    patchUi(post.id, { busy: true, error: undefined });
    const result = await api<DeletePostResult>(`/posts/${post.id}`, { method: 'DELETE' });
    patchUi(post.id, { busy: false });
    if (!result.ok) return patchUi(post.id, { error: result.message });
    if (result.data.deleted === 'topic') return onTopicDeleted(result.data.forumId);
    onChanged(result.data.post);
  }

  /** Ocultar o volver a mostrar (moderadores del foro). */
  async function toggleHidden() {
    const hide = !post.hiddenAt;
    if (hide && !window.confirm('¿Ocultar este mensaje? Solo lo verán su autor y los moderadores hasta que lo vuelvas a mostrar.')) return;
    patchUi(post.id, { busy: true, error: undefined });
    const result = await api<{ hidden: boolean }>(`/moderation/posts/${post.id}/${hide ? 'hide' : 'unhide'}`, { method: 'POST' });
    patchUi(post.id, { busy: false });
    if (!result.ok) return patchUi(post.id, { error: result.message });
    onChanged({ ...post, hiddenAt: result.data.hidden ? new Date().toISOString() : null });
  }

  return (
    <>
      {ui.error && <p className="error">{ui.error}</p>}
      {(post.canEdit || post.canDelete || post.canHide || onQuote || canReport) && (
        <div className="row-actions post-actions">
          {onQuote && (
            <button type="button" className="secondary small" onClick={() => onQuote(post)}>
              Citar
            </button>
          )}
          {post.canEdit && (
            <button type="button" className="secondary small" disabled={ui.busy} onClick={() => patchUi(post.id, { editing: true, error: undefined })}>
              Editar
            </button>
          )}
          {post.canDelete && (
            <button type="button" className="secondary small" disabled={ui.busy} onClick={() => void remove()}>
              {post.isFirst ? 'Borrar tema' : 'Borrar'}
            </button>
          )}
          {post.canHide && (
            <button type="button" className="secondary small" disabled={ui.busy} onClick={() => void toggleHidden()}>
              {post.hiddenAt ? 'Mostrar' : 'Ocultar'}
            </button>
          )}
          {canReport && <ReportButton postId={post.id} />}
        </div>
      )}
    </>
  );
}

/** Casilla para llevar el mensaje al tema nuevo al dividir. */
function SplitPickPart({ checked, onToggle }: { checked: boolean; onToggle: () => void }) {
  return (
    <label className="split-pick">
      <input type="checkbox" checked={checked} onChange={onToggle} /> Llevar al tema nuevo
    </label>
  );
}

/** Un mensaje con el diseño de Goblins: texto, o editor si se está editando, o el hueco si está borrado. */
function PostCard({
  post,
  miniprofile,
  isMine,
  accountName,
  canSeeHistory,
  splitPick,
  ui,
  patchUi,
  onQuote,
  onChanged,
  onTopicDeleted,
}: {
  post: Post;
  miniprofile: ReactNode;
  isMine: boolean;
  accountName: string;
  canSeeHistory: boolean;
  splitPick?: { checked: boolean; onToggle: () => void };
  ui: PostUi;
  patchUi: PatchUi;
  onQuote?: (post: Post) => void;
  onChanged: (post: Post) => void;
  onTopicDeleted: (forumId: string) => void;
}) {
  const author = post.authorId ? <Link href={userHref(post.authorId)}>{authorLabel(post.authorName)}</Link> : authorLabel(post.authorName);

  if (post.deletedAt) {
    return (
      <article className="card post post-deleted" id={`post-${post.id}`}>
        <p className="post-meta">
          <Avatar name={post.authorName} url={post.authorAvatarUrl} size="sm" />
          <strong>{author}</strong> · {formatDate(post.createdAt)}
        </p>
        <p className="post-body muted">Mensaje borrado.</p>
      </article>
    );
  }

  return (
    <article className="card post with-mini" id={`post-${post.id}`}>
      {miniprofile}
      <div className="post-main">
        {splitPick && <SplitPickPart {...splitPick} />}
        <p className="post-meta">
          <span>{formatDate(post.createdAt)}</span>
          <PostEditedPart post={post} canSeeHistory={canSeeHistory} ui={ui} patchUi={patchUi} />
          <CopyLink path={`/topics/${post.topicId}#post-${post.id}`} label="Copiar el enlace del mensaje" />
        </p>
        <PostHistoryPart post={post} ui={ui} patchUi={patchUi} />
        <PostContentPart post={post} ui={ui} patchUi={patchUi} isMine={isMine} accountName={accountName} onChanged={onChanged} />
        {!ui.editing && post.signature && <p className="post-signature">{post.signature}</p>}
        <PostActionsPart
          post={post}
          ui={ui}
          patchUi={patchUi}
          onQuote={onQuote}
          onChanged={onChanged}
          onTopicDeleted={onTopicDeleted}
          canReport={!isMine && post.deletedAt === null && !post.hiddenAt}
        />
      </div>
    </article>
  );
}
