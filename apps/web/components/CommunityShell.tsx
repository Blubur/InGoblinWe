'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, setCsrfToken, type ActiveExtension, type EconomyInfo, type MaintenanceState, type Me, type ModerationSummary, type TenantInfo } from '../lib/api';
import { AdminShell } from './AdminShell';
import { AppShell, isNavActive, type NavItem, type SidebarParts } from './AppShell';
import {
  CommunityCustomization,
  HtmlZone,
  isAdminPath,
  TemplateDataProvider,
  TemplatePage,
  useSiteCustomization,
  useTemplateContext,
} from './CommunityCustomization';
import { userHref, useShortLinks } from '../lib/shortLinks';
import { DailyWheel } from './economy/DailyWheel';

export type Session = Me['user'];

const NO_TEMPLATES: Record<string, string> = {};

/**
 * Herramientas de Administración de quien mira (GET /my-tools: groups.manage, customization.edit…).
 * undefined: aún cargando. Los administradores las tienen todas.
 */
const AdminToolsContext = createContext<string[] | undefined>(undefined);
export function useAdminTools(): string[] | undefined {
  return useContext(AdminToolsContext);
}

/** Nombre de la comunidad para las páginas que van dentro del marco (por ejemplo, el Escritorio). */
const CommunityNameContext = createContext<string>('');
export function useShellCommunityName(): string {
  return useContext(CommunityNameContext);
}

/**
 * Extensiones activas de la comunidad (GET /extensions/active). undefined: aún cargando. Las usan
 * CommunityCustomization (sus scripts) y las páginas propias de las extensiones (/x/…).
 */
const ActiveExtensionsContext = createContext<ActiveExtension[] | undefined>(undefined);
export function useActiveExtensions(): ActiveExtension[] | undefined {
  return useContext(ActiveExtensionsContext);
}

/**
 * Puntos y tienda de la comunidad (GET /economy): ajustes, el saldo de quien mira y si los gestiona.
 * undefined: aún cargando. refresh: volver a pedirlo (tras comprar, por ejemplo).
 */
const EconomyContext = createContext<{ info: EconomyInfo | undefined; refresh: () => void }>({ info: undefined, refresh: () => undefined });
export function useEconomy(): { info: EconomyInfo | undefined; refresh: () => void } {
  return useContext(EconomyContext);
}

/**
 * Aviso para quien aún no ha confirmado su correo (si la plataforma lo pide): hasta entonces puede
 * leer, pero no publicar, escribir mensajes ni comprar. Permite pedir otro enlace.
 */
function VerifyEmailNotice({ email }: { email: string }) {
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const [message, setMessage] = useState<string | undefined>();
  async function resend() {
    setState('sending');
    const result = await api<{ status: 'sent' | 'already' | 'unavailable' }>('/auth/resend-verification', { method: 'POST' });
    if (!result.ok) {
      setState('error');
      return setMessage(result.message);
    }
    if (result.data.status === 'already') return window.location.reload();
    setState(result.data.status === 'sent' ? 'sent' : 'error');
    setMessage(result.data.status === 'sent' ? undefined : 'No se pudo enviar el correo ahora mismo. Prueba más tarde.');
  }
  return (
    <div className="verify-banner" role="status">
      <strong>Confirma tu correo.</strong> Te hemos enviado un enlace a <strong>{email}</strong>: hasta que lo abras puedes leer, pero no
      publicar, escribir mensajes ni comprar.{' '}
      {state === 'sent' ? (
        <span>Enlace enviado: mira tu correo (y la carpeta de spam).</span>
      ) : (
        <button type="button" className="secondary small" disabled={state === 'sending'} onClick={() => void resend()}>
          {state === 'sending' ? 'Enviando…' : 'Enviar otro enlace'}
        </button>
      )}
      {message && <span className="error"> {message}</span>}
    </div>
  );
}

/** «hasta el 3 de diciembre de 2026, 18:00» o «sin fecha de fin». */
function untilText(expiresAt: string | null): string {
  if (!expiresAt) return 'sin fecha de fin';
  return `hasta el ${new Date(expiresAt).toLocaleString('es-ES', { dateStyle: 'long', timeStyle: 'short' })}`;
}

