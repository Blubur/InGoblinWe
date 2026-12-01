'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { Avatar } from '../../../components/Avatar';
import { CommunityShell, useEconomy } from '../../../components/CommunityShell';
import { TemplatePage } from '../../../components/CommunityCustomization';
import { ReportButton } from '../../../components/moderation/ReportButton';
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

  // Enlace al inventario: con los puntos activos, en el propio o si los inventarios son públicos.
  const economy = useEconomy().info;
  const showInventory = Boolean(
    profile && economy?.settings.enabled && (profile.isSelf || economy.settings.publicInventories || economy.canManage),
  );

  // Datos de la plantilla templates/perfil.html (los mismos que pinta el diseño original).
  const templateData = useMemo(() => {
    if (!profile) return {};
    const communities = (items: ProfileCommunity[]) => items.map((c) => ({ nombre: c.name, host: c.host ?? '' }));
    return {
      perfil: {
        id: profile.id,
        nombre: profile.displayName,
        avatar_url: profile.avatarUrl,
        biografia: profile.bio,
        firma: profile.signature,
        es_admin: profile.role === 'admin',
        rol: profile.role === 'admin' ? 'administrador' : 'miembro',
        rango: profile.rank ?? '',
        miembro_desde: profile.joinedAt,
        es_yo: profile.isSelf,
        temas: profile.stats.topics,
        mensajes: profile.stats.posts,
        temas_url: `/users/${profile.id}/topics`,
        mensajes_url: `/users/${profile.id}/posts`,
        inventario_url: showInventory ? `/inventario/${profile.id}` : '',
        mensaje_privado_url: userId !== myId ? `/mensajes/nueva?para=${userId}` : '',
        editar_url: '/account',
        comunidades_creadas: communities(profile.communities.created),
        comunidades_miembro: communities(profile.communities.memberOf),
      },
    };
  }, [profile, userId, myId, showInventory]);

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

  // Partes interactivas: las usan el diseño original y los {{ componentes.x }} de la plantilla.
  const avatar = <Avatar name={profile.displayName} url={profile.avatarUrl} size="lg" />;
  const fields = <ProfileFieldsSection target="account" ownerId={profile.id} canEdit={profile.isSelf} />;
  const report =
    userId !== myId ? (
      <p className="profile-report">
        <ReportButton target={{ kind: 'perfil', userId }} label="Reportar perfil" />
      </p>
    ) : null;

  const fallback = (
    <>
      <p className="crumbs">
        <Link href="/">Inicio</Link>
        {' › Perfil'}
      </p>
      <div className="profile-head">
        {avatar}
        <h2 className="page-title">
          {profile.displayName}
          {profile.role === 'admin' && <span className="badge active">administrador</span>}
        </h2>
      </div>
      <p className="muted">
        Miembro desde {formatDate(profile.joinedAt)}
        {profile.rank && (
          <>
            {' · '}
            <span className="badge rank-badge">{profile.rank}</span>
          </>
        )}
      </p>
      {userId !== myId && (
        <p>
          <Link href={`/mensajes/nueva?para=${userId}`} className="button-link">
            Enviar mensaje privado
          </Link>
        </p>
      )}
      {report}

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

      {fields}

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
        {showInventory && (
          <p>
            <Link href={`/inventario/${profile.id}`}>{profile.isSelf ? 'Mi inventario' : 'Su inventario'}</Link>
          </p>
        )}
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

  return <TemplatePage name="perfil" data={templateData} components={{ avatar: () => avatar, campos: () => fields, reportar: () => report }} fallback={fallback} />;
}
