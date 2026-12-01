'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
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
import { PrefixBadge } from '../../../components/PrefixBadge';
import { PollView } from '../../../components/PollView';
import { CharacterPicker } from '../../../components/CharacterPicker';
import { Miniprofile } from '../../../components/Miniprofile';
import type { Miniprofiles, ProfileField } from '../../../lib/api';
import type { TopicPrefix } from '../../../lib/api';
import { CommunityShell, type Session } from '../../../components/CommunityShell';
import { api, type DeletePostResult, type Forum, type Post, type Topic } from '../../../lib/api';
import { authorLabel, formatDate } from '../../../lib/format';

const PAGE = 20;

export default function TopicPage() {
  const { id } = useParams<{ id: string }>();
  return <CommunityShell>{(session) => <TopicThread topicId={id} session={session} />}</CommunityShell>;
}

function TopicThread({ topicId, session }: { topicId: string; session: Session }) {
  const router = useRouter();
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

  const [body, setBody] = useState('');
  const [characterId, setCharacterId] = useState('');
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
      body: { body, characterId: characterId || undefined },
    });
    setBusy(false);
    if (!result.ok) return setFormError(result.message);
    draft.clear();
    setBody('');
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

  const forum = forums.find((candidate) => candidate.id === topic.forumId);
  const canWrite = !topic.isLocked && !forum?.isLocked && topic.canReply !== false;

  /** Añade el mensaje citado al final de la respuesta y lleva hasta el formulario. */
  function quote(post: Post) {
    setBody((current) => current + quoteHtml(post));
    replyForm.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  const trail: Forum[] = [];
  for (let current = forum; current; current = forums.find((f) => f.id === current!.parentForumId)) {
    trail.unshift(current);
    if (trail.length > 20) break;
  }

  return (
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
      {editingTitle ? (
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
      )}
      {(topic.canLock || topic.canEditTitle) && !editingTitle && (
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
          {modError && <span className="error">{modError}</span>}
        </div>
      )}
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
      {session.role === 'admin' && topic.access && topic.visibility && (
        <p>
          <AccessSelect
            kind="topics"
            id={topic.id}
            access={topic.access}
            visibility={topic.visibility}
            onSaved={(access, visibility) => setTopic((current) => (current ? { ...current, access, visibility } : current))}
          />
        </p>
      )}

      <PollView topicId={topic.id} />
      <Pager page={page} total={totalPages} busy={loadingPage} onGo={(n) => void loadPage(n)} />
      {posts.map((post) => (
        <PostCard
          key={post.id}
          post={post}
          canSeeHistory={post.authorId === session.id || Boolean(post.canDelete) || Boolean(topic.canLock)}
          isMine={post.authorId === session.id}
          accountName={session.displayName}
          miniprofile={<Miniprofile post={post} profiles={profiles} fields={fields} isMine={post.authorId === session.id} />}
          splitPick={
            splitting && !post.isFirst
              ? {
                  checked: selected.includes(post.id),
                  onToggle: () =>
                    setSelected((current) =>
                      current.includes(post.id) ? current.filter((id) => id !== post.id) : [...current, post.id],
                    ),
                }
              : undefined
          }
          onQuote={canWrite ? quote : undefined}
          onChanged={(updated) => setPosts((current) => current.map((p) => (p.id === updated.id ? updated : p)))}
          onTopicDeleted={(forumId) => router.push(`/forums/${forumId}`)}
        />
      ))}
      <Pager page={page} total={totalPages} busy={loadingPage} onGo={(n) => void loadPage(n)} />

      <h2 id="responder">Responder</h2>
      {topic.isLocked || forum?.isLocked ? (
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
          {formError && <p className="error">{formError}</p>}
          <button type="submit" disabled={busy}>
            {busy ? 'Publicando…' : 'Responder'}
          </button>
        </form>
      )}
    </>
  );
}