/** Aviso del propietario de la plataforma para todas las comunidades a la vez. */
function PlatformBanner({ message }: { message: string }) {
  return (
    <div className="platform-banner" role="status">
      {message}
    </div>
  );
}

/**
 * Página de mantenimiento: la plataforma está cerrada para todo el mundo salvo las cuentas
 * propietarias. No pasa por las plantillas de la comunidad (la API no sirve nada más mientras dura),
 * así que es siempre el diseño de Goblins.
 */
function MaintenancePage({ communityName, message }: { communityName: string; message: string }) {
  return (
    <main className="auth maintenance-page">
      <span className="logo hex auth-logo" aria-hidden="true">
        G
      </span>
      <h1>{communityName}</h1>
      <p className="subtitle">En mantenimiento</p>
      <div className="card">
        <p>{message}</p>
      </div>
      <p className="hint">
        ¿Eres propietario de la plataforma? <Link href="/login">Entra con tu cuenta</Link> para seguir usando la comunidad.
      </p>
    </main>
  );
}

/** Aviso para las cuentas propietarias: ellas ven la comunidad, pero el resto ve la página de mantenimiento. */
function MaintenanceBypassNotice({ message }: { message: string }) {
  return (
    <div className="platform-banner maintenance-banner" role="status">
      <strong>Modo mantenimiento activo.</strong> Solo las cuentas propietarias pueden usar la comunidad; el resto ve: «{message}»
    </div>
  );
}

/** Aviso de silencio: se puede leer, pero no participar. */
function SilenceNotice({ sanction }: { sanction: NonNullable<Me['sanction']> }) {
  return (
    <div className="sanction-banner" role="status">
      <strong>Estás silenciado en esta comunidad</strong> ({untilText(sanction.expiresAt)}): puedes leer, pero no publicar, escribir
      mensajes ni comprar.
      {sanction.reason && <span> Motivo: {sanction.reason}</span>}
    </div>
  );
}

/** Avisa a la barra lateral de que el número de avisos sin leer ha cambiado (al leerlos). */
export function refreshNotificationCount(): void {
  window.dispatchEvent(new Event('goblins:avisos'));
}

/** Avisa de que han cambiado los reportes abiertos (al cerrar uno): se vuelve a pedir el resumen. */
export function refreshModerationSummary(): void {
  window.dispatchEvent(new Event('goblins:moderacion'));
}

/** Avisa de que el número de conversaciones sin leer ha cambiado (al abrir una). */
export function refreshMessageCount(): void {
  window.dispatchEvent(new Event('goblins:avisos'));
}

/**
 * Un contador sin leer (avisos o conversaciones): se pide al entrar, cada minuto, al volver a la
 * pestaña y cuando se leen.
 */
function useUnreadCount(enabled: boolean, path: string): number {
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    async function load() {
      const result = await api<{ unread: number }>(path);
      if (!cancelled && result.ok) setCount(result.data.unread);
    }
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, 60_000);
    const onFocus = () => void load();
    window.addEventListener('focus', onFocus);
    window.addEventListener('goblins:avisos', onFocus);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('goblins:avisos', onFocus);
    };
  }, [enabled, path]);
  return count;
}

/** Datos de la barra lateral que pinta templates/barra_lateral.html. */
interface SidebarInfo {
  brand: string;
  tagline: string;
  nav: NavItem[];
  quick: NavItem[];
  userMenu: NavItem[];
  user: { name: string; role: string; avatarUrl?: string; profileUrl: string };
}

/**
 * Interior de la barra lateral desde su plantilla publicada (si no la hay o falla, la de Goblins).
 * Los datos se repintan solo si cambian de verdad (página, contadores…), no en cada render.
 */
