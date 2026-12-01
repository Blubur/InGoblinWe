'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Avatar } from '../../../components/Avatar';
import { CommunityShell } from '../../../components/CommunityShell';
import { ProfileFieldsSection } from '../../../components/ProfileFieldsSection';
import { api, type ProfileCommunity, type PublicProfile } from '../../../lib/api';
import { formatDate } from '../../../lib/format';

export default function UserProfilePage() {
  const { id } = useParams<{ id: string }>();
  return <CommunityShell>{(session) => <Profile userId={id} myId={session.id} />}</CommunityShell>;
}

function CommunityList({ title, items, empty }: { title: string; items: ProfileCommunity[]; empty: string }) {
  return (
    <section>
      <h2>{title}</h2>
      {items.length === 0 ? (
        <p className="notice">{empty}</p>
      ) : (
        <ul className="plain-list">
          {items.map((community) => (
            <li key={community.id}>
              {community.name} {community.host && <span className="muted">· {community.host}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Profile({ userId, myId }: { userId: string; myId: string }) {
  const [profile, setProfile] = useState<PublicProfile | undefined>();
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const result = await api<{ profile: PublicProfile }>(`/users/${userId}`);
      if (cancelled) return;
      if (!result.ok) return setError(result.message);
      setProfile(result.data.profile);
    })();
    return () => {
      cancelled = true;
    };
  }, [userId]);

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
  if (!profile) return <p className="notice">Cargando…</p>;

  return (
    <>
      <p className="crumbs">
        <Link href="/">Inicio</Link>
        {' › Perfil'}
      </p>
      <div className="profile-head">
        <Avatar name={profile.displayName} url={profile.avatarUrl} size="lg" />
        <h2 className="page-title">
          {profile.displayName}
          {profile.role === 'admin' && <span className="badge active">administrador</span>}
        </h2>
      </div>
      <p className="muted">Miembro desde {formatDate(profile.joinedAt)}</p>
      {userId !== myId && (
        <p>
          <Link href={`/mensajes/nueva?para=${userId}`} className="button-link">
            Enviar mensaje privado
          </Link>
        </p>
      )}

      <section className="card profile">
        <h2>Biografía</h2>
        {profile.bio ? <p className="post-body">{profile.bio}</p> : <p className="muted">Sin biografía.</p>}
        {profile.signature && (
          <>
            <h2>Firma</h2>
            <p className="post-body">{profile.signature}</p>
          </>
        )}
      </section>

      <ProfileFieldsSection target="account" ownerId={profile.id} canEdit={profile.isSelf} />

      <section className="stats">
        <p>
          <Link href={`/users/${profile.id}/topics`}>
            <strong>{profile.stats.topics}</strong> {profile.stats.topics === 1 ? 'tema' : 'temas'}
          </Link>
          {' · '}
          <Link href={`/users/${profile.id}/posts`}>
            <strong>{profile.stats.posts}</strong> {profile.stats.posts === 1 ? 'mensaje' : 'mensajes'}
          </Link>
        </p>
        {profile.isSelf && (
          <p>
            <Link href="/account">Editar mi perfil</Link>
          </p>
        )}
      </section>

      <CommunityList
        title="Comunidades que ha creado"
        items={profile.communities.created}
        empty="Todavía no ha creado ninguna."
      />
      <CommunityList
        title="Comunidades a las que pertenece"
        items={profile.communities.memberOf}
        empty="No pertenece a ninguna."
      />
    </>
  );
}
