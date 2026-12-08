'use client';

import Link from 'next/link';
import { useState } from 'react';
import {
  api,
  type InventoryView,
  type ProfileCommunity,
  type ProfileField,
  type ProfileFieldValue,
  type ProfileSectionView,
  type PublicProfile,
} from '../lib/api';
import { formatDate, profilePath } from '../lib/format';
import { characterHref } from '../lib/shortLinks';
import { Avatar } from './Avatar';
import { FieldEditor } from './FieldEditor';
import { FieldList } from './FieldValue';
import { PostBody } from './PostBody';
import { PostEditor } from './PostEditor';

/**
 * Secciones configurables del perfil (las decide el administrador en Administración › Perfil):
 * cada una con su contenido según el tipo. Las usan el diseño original del perfil y el
 * {{ seccion.contenido }} de la plantilla perfil.html.
 */

/** Lo que necesitan las secciones además de la propia sección. */
export interface ProfileSectionContext {
  profile: PublicProfile;
  /** Definiciones de los campos de perfil de la comunidad (GET /profile-fields). */
  fieldDefs: ProfileField[];
  showInventory: boolean;
  inventory: InventoryView | undefined;
  currency: string;
  /** Tras guardar mis campos (todos mis valores) o el texto de una sección. */
  onFieldsSaved: (values: ProfileFieldValue[]) => void;
  onTextSaved: (sectionId: string, body: string) => void;
}

/** Nombre de cada tipo en las plantillas ({{ seccion.tipo }}). */
export const SECTION_TEMPLATE_KIND: Record<ProfileSectionView['kind'], string> = {
  bio: 'biografia',
  signature: 'firma',
  fields: 'campos',
  stats: 'actividad',
  economy: 'puntos',
  communities: 'comunidades',
  recent: 'recientes',
  characters: 'personajes',
  text: 'texto',
};

/** Para quién es una sección restringida, contado a quien la está viendo. */
export function visibilityNote(section: ProfileSectionView, isSelf: boolean): string {
  switch (section.visibility) {
    case 'moderation':
      return 'Solo la ve la moderación';
    case 'owner':
      return isSelf ? 'Solo la ves tú (y la administración)' : 'Solo la ve su dueño (y la administración)';
    case 'groups':
      return 'Solo la ven algunos grupos';
    default:
      return '';
  }
}

/**
 * Las secciones que se pintan: fuera la de puntos sin tienda, y para quien no es el dueño las que
 * están vacías (firma, campos o texto sin rellenar).
 */
export function shownSections(profile: PublicProfile, fieldDefs: ProfileField[], showInventory: boolean): ProfileSectionView[] {
  return (profile.sections ?? []).filter((section) => {
    if (section.kind === 'economy') return showInventory;
    if (section.kind === 'signature') return profile.signature !== '';
    if (profile.isSelf) {
      // En el propio, una sección de campos sin campos no sirve ni para rellenar.
      return section.kind !== 'fields' || fieldDefs.some((field) => section.fieldIds?.includes(field.id));
    }
    if (section.kind === 'fields') return (section.fields?.length ?? 0) > 0;
    if (section.kind === 'text') return (section.text ?? '') !== '';
    return true;
  });
}