function TemplateSidebar({ parts, info }: { parts: SidebarParts; info: SidebarInfo }) {
  const pathname = usePathname();
  const key = JSON.stringify(info);
  const data = useMemo(() => {
    const current: SidebarInfo = JSON.parse(key) as SidebarInfo;
    const link = (item: NavItem) => ({
      nombre: item.label,
      url: item.href,
      activo: isNavActive(pathname, item),
      contador: item.badge ?? 0,
    });
    return {
      marca: { nombre: current.brand, inicial: [...current.brand.trim()][0]?.toUpperCase() ?? 'G', lema: current.tagline, url: current.nav[0]?.href ?? '/' },
      navegacion: current.nav.map(link),
      accesos: current.quick.map(link),
      menu_cuenta: current.userMenu.map(link),
      cuenta: { nombre: current.user.name, rol: current.user.role, avatar_url: current.user.avatarUrl ?? '', perfil_url: current.user.profileUrl },
    };
  }, [key, pathname]);
  return (
    <TemplatePage
      name="barra_lateral"
      data={data}
      components={{
        boton_menu: () => parts.boton_menu,
        cuenta: () => parts.cuenta,
        salir: () => parts.salir,
        extra: () => parts.extra,
      }}
      fallback={parts.standard}
      loading={parts.standard}
    />
  );
}

/**
 * Marco de las páginas de una comunidad: comprueba que el host es el de una comunidad, que hay
 * sesión (si no, lleva a /login) y muestra la cabecera con el nombre del foro y quién eres.
 * El contenido solo se pinta cuando la sesión está lista.
 */
