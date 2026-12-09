'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { TemplatePage } from './CommunityCustomization';
import { Pager } from './Pager';
import { PrefixBadge, prefixBadgeHtml } from './PrefixBadge';
import { api, type Forum, type SearchKind, type SearchOrder, type SearchResult } from '../lib/api';
import { authorLabel, formatDate } from '../lib/format';
import { markedHtml, markedParts, unmarked } from '../lib/searchMarks';
import { characterHref, userHref, useShortLinks } from '../lib/shortLinks';
import { TrustedHtml } from '../lib/templates';

const PAGE = 20;

const KINDS: { value: SearchKind; label: string }[] = [
  { value: 'mensajes', label: 'Mensajes' },
  { value: 'temas', label: 'Temas' },
  { value: 'titulos', label: 'Solo títulos' },
];

/** Lo que se busca; va en la dirección (/buscar?q=…&tipo=temas) para poder enlazarlo. */
interface SearchState {
  q: string;
  tipo: SearchKind;
  orden: SearchOrder;
  foro: string;
  autor: string;
  pagina: number;
}

const EMPTY: SearchState = { q: '', tipo: 'mensajes', orden: 'relevancia', foro: '', autor: '', pagina: 1 };

function readState(): SearchState {
  const query = new URLSearchParams(window.location.search);
  const tipo = KINDS.find((kind) => kind.value === query.get('tipo'))?.value ?? EMPTY.tipo;
  return {
    q: (query.get('q') ?? '').slice(0, 200),
    tipo,
    orden: query.get('orden') === 'recientes' ? 'recientes' : 'relevancia',
    foro: query.get('foro') ?? '',
    autor: (query.get('autor') ?? '').slice(0, 64),
    pagina: Math.max(1, Number(query.get('pagina')) || 1),
  };
}

function toQuery(state: SearchState): URLSearchParams {
  const query = new URLSearchParams();
  if (state.q) query.set('q', state.q);
  if (state.tipo !== EMPTY.tipo) query.set('tipo', state.tipo);
  if (state.orden !== EMPTY.orden) query.set('orden', state.orden);
  if (state.foro) query.set('foro', state.foro);
  if (state.autor) query.set('autor', state.autor);
  if (state.pagina > 1) query.set('pagina', String(state.pagina));
  return query;
}

/** Texto con las coincidencias resaltadas. */
function Marked({ text }: { text: string }) {
  return (
    <>
      {markedParts(text).map((part, i) => (i % 2 === 1 ? <mark key={i}>{part}</mark> : part))}
    </>
  );
}

/** Foros en orden de árbol, con su profundidad (para sangrar el selector). */
function forumTree(forums: Forum[]): { forum: Forum; depth: number }[] {
  const result: { forum: Forum; depth: number }[] = [];
  const visit = (parent: string | null, depth: number) => {
    for (const forum of forums.filter((f) => f.parentForumId === parent).sort((a, b) => a.position - b.position)) {
      if (forum.accessible) result.push({ forum, depth });
      visit(forum.id, depth + 1);
    }
  };
  visit(null, 0);
  return result;
}

/**
 * /buscar: búsqueda en temas y mensajes (solo lo que quien busca puede leer), con
 * templates/busqueda.html o el diseño de Goblins.
 */