function CommunityList({ title, items, empty }: { title: string; items: ProfileCommunity[]; empty: string }) {
  return (
    <>
      <h3>{title}</h3>
      {items.length === 0 ? (
        <p className="muted">{empty}</p>
      ) : (
        <ul className="plain-list">
          {items.map((community) => (
            <li key={community.id}>
              {community.name} {community.host && <span className="muted">· {community.host}</span>}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function FieldsBody({ section, ctx }: { section: ProfileSectionView; ctx: ProfileSectionContext }) {
  const [editing, setEditing] = useState(false);
  const ids = section.fieldIds ?? [];
  const defs = ctx.fieldDefs.filter((field) => ids.includes(field.id));
  const values = section.fields ?? [];
  if (defs.length === 0) return null;
  return (
    <>
      {values.length > 0 ? <FieldList fields={defs} values={values} /> : !ctx.profile.isSelf && <p className="muted">Sin datos.</p>}
      {ctx.profile.isSelf &&
        (editing ? (
          <FieldEditor
            fields={defs}
            values={values}
            path="/profile-fields/mine"
            onSaved={(saved) => {
              ctx.onFieldsSaved(saved);
              setEditing(false);
            }}
          />
        ) : (
          <p>
            <button type="button" className="secondary small" onClick={() => setEditing(true)}>
              {values.length > 0 ? 'Editar' : 'Rellenar'}
            </button>
          </p>
        ))}
    </>
  );
}

function TextBody({ section, ctx }: { section: ProfileSectionView; ctx: ProfileSectionContext }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(section.text ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const text = section.text ?? '';

  async function save() {
    setBusy(true);
    setError(undefined);
    const result = await api<{ body: string }>(`/profile-sections/${section.id}/mine`, { method: 'PUT', body: { body: draft } });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    ctx.onTextSaved(section.id, result.data.body);
    setEditing(false);
  }

  if (editing) {
    return (
      <div className="profile-text-editor">
        <PostEditor value={draft} onChange={setDraft} disabled={busy} mentions={false} />
        {error && <p className="error">{error}</p>}
        <p className="row-actions">
          <button type="button" disabled={busy} onClick={() => void save()}>
            {busy ? 'Guardando…' : 'Guardar'}
          </button>
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => {
              setDraft(text);
              setEditing(false);
            }}
          >
            Cancelar
          </button>
        </p>
      </div>
    );
  }
  return (
    <>
      {text ? <PostBody html={text} /> : <p className="muted">{section.placeholder || 'Todavía no has escrito nada aquí.'}</p>}
      {ctx.profile.isSelf && (
        <p>
          <button
            type="button"
            className="secondary small"
            onClick={() => {
              setDraft(text);
              setEditing(true);
            }}
          >
            {text ? 'Editar' : 'Escribir'}
          </button>
        </p>
      )}
    </>
  );
}

/** El contenido de una sección (sin el título). */
export function ProfileSectionBody({ section, ctx }: { section: ProfileSectionView; ctx: ProfileSectionContext }) {
  const { profile } = ctx;
  const base = profilePath(profile.memberNumber);
  switch (section.kind) {
    case 'bio':
      return profile.bio ? <p className="post-body">{profile.bio}</p> : <p className="muted">Sin biografía.</p>;
    case 'signature':
      return profile.signature ? <p className="post-body">{profile.signature}</p> : null;
    case 'fields':
      return <FieldsBody section={section} ctx={ctx} />;
    case 'stats':
      return (
        <>
          <p>
            <Link href={`${base}/temas`}>
              <strong>{profile.stats.topics}</strong> {profile.stats.topics === 1 ? 'tema' : 'temas'}
            </Link>
            {' · '}
            <Link href={`${base}/mensajes`}>
              <strong>{profile.stats.posts}</strong> {profile.stats.posts === 1 ? 'mensaje' : 'mensajes'}
            </Link>
          </p>
          {profile.isSelf && (
            <p>
              <Link href="/account">Editar mi perfil</Link>
            </p>
          )}
        </>
      );
    case 'economy':
      return (
        <>
          {ctx.inventory && (
            <>
              <p className="economy-balance">
                <strong>{ctx.inventory.balance}</strong> {ctx.currency}
              </p>
              {ctx.inventory.items.length === 0 ? (
                <p className="muted">{profile.isSelf ? 'Todavía no tienes nada.' : 'No tiene nada.'}</p>
              ) : (
                <ul className="profile-inventory">
                  {ctx.inventory.items.map((item) => (
                    <li key={item.id}>
                      {item.imageUrl && <img className="profile-inventory-image" src={item.imageUrl} alt="" />}
                      {item.name}
                      {item.quantity > 1 && <span className="badge neutral">× {item.quantity}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
          <p>
            <Link href={`/inventario/${profile.id}`}>{profile.isSelf ? 'Ver mi inventario' : 'Ver su inventario'}</Link>
          </p>
        </>
      );
    case 'communities':
      return (
        <>
          <CommunityList title="Ha creado" items={profile.communities.created} empty="Todavía no ha creado ninguna." />
          <CommunityList title="Pertenece a" items={profile.communities.memberOf} empty="No pertenece a ninguna." />
        </>
      );
    case 'recent': {
      const topics = section.recent?.topics ?? [];
      const posts = section.recent?.posts ?? [];
      if (topics.length === 0 && posts.length === 0) return <p className="muted">Todavía no ha escrito nada que puedas ver.</p>;
      return (
        <div className="profile-recent">
          {topics.length > 0 && (
            <div>
              <h3>Temas</h3>
              <ul className="plain-list">
                {topics.map((topic) => (
                  <li key={topic.id}>
                    <Link href={`/topics/${topic.id}`}>{topic.title}</Link>{' '}
                    <span className="muted">
                      · {topic.forumName} · {formatDate(topic.createdAt)}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="muted">
                <Link href={`${base}/temas`}>Ver todos sus temas</Link>
              </p>
            </div>
          )}
          {posts.length > 0 && (
            <div>
              <h3>Mensajes</h3>
              <ul className="plain-list">
                {posts.map((post) => (
                  <li key={post.id}>
                    <Link href={`/topics/${post.topicId}#post-${post.id}`}>{post.topicTitle}</Link>{' '}
                    <span className="muted">· {formatDate(post.createdAt)}</span>
                    {post.excerpt && <span className="profile-recent-excerpt">{post.excerpt}</span>}
                  </li>
                ))}
              </ul>
              <p className="muted">
                <Link href={`${base}/mensajes`}>Ver todos sus mensajes</Link>
              </p>
            </div>
          )}
        </div>
      );
    }
    case 'characters': {
      const characters = section.characters ?? [];
      if (characters.length === 0) {
        return (
          <p className="muted">
            {profile.isSelf ? (
              <>
                No tienes personajes en esta comunidad. <Link href="/personajes">Crear uno</Link>
              </>
            ) : (
              'No tiene personajes en esta comunidad.'
            )}
          </p>
        );
      }
      return (
        <ul className="profile-characters">
          {characters.map((character) => (
            <li key={character.id}>
              <Link href={characterHref(character.id)}>
                <Avatar name={character.name} url={character.avatarUrl} size="sm" />
                <span>{character.name}</span>
              </Link>
            </li>
          ))}
        </ul>
      );
    }
    case 'text':
      return <TextBody section={section} ctx={ctx} />;
  }
}

/** Una sección completa (título y contenido), como la pinta el diseño original. */
export function ProfileSectionCard({ section, ctx }: { section: ProfileSectionView; ctx: ProfileSectionContext }) {
  const note = section.restricted ? visibilityNote(section, ctx.profile.isSelf) : '';
  return (
    <section className={`card profile-section profile-section-${SECTION_TEMPLATE_KIND[section.kind]}`}>
      <h2>
        {section.title}
        {note && <span className="badge neutral profile-section-note">{note}</span>}
      </h2>
      <ProfileSectionBody section={section} ctx={ctx} />
    </section>
  );
}