export function CommunityShell({ children }: { children: (session: Session) => ReactNode }) {
  const router = useRouter();
  const [communityName, setCommunityName] = useState<string | undefined>();
  const [session, setSession] = useState<Session | undefined>();
  const [onPlatform, setOnPlatform] = useState(false);
  const [problem, setProblem] = useState<string | undefined>();
  const unread = useUnreadCount(Boolean(session && communityName), '/notifications/unread-count');
  const [tools, setTools] = useState<string[] | undefined>();
  const [extensions, setExtensions] = useState<ActiveExtension[] | undefined>();
  const [mustVerifyEmail, setMustVerifyEmail] = useState(false);
  const [sanction, setSanction] = useState<Me['sanction']>(null);
  const [platformBanner, setPlatformBanner] = useState<string | null>(null);
  const [maintenance, setMaintenance] = useState<MaintenanceState | undefined>();
  const [moderation, setModeration] = useState<ModerationSummary | undefined>();
  const [economy, setEconomy] = useState<EconomyInfo | undefined>();
  // Para que «Mi perfil» pase a /u<número> en cuanto se sepa.
  useShortLinks();
  const refreshEconomy = useMemo(
    () => () => void api<EconomyInfo>('/economy').then((result) => result.ok && setEconomy(result.data)),
    [],
  );
  const economyValue = useMemo(() => ({ info: economy, refresh: refreshEconomy }), [economy, refreshEconomy]);
  const unreadMessages = useUnreadCount(Boolean(session && communityName), '/conversations/unread-count');
  const pathname = usePathname();
  // La vista previa es de quien puede editar la personalización (administradores o customization.edit).
  const custom = useSiteCustomization(Boolean(session && communityName && tools), session?.role === 'admin' || Boolean(tools?.includes('customization.edit')));
  const rawTemplateData = useTemplateContext(custom.site);
  // Vista previa «como miembro»: las plantillas ven a quien mira como un miembro normal.
  const asMember = Boolean(custom.preview && custom.asMember);
  const templateData = useMemo(() => {
    if (!asMember || !rawTemplateData) return rawTemplateData;
    const usuario = (rawTemplateData.usuario ?? {}) as Record<string, unknown>;
    return { ...rawTemplateData, usuario: { ...usuario, es_admin: false } };
  }, [rawTemplateData, asMember]);
  // Las zonas de la comunidad no se muestran en Administración.
  const inAdmin = isAdminPath(pathname);
  const zones = inAdmin ? NO_TEMPLATES : (custom.site?.zones ?? NO_TEMPLATES);
  // El mismo objeto mientras no cambie la personalización: si no, cada aviso nuevo repintaría las
  // plantillas (y los formularios montados en ellas perderían lo escrito).
  const templates = useMemo(() => (custom.site === undefined ? undefined : (custom.site?.zones ?? NO_TEMPLATES)), [custom.site]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const tenant = await api<TenantInfo>('/tenant');
      if (cancelled) return;
      if (!tenant.ok) {
        setProblem(tenant.message);
        return;
      }
      if (tenant.data.kind !== 'community') {
        setOnPlatform(true);
        return;
      }
      setCommunityName(tenant.data.community.name);
      setPlatformBanner(tenant.data.banner ?? null);
      setMaintenance(tenant.data.maintenance);
      // En mantenimiento, a quien no es propietario solo se le enseña la página de mantenimiento.
      if (tenant.data.maintenance && !tenant.data.maintenance.bypass) return;
      const me = await api<Me>('/auth/me');
      if (cancelled) return;
      if (!me.ok) {
        router.replace('/login');
        return;
      }
      setCsrfToken(me.data.csrfToken);
      setSession(me.data.user);
      setMustVerifyEmail(me.data.mustVerifyEmail === true);
      setSanction(me.data.sanction ?? null);
      const [mine, active, eco, mod] = await Promise.all([
        api<{ tools: string[] }>('/my-tools'),
        api<{ extensions: ActiveExtension[] }>('/extensions/active'),
        api<EconomyInfo>('/economy'),
        api<ModerationSummary>('/moderation/summary'),
      ]);
      if (cancelled) return;
      if (mod.ok) setModeration(mod.data);
      setTools(mine.ok ? mine.data.tools : []);
      setExtensions(active.ok ? active.data.extensions : []);
      if (eco.ok) setEconomy(eco.data);
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

  // El número de reportes abiertos (menú y Administración) se refresca cuando alguien cierra uno.
  useEffect(() => {
    const reload = () => void api<ModerationSummary>('/moderation/summary').then((result) => result.ok && setModeration(result.data));
    window.addEventListener('goblins:moderacion', reload);
    return () => window.removeEventListener('goblins:moderacion', reload);
  }, []);

  async function logout() {
    await api('/auth/logout', { method: 'POST' });
    setCsrfToken(undefined);
    router.replace('/login');
  }

  if (onPlatform) {
    return (
      <main>
        <h1>Goblins</h1>
        <p className="subtitle">Esta dirección es el panel central, no un foro.</p>
        <p className="hint">
          <Link href="/panel">Ir al panel central</Link>
        </p>
      </main>
    );
  }
  if (problem) {
    return (
      <main>
        <p className="error">{problem}</p>
      </main>
    );
  }
  if (communityName && maintenance && !maintenance.bypass) {
    return <MaintenancePage communityName={communityName} message={maintenance.message} />;
  }
  if (!session || !communityName) {
    return (
      <main>
        <p className="notice">Cargando…</p>
      </main>
    );
  }

  const nav: NavItem[] = [
    { href: '/', label: 'Inicio', match: ['/forums', '/topics'] },
    { href: '/miembros', label: 'Miembros' },
    { href: '/buscar', label: 'Buscar' },
  ];
  // Moderación, para quien modera algo (con los reportes abiertos que le tocan).
  if (moderation?.canModerate) {
    nav.push({ href: '/moderacion', label: moderation.openReports > 0 ? `Moderación (${moderation.openReports})` : 'Moderación' });
  }
  // Tienda e inventario, si la comunidad tiene los puntos activos.
  if (economy?.settings.enabled) {
    nav.push({ href: '/tienda', label: 'Tienda' }, { href: `/inventario/${session.id}`, label: 'Inventario', match: ['/inventario'] });
    // La clasificación, si los saldos son públicos (o para quien gestiona los puntos).
    if (economy.settings.publicInventories || economy.canManage) nav.push({ href: '/clasificacion', label: 'Clasificación' });
  }
  // Páginas de las extensiones activas que piden salir en el menú.
  for (const extension of extensions ?? []) {
    for (const page of extension.pages) {
      if (page.menu) nav.push({ href: `/x/${extension.key}/${page.nombre}`, label: page.titulo });
    }
  }
  // Administración, para quien tenga alguna herramienta (los administradores, todas).
  if ((session.role === 'admin' || (tools?.length ?? 0) > 0) && !asMember) nav.push({ href: '/admin', label: 'Administración' });
  const quick: NavItem[] = [
    { href: '/avisos', label: 'Avisos', icon: 'bell', badge: unread },
    { href: '/mensajes', label: 'Mensajes', icon: 'mail', badge: unreadMessages },
  ];
  const userMenu: NavItem[] = [
    { href: userHref(session.id), label: 'Mi perfil' },
    { href: '/personajes', label: 'Mis personajes' },
    { href: '/account', label: 'Mi cuenta' },
  ];
  const role = session.role === 'admin' ? 'administrador' : 'miembro';
  const sidebarInfo: SidebarInfo = {
    brand: communityName,
    tagline: 'comunidad',
    nav,
    quick,
    userMenu,
    user: { name: session.displayName, role, avatarUrl: session.avatarUrl, profileUrl: userHref(session.id) },
  };

  // Lo mismo dentro de los dos marcos: personalización, avisos y la página.
  const content = (
    <>
      <CommunityCustomization
        {...custom}
        viewer={{ id: session.id, nombre: session.displayName, es_admin: session.role === 'admin' && !asMember }}
        extensions={extensions}
      />
      {maintenance?.bypass && <MaintenanceBypassNotice message={maintenance.message} />}
      {platformBanner && <PlatformBanner message={platformBanner} />}
      {mustVerifyEmail && <VerifyEmailNotice email={session.email} />}
      {sanction?.kind === 'silencio' && <SilenceNotice sanction={sanction} />}
      <HtmlZone html={zones.header} zone="header" />
      {pathname === '/' && <HtmlZone html={zones.home} zone="home" />}
      {sanction?.kind === 'expulsion' ? (
        <div className="card sanction-expelled">
          <h2 className="page-title">Estás expulsado de esta comunidad</h2>
          <p>
            {untilText(sanction.expiresAt) === 'sin fecha de fin' ? 'La expulsión no tiene fecha de fin.' : `La expulsión dura ${untilText(sanction.expiresAt)}.`}
          </p>
          {sanction.reason && <p>Motivo: {sanction.reason}</p>}
        </div>
      ) : (
        children(session)
      )}
      <HtmlZone html={zones.footer} zone="footer" />
      {!inAdmin && economy?.settings.enabled && sanction?.kind !== 'expulsion' && <DailyWheel userId={session.id} />}
    </>
  );

  return (
    <CommunityNameContext.Provider value={communityName}>
    <AdminToolsContext.Provider value={tools}>
    <ActiveExtensionsContext.Provider value={extensions}>
    <EconomyContext.Provider value={economyValue}>
    <TemplateDataProvider
      value={{
        data: templateData,
        isAdmin: session.role === 'admin' && !asMember,
        templates,
      }}
    >
    {inAdmin ? (
      <AdminShell
        communityName={communityName}
        user={{ name: session.displayName, avatarUrl: session.avatarUrl, role }}
        tools={tools}
        canModerate={Boolean(moderation?.canModerate)}
        openReports={moderation?.openReports ?? 0}
        userMenu={userMenu}
        onLogout={logout}
      >
        {content}
      </AdminShell>
    ) : (
    <AppShell
      brand={communityName}
      tagline="comunidad"
      user={{ name: session.displayName, avatarUrl: session.avatarUrl, role }}
      nav={nav}
      sidebarExtra={<HtmlZone html={zones.sidebar} zone="sidebar" />}
      sidebarTemplate={(parts) => <TemplateSidebar parts={parts} info={sidebarInfo} />}
      quick={quick}
      userMenu={userMenu}
      onLogout={logout}
    >
      {content}
    </AppShell>
    )}
    </TemplateDataProvider>
    </EconomyContext.Provider>
    </ActiveExtensionsContext.Provider>
    </AdminToolsContext.Provider>
    </CommunityNameContext.Provider>
  );
}