/** Un mensaje: texto, o editor si se está editando, o el hueco si está borrado. */
function PostCard({
  post,
  miniprofile,
  isMine,
  accountName,
  canSeeHistory,
  splitPick,
  onQuote,
  onChanged,
  onTopicDeleted,
}: {
  post: Post;
  /** Miniperfil del autor (columna junto al mensaje). */
  miniprofile: ReactNode;
  /** Si lo escribió quien mira (puede cambiar el personaje al editar). */
  isMine: boolean;
  accountName: string;
  /** Autor, moderadores y administradores: «editado» abre las versiones anteriores. */
  canSeeHistory: boolean;
  /** Al dividir el tema: casilla para llevar este mensaje al tema nuevo. */
  splitPick?: { checked: boolean; onToggle: () => void };
  /** Si se puede responder: añade el mensaje citado a la respuesta. */
  onQuote?: (post: Post) => void;
  onChanged: (post: Post) => void;
  onTopicDeleted: (forumId: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(post.body);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [historyOpen, setHistoryOpen] = useState(false);
  const [draftCharacter, setDraftCharacter] = useState(post.characterId ?? '');
  // Borrador de la edición: solo mientras se está editando.
  const editDraft = useDraft(editing ? `edit:${post.id}` : null, draft, setDraft);

  const author = post.authorId ? <Link href={`/users/${post.authorId}`}>{authorLabel(post.authorName)}</Link> : authorLabel(post.authorName);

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
    setEditing(false);
    setHistoryOpen(false);
    onChanged(result.data.post);
  }

  async function remove() {
    const question = post.isFirst
      ? 'Es el mensaje que abre el tema: se borrará el tema entero con todas sus respuestas. ¿Seguir?'
      : '¿Borrar este mensaje? Quedará un aviso de «Mensaje borrado» en su lugar.';
    if (!window.confirm(question)) return;
    setBusy(true);
    setError(undefined);
    const result = await api<DeletePostResult>(`/posts/${post.id}`, { method: 'DELETE' });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    if (result.data.deleted === 'topic') return onTopicDeleted(result.data.forumId);
    onChanged(result.data.post);
  }

  return (
    <article className="card post with-mini" id={`post-${post.id}`}>
      {miniprofile}
      <div className="post-main">
      {splitPick && (
        <label className="split-pick">
          <input type="checkbox" checked={splitPick.checked} onChange={splitPick.onToggle} /> Llevar al tema nuevo
        </label>
      )}
      <p className="post-meta">
        <span>{formatDate(post.createdAt)}</span>
        {post.editedAt &&
          (canSeeHistory ? (
            <>
              {' · '}
              <button
                type="button"
                className="link-button"
                title={`Editado el ${formatDate(post.editedAt)}: ver versiones anteriores`}
                aria-expanded={historyOpen}
                onClick={() => setHistoryOpen(!historyOpen)}
              >
                editado
              </button>
            </>
          ) : (
            <span title={`Editado el ${formatDate(post.editedAt)}`}> · editado</span>
          ))}
        <CopyLink path={`/topics/${post.topicId}#post-${post.id}`} label="Copiar el enlace del mensaje" />
      </p>
      {historyOpen && <PostHistory postId={post.id} onClose={() => setHistoryOpen(false)} />}
      {editing ? (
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
                setEditing(false);
                setDraft(post.body);
                setError(undefined);
              }}
            >
              Cancelar
            </button>
          </div>
        </form>
      ) : (
        <>
          {/* HTML ya limpio por la API; con scripts va en una caja aislada (ver PostBody). */}
          <PostBody html={post.body} hasScripts={post.hasScripts} />
          {post.signature && <p className="post-signature">{post.signature}</p>}
          {error && <p className="error">{error}</p>}
          {(post.canEdit || post.canDelete || onQuote) && (
            <div className="row-actions post-actions">
              {onQuote && (
                <button type="button" className="secondary small" onClick={() => onQuote(post)}>
                  Citar
                </button>
              )}
              {post.canEdit && (
                <button
                  type="button"
                  className="secondary small"
                  disabled={busy}
                  onClick={() => {
                    setDraft(post.body);
                    setEditing(true);
                  }}
                >
                  Editar
                </button>
              )}
              {post.canDelete && (
                <button type="button" className="secondary small" disabled={busy} onClick={remove}>
                  {post.isFirst ? 'Borrar tema' : 'Borrar'}
                </button>
              )}
            </div>
          )}
        </>
      )}
      </div>
    </article>
  );
}
