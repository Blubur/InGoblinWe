import Link from 'next/link';
import type { Miniprofiles, Post, ProfileField } from '../lib/api';
import { authorLabel } from '../lib/format';
import { Avatar } from './Avatar';
import { FieldList } from './FieldValue';
import { Icon } from './Icon';
import { userHref, characterHref, useShortLinks } from '../lib/shortLinks';

/**
 * Miniperfil junto a cada mensaje: avatar y nombre (del personaje, si escribe como uno, con la
 * cuenta debajo), mensajes y temas, los campos personalizados que el administrador marcó para el
 * miniperfil (los del personaje o los de la cuenta) y el enlace para escribirle un mensaje privado (a la cuenta, aunque escriba como personaje).
 */
export function Miniprofile({
  post,
  profiles,
  fields,
  isMine,
}: {
  post: Post;
  profiles?: Miniprofiles;
  fields: ProfileField[];
  isMine: boolean;
}) {
  useShortLinks();
  const account = post.authorId ? profiles?.users[post.authorId] : undefined;
  const character = post.characterId ? profiles?.characters[post.characterId] : undefined;
  const accountLink = post.authorId ? (
    <Link href={userHref(post.authorId)}>{authorLabel(post.authorName)}</Link>
  ) : (
    authorLabel(post.authorName)
  );
  const shownFields = fields.filter((field) => field.appliesTo === (post.characterId ? 'character' : 'account'));
  const values = (post.characterId ? character?.fields : account?.fields) ?? [];

  return (
    <aside className="miniprofile" aria-label="Autor">
      {post.characterId ? (
        <>
          <Avatar name={post.characterName ?? null} url={post.characterAvatarUrl} size="lg" />
          <strong className="mini-name">
            <Link href={characterHref(post.characterId)}>{post.characterName}</Link>
          </strong>
          <span className="played-by">jugado por {accountLink}</span>
        </>
      ) : (
        <>
          <Avatar name={post.authorName} url={post.authorAvatarUrl} size="lg" />
          <strong className="mini-name">{accountLink}</strong>
        </>
      )}
      {account?.rank && <span className="badge rank-badge">{account.rank}</span>}
      {account && (
        <span className="mini-stats">
          {account.posts} {account.posts === 1 ? 'mensaje' : 'mensajes'} · {account.topics} {account.topics === 1 ? 'tema' : 'temas'}
        </span>
      )}
      {character && (
        <span className="mini-stats">
          {character.posts} {character.posts === 1 ? 'mensaje' : 'mensajes'} como {post.characterName}
        </span>
      )}
      <FieldList fields={shownFields} values={values} compact />
      {post.authorId && !isMine && (
        <Link className="pm-link" href={`/mensajes/nueva?para=${post.authorId}`}>
          <Icon name="mail" size={14} /> Mensaje privado
        </Link>
      )}
    </aside>
  );
}
