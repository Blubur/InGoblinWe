'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Avatar } from '../../../components/Avatar';
import { CommunityShell, useEconomy } from '../../../components/CommunityShell';
import { TemplatePage, componentSlot } from '../../../components/CommunityCustomization';
import { ReportButton } from '../../../components/moderation/ReportButton';
import { ProfileFieldsSection } from '../../../components/ProfileFieldsSection';
import {
  ProfileSectionBody,
  ProfileSectionCard,
  SECTION_TEMPLATE_KIND,
  shownSections,
  visibilityNote,
  type ProfileSectionContext,
} from '../../../components/ProfileSections';
import { api, type InventoryView, type ProfileCommunity, type ProfileField, type ProfileFieldValue, type PublicProfile } from '../../../lib/api';
import { formatDate, profilePath } from '../../../lib/format';
import { characterHref, rememberShortId, useShortLinks } from '../../../lib/shortLinks';

/** /users/<id> y /u<número> (dirección corta, por la reescritura de next.config.ts). */
export default function UserProfilePage() {
  const { id } = useParams<{ id: string }>();
  return <CommunityShell>{(session) => <Profile userId={id} myId={session.id} />}</CommunityShell>;
}

/** userRef: el id o el número de miembro (de /u23), tal como venga en la dirección. */
function Profile({ userId: userRef, myId }: { userId: string; myId: string }) {
  const [profile, setProfile] = useState<PublicProfile | undefined>();
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const result = await api<{ profile: PublicProfile }>(`/users/${userRef}`);
      if (cancelled) return;
      if (!result.ok) return setError(result.message);
      setProfile(result.data.profile);
      rememberShortId('user', result.data.profile.id, result.data.profile.memberNumber);
      // Sus personajes ya traen su número: los enlaces salen cortos (/pj12) sin pedirlo.
      for (const section of result.data.profile.sections ?? []) {
        for (const character of section.characters ?? []) rememberShortId('character', character.id, character.characterNumber);
      }
      // Si se entró por /users/<id>, la barra de direcciones pasa a mostrar la corta (/u23), sin recargar.
      const short = profilePath(result.data.profile.memberNumber);
      if (window.location.pathname !== short) {
        window.history.replaceState(window.history.state, '', `${short}${window.location.search}${window.location.hash}`);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [userRef]);
  // A partir de aquí, el id de verdad (la dirección puede traer el número).
  const userId = profile?.id ?? userRef;

  // Definiciones de los campos de perfil (para las secciones de campos).
  const [fieldDefs, setFieldDefs] = useState<ProfileField[]>([]);
  useEffect(() => {
    let cancelled = false;
    void api<{ fields: ProfileField[] }>('/profile-fields').then((result) => {
      if (!cancelled && result.ok) setFieldDefs(result.data.fields.filter((field) => field.appliesTo === 'account'));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Al guardar mis campos o el texto de una sección, se actualiza el perfil sin recargarlo.
  const onFieldsSaved = useCallback((values: ProfileFieldValue[]) => {
    setProfile((current) =>
      current && {
        ...current,
        sections: current.sections.map((section) =>
          section.kind === 'fields' ? { ...section, fields: values.filter((v) => section.fieldIds?.includes(v.fieldId)) } : section,
        ),
      },
    );
  }, []);
  const onTextSaved = useCallback((sectionId: string, body: string) => {
    setProfile((current) =>
      current && { ...current, sections: current.sections.map((section) => (section.id === sectionId ? { ...section, text: body } : section)) },
    );
  }, []);

  // Enlace al inventario: con los puntos activos, en el propio o si los inventarios son públicos.
  const economy = useEconomy().info;
  const showInventory = Boolean(
    profile && economy?.settings.enabled && (profile.isSelf || economy.settings.publicInventories || economy.canManage),
  );
  const currency = economy?.settings.currency ?? '';

  // Saldo y artículos de esta persona (GET /inventory/:id, que aplica los mismos permisos).
  const [inventory, setInventory] = useState<InventoryView | undefined>();
  useEffect(() => {
    setInventory(undefined);
    if (!showInventory || !profile) return;
    let cancelled = false;
    (async () => {
      const result = await api<InventoryView>(`/inventory/${profile.id}`);
      if (!cancelled && result.ok) setInventory(result.data);
    })();
    return () => {
      cancelled = true;
    };
  }, [showInventory, profile]);

  // Datos de la plantilla templates/perfil.html (los mismos que pinta el diseño original).
  const shortLinks = useShortLinks();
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
        numero: profile.memberNumber,
        url: profilePath(profile.memberNumber),
        miembro_desde: profile.joinedAt,
        es_yo: profile.isSelf,
        temas: profile.stats.topics,
        mensajes: profile.stats.posts,
        temas_url: `${profilePath(profile.memberNumber)}/temas`,
        mensajes_url: `${profilePath(profile.memberNumber)}/mensajes`,
        inventario_url: showInventory ? `/inventario/${profile.id}` : '',
        saldo: inventory ? inventory.balance : '',
        moneda: currency,
        inventario: (inventory?.items ?? []).map((item) => ({
          id: item.id,
          nombre: item.name,
          descripcion: item.description,
          imagen: item.imageUrl,
          cantidad: item.quantity,
        })),
        mensaje_privado_url: userId !== myId ? `/mensajes/nueva?para=${userId}` : '',
        editar_url: '/account',
        comunidades_creadas: communities(profile.communities.created),
        comunidades_miembro: communities(profile.communities.memberOf),
        secciones: shownSections(profile, fieldDefs, showInventory).map((section) => {
          const defs = fieldDefs.filter((field) => section.fieldIds?.includes(field.id));
          return {
            id: section.id,
            tipo: SECTION_TEMPLATE_KIND[section.kind],
            titulo: section.title,
            restringida: section.restricted,
            visible_para: section.restricted ? visibilityNote(section, profile.isSelf) : '',
            // El contenido tal como lo pinta Goblins (con los formularios en el propio perfil).
            contenido: componentSlot('seccion', { seccion: section.id }),
            texto: section.kind === 'bio' ? profile.bio : section.kind === 'signature' ? profile.signature : '',
            campos: defs.flatMap((field) => {
              const value = section.fields?.find((v) => v.fieldId === field.id)?.value;
              return value === undefined ? [] : [{ nombre: field.name, valor: value, tipo: field.kind, icono: field.icon }];
            }),
            temas: (section.recent?.topics ?? []).map((topic) => ({
              titulo: topic.title,
              url: `/topics/${topic.id}`,
              foro: topic.forumName,
              fecha: topic.createdAt,
            })),
            mensajes: (section.recent?.posts ?? []).map((post) => ({
              tema: post.topicTitle,
              url: `/topics/${post.topicId}#post-${post.id}`,
              extracto: post.excerpt,
              fecha: post.createdAt,
            })),
            personajes: (section.characters ?? []).map((character) => ({
              nombre: character.name,
              url: characterHref(character.id),
              avatar_url: character.avatarUrl,
            })),
          };
        }),
      },
    };
    // shortLinks: vuelve a hacer los enlaces cuando llegan números cortos.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile, userId, myId, showInventory, inventory, currency, fieldDefs, shortLinks]);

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

  const sectionCtx: ProfileSectionContext = { profile, fieldDefs, showInventory, inventory, currency, onFieldsSaved, onTextSaved };
  const sections = shownSections(profile, fieldDefs, showInventory);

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

      {sections.map((section) => (
        <ProfileSectionCard key={section.id} section={section} ctx={sectionCtx} />
      ))}
    </>
  );

  // {{ seccion.contenido }}: el contenido de cada sección; {{ componentes.campos }}: todos los campos (plantillas antiguas).
  const sectionBody = (attrs: Record<string, string>) => {
    const section = sections.find((item) => item.id === attrs.seccion);
    return section ? <ProfileSectionBody section={section} ctx={sectionCtx} /> : null;
  };
  return (
    <TemplatePage
      name="perfil"
      data={templateData}
      components={{ avatar: () => avatar, campos: () => fields, reportar: () => report, seccion: sectionBody }}
      fallback={fallback}
    />
  );
}