export function SearchPage() {
  const shortLinks = useShortLinks();
  const [state, setState] = useState<SearchState | undefined>();
  const [draft, setDraft] = useState<SearchState>(EMPTY);
  const [forums, setForums] = useState<Forum[]>([]);
  const [result, setResult] = useState<SearchResult | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    const initial = readState();
    setState(initial);
    setDraft(initial);
    void api<{ forums: Forum[] }>('/forums').then((r) => r.ok && setForums(r.data.forums));
    // Atrás y adelante del navegador: vuelve a la búsqueda de esa dirección.
    const onPop = () => {
      const current = readState();
      setState(current);
      setDraft(current);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    if (!state) return;
    document.title = state.q ? `Buscar: ${state.q}` : 'Buscar';
    if (!state.q.trim()) {
      setResult(undefined);
      return;
    }
    let cancelled = false;
    setBusy(true);
    const query = toQuery(state);
    query.delete('pagina');
    query.set('q', state.q);
    query.set('limit', String(PAGE));
    query.set('offset', String((state.pagina - 1) * PAGE));
    void api<{ search: SearchResult }>(`/search?${query}`).then((r) => {
      if (cancelled) return;
      setBusy(false);
      if (!r.ok) return setError(r.message);
      setError(undefined);
      setResult(r.data.search);
    });
    return () => {
      cancelled = true;
    };
  }, [state]);

  /** Lanza una búsqueda y la deja en la dirección (con su entrada en el historial). */
  const go = (next: SearchState) => {
    const search = toQuery(next).toString();
    const url = `${window.location.pathname}${search ? `?${search}` : ''}`;
    if (url !== `${window.location.pathname}${window.location.search}`) window.history.pushState(window.history.state, '', url);
    setState(next);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    go({ ...draft, q: draft.q.trim(), autor: draft.autor.trim(), pagina: 1 });
  };

  const tree = useMemo(() => forumTree(forums), [forums]);
  const totalPages = Math.max(1, Math.ceil((result?.total ?? 0) / PAGE));
  const forumName = (id: string) => forums.find((forum) => forum.id === id)?.name ?? '';

  // Cada resultado igual para mensajes y temas (las plantillas usan un solo bucle).
  const hits = useMemo(() => {
    if (!result) return [];
    if (result.kind === 'mensajes') {
      return result.posts.map((post) => ({
        tipo: 'mensaje' as const,
        id: post.id,
        titulo: post.topicTitle,
        titulo_html: new TrustedHtml(markedHtml(post.topicTitle)),
        url: `/topics/${post.topicId}#post-${post.id}`,
        tema_url: `/topics/${post.topicId}`,
        foro: post.forumName,
        foro_url: `/forums/${post.forumId}`,
        autor: post.characterName ?? authorLabel(post.authorName),
        autor_url: post.characterId ? characterHref(post.characterId) : post.authorId ? userHref(post.authorId) : '',
        cuenta: authorLabel(post.authorName),
        personaje: post.characterName ?? '',
        fecha: post.createdAt,
        extracto: unmarked(post.excerpt),
        extracto_html: new TrustedHtml(markedHtml(post.excerpt)),
        respuestas: 0,
        prefijo_html: new TrustedHtml(''),
        excerpt: post.excerpt,
        titleMarked: post.topicTitle,
      }));
    }
    return result.topics.map((topic) => ({
      tipo: 'tema' as const,
      id: topic.id,
      titulo: topic.title,
      titulo_html: new TrustedHtml(markedHtml(topic.titleHighlight)),
      url: topic.matchPostId ? `/topics/${topic.id}#post-${topic.matchPostId}` : `/topics/${topic.id}`,
      tema_url: `/topics/${topic.id}`,
      foro: topic.forumName,
      foro_url: `/forums/${topic.forumId}`,
      autor: topic.characterName ?? authorLabel(topic.authorName),
      autor_url: topic.characterId ? characterHref(topic.characterId) : topic.authorId ? userHref(topic.authorId) : '',
      cuenta: authorLabel(topic.authorName),
      personaje: topic.characterName ?? '',
      fecha: topic.lastPostAt,
      extracto: unmarked(topic.excerpt),
      extracto_html: new TrustedHtml(markedHtml(topic.excerpt)),
      respuestas: topic.replyCount,
      prefijo_html: new TrustedHtml(prefixBadgeHtml(topic.prefixName, topic.prefixColor)),
      excerpt: topic.excerpt,
      titleMarked: topic.titleHighlight,
      prefix: { name: topic.prefixName ?? null, color: topic.prefixColor ?? null },
    }));
    // shortLinks: vuelve a calcular los enlaces cuando llegan los /u23.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result, shortLinks]);

  // Datos de la plantilla templates/busqueda.html (los mismos que pinta el diseño original).
  const templateData = useMemo(() => {
    if (!state) return {};
    return {
      busqueda: state.q,
      busqueda_tipo: state.tipo,
      orden: state.orden,
      busqueda_autor: state.autor,
      busqueda_foro: state.foro ? forumName(state.foro) : '',
      // Sin los campos que solo usa el diseño original.
      resultados: hits.map((hit) => {
        const { excerpt: _excerpt, titleMarked: _title, prefix: _prefix, ...rest } = hit as typeof hit & { prefix?: unknown };
        return rest;
      }),
      total: result?.total ?? 0,
      sin_palabras: result?.emptyQuery ?? false,
      pagina_actual: state.pagina,
      total_paginas: totalPages,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, hits, result, totalPages, forums]);

  if (!state) return <p className="notice">Cargando…</p>;

  const form = (
    <form className="search-form card" onSubmit={submit} role="search">
      <div className="search-main">
        <input
          type="search"
          aria-label="Qué buscar"
          placeholder="Buscar en el foro…"
          value={draft.q}
          maxLength={200}
          autoFocus={!state.q}
          onChange={(e) => setDraft({ ...draft, q: e.target.value })}
        />
        <button type="submit" disabled={busy || !draft.q.trim()}>
          {busy ? 'Buscando…' : 'Buscar'}
        </button>
      </div>
      <div className="search-options">
        <span className="search-kinds" role="group" aria-label="Buscar en">
          {KINDS.map((kind) => (
            <button
              key={kind.value}
              type="button"
              className={draft.tipo === kind.value ? 'small' : 'secondary small'}
              aria-pressed={draft.tipo === kind.value}
              onClick={() => {
                const next = { ...draft, tipo: kind.value };
                setDraft(next);
                if (state.q && next.q.trim()) go({ ...next, q: next.q.trim(), autor: next.autor.trim(), pagina: 1 });
              }}
            >
              {kind.label}
            </button>
          ))}
        </span>
        <select aria-label="Foro" value={draft.foro} onChange={(e) => setDraft({ ...draft, foro: e.target.value })}>
          <option value="">En todos los foros</option>
          {tree.map(({ forum, depth }) => (
            <option key={forum.id} value={forum.id}>
              {`${'  '.repeat(depth)}${depth > 0 ? '└ ' : ''}${forum.name}`}
            </option>
          ))}
        </select>
        <input
          type="text"
          aria-label="Autor"
          placeholder="Autor o personaje"
          value={draft.autor}
          maxLength={64}
          onChange={(e) => setDraft({ ...draft, autor: e.target.value })}
        />
        <select aria-label="Ordenar" value={draft.orden} onChange={(e) => setDraft({ ...draft, orden: e.target.value as SearchOrder })}>
          <option value="relevancia">Más relevantes</option>
          <option value="recientes">Más recientes</option>
        </select>
      </div>
      <p className="hint">
        Usa comillas para una frase exacta («"mapa del tesoro"»), un guion para excluir («dragón -rojo») y OR para una u otra.
      </p>
    </form>
  );

  const pager = <Pager page={state.pagina} total={totalPages} busy={busy} onGo={(pagina) => go({ ...state, pagina })} />;

  const summary = !state.q ? null : result?.emptyQuery ? (
    <p className="notice">Escribe alguna palabra más concreta: las muy comunes («el», «de», «que»…) no se buscan.</p>
  ) : result ? (
    <p className="muted">
      {result.total === 0
        ? 'No hay resultados que puedas ver.'
        : `${result.total === 1 ? '1 resultado' : `${result.total} resultados`}${state.foro ? ` en ${forumName(state.foro)}` : ''}${state.autor ? ` de ${state.autor}` : ''}`}
    </p>
  ) : null;

  const fallback = (
    <>
      <p className="crumbs">
        <Link href="/">Inicio</Link>
        {' › Buscar'}
      </p>
      <h2 className="page-title">Buscar</h2>
      {form}
      {summary}
      {hits.length > 0 && (
        <ol className="search-results">
          {hits.map((hit) => (
            <li key={`${hit.tipo}-${hit.id}`} className="card search-hit">
              <h3 className="search-hit-title">
                {'prefix' in hit && hit.prefix && <PrefixBadge name={hit.prefix.name} color={hit.prefix.color} />}
                <Link href={hit.url}>
                  <Marked text={hit.titleMarked} />
                </Link>
              </h3>
              {hit.excerpt && (
                <p className="search-hit-excerpt">
                  <Marked text={hit.excerpt} />
                </p>
              )}
              <p className="search-hit-meta">
                {hit.autor_url ? <Link href={hit.autor_url}>{hit.autor}</Link> : hit.autor}
                {' · en '}
                <Link href={hit.foro_url}>{hit.foro}</Link>
                {' · '}
                {hit.tipo === 'tema' ? `última actividad ${formatDate(hit.fecha)}` : formatDate(hit.fecha)}
                {hit.tipo === 'tema' && ` · ${hit.respuestas === 1 ? '1 respuesta' : `${hit.respuestas} respuestas`}`}
              </p>
            </li>
          ))}
        </ol>
      )}
      {pager}
    </>
  );

  return (
    <>
      {error && <p className="error">{error}</p>}
      <TemplatePage name="busqueda" data={templateData} components={{ formulario: () => form, paginacion: () => pager }} fallback={fallback} />
    </>
  );
}
