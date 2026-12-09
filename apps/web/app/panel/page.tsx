'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AppShell, StatCard, type NavItem } from '../../components/AppShell';
import { LibraryReview } from '../../components/library/LibraryReview';
import { SecurityPanel } from '../../components/SecurityPanel';
import {
  api,
  setCsrfToken,
  type AccountDetail,
  type AccountSummary,
  type ActiveCommunityEntry,
  type CommunityOverviewData,
  type CommunitySummary,
  type CreatedCommunity,
  type GrowthWeek,
  type Me,
  type PlatformAuditEntry,
  type PlatformBannerSetting,
  type PlatformMaintenanceSetting,
  type PlatformStats,
} from '../../lib/api';

/** Para dejarlo en palabras en el registro, sin que cada fila necesite su propia frase. */
const AUDIT_LABELS: Record<PlatformAuditEntry['action'], string> = {
  'community.create': 'creó la comunidad',
  'community.status': 'cambió el estado de la comunidad',
  'community.delete': 'borró la comunidad',
  'community.transfer': 'traspasó la administración de la comunidad',
  'account.can_create_communities': 'cambió el permiso de crear comunidades de',
  'account.status': 'cambió el estado de la cuenta',
  'account.promote_owner': 'nombró propietaria a la cuenta',
  'account.password_reset': 'envió un enlace para restablecer la contraseña de la cuenta',
  'account.two_factor_reset': 'quitó la verificación en dos pasos de la cuenta',
  'account.email': 'cambió el correo de la cuenta',
  'platform.block_add': 'añadió a la lista negra la entrada',
  'platform.block_remove': 'quitó de la lista negra la entrada',
  'platform.banner': 'cambió el aviso global',
  'platform.maintenance': 'cambió el modo mantenimiento',
  'platform.backup': 'descargó una copia de seguridad',
  'library.review': 'revisó una versión de la biblioteca',
  'library.status': 'cambió el estado del recurso de la biblioteca',
  'library.featured': 'cambió los destacados de la biblioteca:',
  'library.report_close': 'cerró el reporte de la biblioteca',
};

export default function PanelPage() {
  const router = useRouter();
  const [me, setMe] = useState<Me['user'] | undefined>();
  const [communities, setCommunities] = useState<CommunitySummary[]>([]);
  const [accounts, setAccounts] = useState<AccountSummary[]>([]);
  const [loadError, setLoadError] = useState<string | undefined>();
  const [accountsError, setAccountsError] = useState<string | undefined>();
  const [stats, setStats] = useState<PlatformStats | undefined>();
  const [serviceStatus, setServiceStatus] = useState<'cargando' | 'ok' | 'error'>('cargando');
  const [auditLog, setAuditLog] = useState<PlatformAuditEntry[]>([]);
  const [auditError, setAuditError] = useState<string | undefined>();
  const [auditDone, setAuditDone] = useState(false);
  const [accountSearch, setAccountSearch] = useState('');
  const [accountDetail, setAccountDetail] = useState<AccountDetail | undefined>();
  const [accountDetailError, setAccountDetailError] = useState<string | undefined>();
  const [resetCloseSessions, setResetCloseSessions] = useState(true);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetNotice, setResetNotice] = useState<string | undefined>();
  const [newEmail, setNewEmail] = useState('');
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailNotice, setEmailNotice] = useState<string | undefined>();
  const [communityDetail, setCommunityDetail] = useState<{ community: CommunitySummary; overview: CommunityOverviewData } | undefined>();
  const [communityDetailError, setCommunityDetailError] = useState<string | undefined>();
  const [growth, setGrowth] = useState<GrowthWeek[]>([]);
  const [activeCommunities, setActiveCommunities] = useState<ActiveCommunityEntry[]>([]);
  const [banner, setBannerState] = useState<PlatformBannerSetting>({ message: '', enabled: false });
  const [bannerBusy, setBannerBusy] = useState(false);
  const [bannerSaved, setBannerSaved] = useState(false);
  const [maintenance, setMaintenanceState] = useState<PlatformMaintenanceSetting>({ message: '', enabled: false });
  const [maintenanceSaved, setMaintenanceSaved] = useState<PlatformMaintenanceSetting | undefined>();
  const [maintenanceBusy, setMaintenanceBusy] = useState(false);

  const [slug, setSlug] = useState('');
  const [name, setName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [formError, setFormError] = useState<string | undefined>();
  const [created, setCreated] = useState<CreatedCommunity | undefined>();
  const [busy, setBusy] = useState(false);

  // El propietario ve todas las comunidades; el resto, solo las que administra.
  const loadCommunities = useCallback(async (role: Me['user']['role']) => {
    const result = await api<{ communities: CommunitySummary[] }>(role === 'owner' ? '/communities' : '/communities/mine');
    if (result.ok) {
      setCommunities(result.data.communities);
      setLoadError(undefined);
    } else {
      setLoadError(result.message);
    }
  }, []);

  const loadAccounts = useCallback(async () => {
    const result = await api<{ users: AccountSummary[] }>('/platform/users');
    if (result.ok) {
      setAccounts(result.data.users);
      setAccountsError(undefined);
    } else {
      setAccountsError(result.message);
    }
  }, []);

  const loadStats = useCallback(async () => {
    const result = await api<PlatformStats>('/platform/stats');
    if (result.ok) setStats(result.data);
  }, []);

  const loadAuditLog = useCallback(async (before?: string) => {
    const query = before ? `?before=${encodeURIComponent(before)}` : '';
    const result = await api<{ entries: PlatformAuditEntry[] }>(`/platform/audit-log${query}`);
    if (!result.ok) {
      setAuditError(result.message);
      return;
    }
    setAuditError(undefined);
    setAuditLog((current) => (before ? [...current, ...result.data.entries] : result.data.entries));
    setAuditDone(result.data.entries.length < 50);
  }, []);

  // El estado de los servicios se consulta aparte: si falla, no debe tirar abajo el resto del panel.
  const loadServiceStatus = useCallback(async () => {
    const result = await api('/health/ready');
    setServiceStatus(result.ok ? 'ok' : 'error');
  }, []);

  const loadGrowth = useCallback(async () => {
    const result = await api<{ weeks: GrowthWeek[] }>('/platform/growth');
    if (result.ok) setGrowth(result.data.weeks);
  }, []);

  const loadActiveCommunities = useCallback(async () => {
    const result = await api<{ communities: ActiveCommunityEntry[] }>('/platform/active-communities');
    if (result.ok) setActiveCommunities(result.data.communities);
  }, []);

  const loadMaintenance = useCallback(async () => {
    const result = await api<PlatformMaintenanceSetting>('/platform/maintenance');
    if (result.ok) {
      setMaintenanceState(result.data);
      setMaintenanceSaved(result.data);
    }
  }, []);

  const loadBanner = useCallback(async () => {
    const result = await api<PlatformBannerSetting>('/platform/banner');
    if (result.ok) setBannerState(result.data);
  }, []);

  async function openAccount(id: string) {
    setAccountDetailError(undefined);
    const result = await api<AccountDetail>(`/platform/users/${id}`);
    if (!result.ok) {
      setAccountDetailError(result.message);
      return;
    }
    setAccountDetail(result.data);
    setCommunityDetail(undefined);
    setResetNotice(undefined);
    setNewEmail('');
    setEmailNotice(undefined);
  }

  /** Cambia el correo de la cuenta abierta en la ficha (a la dirección antigua le llega un aviso). */
  async function changeAccountEmail(event: FormEvent<HTMLFormElement>, detail: AccountDetail) {
    event.preventDefault();
    const email = newEmail.trim();
    if (!window.confirm(`¿Cambiar el correo de ${detail.user.displayName} de ${detail.user.email} a ${email}? Tendrá que entrar con el nuevo.`)) return;
    setEmailBusy(true);
    setAccountDetailError(undefined);
    setEmailNotice(undefined);
    const result = await api<{ user: AccountSummary; noticeSent: boolean }>(`/platform/users/${detail.user.id}/email`, {
      method: 'PATCH',
      body: { email },
    });
    setEmailBusy(false);
    if (!result.ok) {
      setAccountDetailError(result.message);
      return;
    }
    setAccountDetail({ ...detail, user: result.data.user });
    setNewEmail('');
    setEmailNotice(
      result.data.noticeSent
        ? 'Correo cambiado. A la dirección antigua le ha llegado un aviso; el nuevo queda sin confirmar.'
        : 'Correo cambiado (no se pudo avisar a la dirección antigua: el envío de correos no está configurado). El nuevo queda sin confirmar.',
    );
    await Promise.all([loadAccounts(), loadAuditLog()]);
  }

  /** Quita la verificación en dos pasos de la cuenta abierta en la ficha (si ha perdido el móvil). */
  async function resetTwoFactor(detail: AccountDetail) {
    if (!window.confirm(`¿Quitar la verificación en dos pasos de ${detail.user.email}? Podrá entrar solo con la contraseña hasta que la vuelva a activar.`)) return;
    setAccountDetailError(undefined);
    const result = await api(`/platform/users/${detail.user.id}/two-factor`, { method: 'DELETE' });
    if (!result.ok) {
      setAccountDetailError(result.message);
      return;
    }
    setAccountDetail({ ...detail, twoFactorEnabled: false });
    await loadAuditLog();
  }

  /** Envía a la cuenta abierta en la ficha un enlace para restablecer su contraseña. */
  async function sendPasswordReset(detail: AccountDetail) {
    const extra = resetCloseSessions ? ' y se cerrarán todas sus sesiones abiertas' : '';
    if (!window.confirm(`¿Enviar a ${detail.user.email} un enlace para poner una contraseña nueva${extra}?`)) return;
    setResetBusy(true);
    setAccountDetailError(undefined);
    setResetNotice(undefined);
    const result = await api<{ status: 'sent'; sessionsClosed: number }>(`/platform/users/${detail.user.id}/password-reset`, {
      method: 'POST',
      body: { closeSessions: resetCloseSessions },
    });
    setResetBusy(false);
    if (!result.ok) {
      setAccountDetailError(result.message);
      return;
    }
    const closed = result.data.sessionsClosed;
    setResetNotice(
      `Enlace enviado (vale 1 hora).${resetCloseSessions ? ` ${closed === 1 ? 'Se cerró 1 sesión' : `Se cerraron ${closed} sesiones`}.` : ''}`,
    );
    await loadAuditLog();
  }

  async function openCommunity(community: CommunitySummary) {
    setCommunityDetailError(undefined);
    const result = await api<CommunityOverviewData>(`/communities/${community.id}/overview`);
    if (!result.ok) {
      setCommunityDetailError(result.message);
      return;
    }
    setCommunityDetail({ community, overview: result.data });
    setAccountDetail(undefined);
  }

  async function promoteOwner(account: AccountSummary) {
    if (!window.confirm(`¿Nombrar propietaria a «${account.displayName}»? No se puede deshacer desde el panel.`)) return;
    const result = await api(`/platform/users/${account.id}/promote`, { method: 'PATCH' });
    if (!result.ok) {
      setAccountsError(result.message);
      return;
    }
    await Promise.all([loadAccounts(), loadAuditLog()]);
  }

  async function transferAdmin(community: CommunitySummary, newAdminUserId: string) {
    const result = await api(`/communities/${community.id}/admin`, { method: 'PATCH', body: { userId: newAdminUserId } });
    if (!result.ok) {
      setCommunityDetailError(result.message);
      return;
    }
    if (me) await loadCommunities(me.role);
    await Promise.all([loadAuditLog(), openCommunity(community)]);
  }

  async function deleteCommunity(community: CommunitySummary) {
    const typed = window.prompt(
      `Esto borra «${community.name}» y todo su contenido para siempre. Escribe su identificador (${community.slug}) para confirmarlo:`,
    );
    if (typed === null) return;
    const result = await api(`/communities/${community.id}`, { method: 'DELETE', body: { slug: typed } });
    if (!result.ok) {
      setLoadError(result.message);
      return;
    }
    setCommunityDetail(undefined);
    if (me) await loadCommunities(me.role);
    await Promise.all([loadStats(), loadAuditLog()]);
  }

  async function saveMaintenance(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Activarlo cierra todas las comunidades a la vez: mejor confirmarlo.
    if (maintenance.enabled && !maintenanceSaved?.enabled) {
      const ok = window.confirm(
        'Al activar el modo mantenimiento, todas las comunidades mostrarán la página de mantenimiento a todo el mundo salvo a las cuentas propietarias. ¿Activarlo?',
      );
      if (!ok) return;
    }
    setMaintenanceBusy(true);
    const result = await api<PlatformMaintenanceSetting>('/platform/maintenance', { method: 'PUT', body: maintenance });
    setMaintenanceBusy(false);
    if (!result.ok) {
      setAccountsError(result.message);
      return;
    }
    setMaintenanceState(result.data);
    setMaintenanceSaved(result.data);
    await loadAuditLog();
  }

  async function saveBanner(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBannerBusy(true);
    setBannerSaved(false);
    const result = await api<PlatformBannerSetting>('/platform/banner', { method: 'PUT', body: banner });
    setBannerBusy(false);
    if (!result.ok) {
      setAccountsError(result.message);
      return;
    }
    setBannerSaved(true);
    await loadAuditLog();
  }

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const result = await api<Me>('/auth/me');
      if (cancelled) return;
      if (!result.ok) {
        router.replace('/login');
        return;
      }
      setCsrfToken(result.data.csrfToken);
      setMe(result.data.user);
      await loadCommunities(result.data.user.role);
      if (result.data.user.role === 'owner') {
        await Promise.all([
          loadAccounts(),
          loadStats(),
          loadServiceStatus(),
          loadAuditLog(),
          loadGrowth(),
          loadActiveCommunities(),
          loadBanner(),
          loadMaintenance(),
        ]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    router,
    loadCommunities,
    loadAccounts,
    loadStats,
    loadServiceStatus,
    loadAuditLog,
    loadGrowth,
    loadActiveCommunities,
    loadBanner,
    loadMaintenance,
  ]);

  async function createCommunity(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setFormError(undefined);
    setCreated(undefined);
    const body: { slug: string; name: string; adminEmail?: string } = { slug, name };
    // Solo el propietario puede indicar otro administrador; para el resto es siempre su cuenta.
    if (me?.role === 'owner' && adminEmail.trim()) body.adminEmail = adminEmail;
    const result = await api<{ community: CreatedCommunity }>('/communities', { method: 'POST', body });
    setBusy(false);
    if (!result.ok) {
      setFormError(result.message);
      return;
    }
    setCreated(result.data.community);
    setSlug('');
    setName('');
    setAdminEmail('');
    if (me) {
      await loadCommunities(me.role);
      if (me.role === 'owner') await Promise.all([loadAccounts(), loadStats(), loadAuditLog()]);
    }
  }

  async function toggleStatus(community: CommunitySummary) {
    const status = community.status === 'active' ? 'suspended' : 'active';
    const result = await api(`/communities/${community.id}/status`, { method: 'PATCH', body: { status } });
    if (!result.ok) {
      setLoadError(result.message);
      return;
    }
    if (!me) return;
    await loadCommunities(me.role);
    if (me.role === 'owner') await Promise.all([loadStats(), loadAuditLog()]);
  }

  async function toggleCreator(account: AccountSummary) {
    const result = await api(`/platform/users/${account.id}`, {
      method: 'PATCH',
      body: { canCreateCommunities: !account.canCreateCommunities },
    });
    if (!result.ok) {
      setAccountsError(result.message);
      return;
    }
    await Promise.all([loadAccounts(), loadAuditLog()]);
  }

  async function toggleAccountStatus(account: AccountSummary) {
    const status = account.status === 'active' ? 'disabled' : 'active';
    const result = await api(`/platform/users/${account.id}/status`, { method: 'PATCH', body: { status } });
    if (!result.ok) {
      setAccountsError(result.message);
      return;
    }
    await Promise.all([loadAccounts(), loadStats(), loadAuditLog()]);
  }

  async function logout() {
    await api('/auth/logout', { method: 'POST' });
    setCsrfToken(undefined);
    router.replace('/login');
  }

  if (!me) {
    return (
      <main>
        <p className="notice">Cargando…</p>
      </main>
    );
  }

  const isOwner = me.role === 'owner';
  const nav: NavItem[] = [
    { href: '/panel', label: isOwner ? 'Panel central' : 'Mis comunidades' },
    { href: '/account', label: 'Mi cuenta' },
  ];
  const activeCount = communities.filter((community) => community.status === 'active').length;
  const memberTotal = communities.reduce((sum, community) => sum + community.memberCount, 0);

  return (
    <AppShell
      brand="Goblins"
      tagline={isOwner ? 'panel central' : 'tus comunidades'}
      user={{ name: me.displayName, avatarUrl: me.avatarUrl, role: isOwner ? 'propietario' : 'administrador' }}
      nav={nav}
      onLogout={logout}
    >
      <h1 className="hero-title">{isOwner ? 'Panel central' : 'Mis comunidades'}</h1>
      <p className="subtitle">Hola, {me.displayName}. Desde aquí cuidas de tus foros.</p>

      <div className="stats-row">
        <StatCard label="Comunidades" value={communities.length} note="en total" tone="lilac" />
        <StatCard label="Activas" value={activeCount} note="abiertas ahora" tone="orchid" />
        <StatCard label="Miembros" value={memberTotal} note="sumando todas" tone="periwinkle" />
      </div>

      <section>
        <h2>Nueva comunidad</h2>
        {!me.canCreateCommunities ? (
          <p className="notice">
            Todavía no tienes permiso para crear comunidades. Pídeselo al propietario de la plataforma; cuando te lo
            active, recarga esta página.
          </p>
        ) : (
        <form className="card form" onSubmit={createCommunity}>
          <label>
            Identificador (subdominio)
            <input
              required
              minLength={3}
              maxLength={63}
              pattern="[a-zA-Z0-9]([a-zA-Z0-9\-]*[a-zA-Z0-9])?"
              placeholder="mi-foro"
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
            />
          </label>
          <label>
            Nombre
            <input required maxLength={80} placeholder="Mi foro" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          {isOwner && (
            <label>
              Email del administrador <span className="muted">(opcional; por defecto, tu cuenta)</span>
              <input type="email" value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} />
            </label>
          )}
          {formError && <p className="error">{formError}</p>}
          {created && (
            <p className="success">
              Comunidad «{created.name}» creada en <code>{created.host}</code>.
            </p>
          )}
          <button type="submit" disabled={busy}>
            {busy ? 'Creando…' : 'Crear comunidad'}
          </button>
        </form>
        )}
      </section>

      <section>
        <h2>{isOwner ? 'Todas las comunidades' : 'Tus comunidades'}</h2>
        {loadError && <p className="error">{loadError}</p>}
        {communities.length === 0 && !loadError ? (
          <p className="muted">{isOwner ? 'Todavía no hay comunidades.' : 'Todavía no administras ninguna comunidad.'}</p>
        ) : (
          <div className="card table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Nombre</th>
                  <th>Dirección</th>
                  <th>Estado</th>
                  <th>Miembros</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {communities.map((community) => (
                  <tr key={community.id}>
                    <td>{community.name}</td>
                    <td>
                      <code>{community.primaryHost ?? '—'}</code>
                    </td>
                    <td>
                      <span className={`badge ${community.status}`}>
                        {community.status === 'active' ? 'Activa' : 'Suspendida'}
                      </span>
                    </td>
                    <td>{community.memberCount}</td>
                    <td className="actions">
                      {isOwner && (
                        <button type="button" className="secondary" onClick={() => openCommunity(community)}>
                          Ver
                        </button>
                      )}
                      <button type="button" className="secondary" onClick={() => toggleStatus(community)}>
                        {community.status === 'active' ? 'Suspender' : 'Reactivar'}
                      </button>
                      {isOwner && community.status === 'suspended' && (
                        <button type="button" className="danger" onClick={() => deleteCommunity(community)}>
                          Borrar
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {communityDetailError && <p className="error">{communityDetailError}</p>}
        {communityDetail && (
          <div className="card">
            <h3>{communityDetail.community.name}</h3>
            <p className="muted">
              {communityDetail.overview.topicsTotal} temas, {communityDetail.overview.postsTotal} mensajes
              {communityDetail.overview.lastActivityAt
                ? `, última actividad el ${new Date(communityDetail.overview.lastActivityAt).toLocaleString('es-ES')}`
                : ', sin actividad todavía'}
              .
            </p>
            <h4>Miembros recientes</h4>
            {communityDetail.overview.recentMembers.length === 0 ? (
              <p className="muted">Todavía no tiene miembros.</p>
            ) : (
              <ul className="plain-list">
                {communityDetail.overview.recentMembers.map((member) => (
                  <li key={member.userId}>
                    {member.displayName} — {member.role === 'admin' ? 'administra' : 'miembro'}
                    {member.role !== 'admin' && (
                      <button
                        type="button"
                        className="link-button"
                        onClick={() => transferAdmin(communityDetail.community, member.userId)}
                      >
                        Hacer administradora
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <button type="button" className="secondary" onClick={() => setCommunityDetail(undefined)}>
              Cerrar
            </button>
          </div>
        )}
      </section>
      {isOwner && (
        <section>
          <h2>Cuentas</h2>
          <input
            type="search"
            className="search-input"
            placeholder="Buscar por nombre o email…"
            value={accountSearch}
            onChange={(event) => setAccountSearch(event.target.value)}
          />
          {accountsError && <p className="error">{accountsError}</p>}
          {accounts.length === 0 && !accountsError ? (
            <p className="muted">Todavía no hay cuentas.</p>
          ) : (
            <div className="card table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Nombre</th>
                    <th>Email</th>
                    <th>Administra</th>
                    <th>Puede crear</th>
                    <th>Estado</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {accounts
                    .filter((account) => {
                      const query = accountSearch.trim().toLowerCase();
                      if (!query) return true;
                      return (
                        account.displayName.toLowerCase().includes(query) || account.email.toLowerCase().includes(query)
                      );
                    })
                    .map((account) => (
                    <tr key={account.id}>
                      <td>{account.displayName}</td>
                      <td>{account.email}</td>
                      <td>{account.adminOf}</td>
                      <td>
                        {account.isPlatformOwner ? (
                          <span className="badge active">Propietario</span>
                        ) : (
                          <span className={`badge ${account.canCreateCommunities ? 'active' : 'neutral'}`}>
                            {account.canCreateCommunities ? 'Sí' : 'No'}
                          </span>
                        )}
                      </td>
                      <td>
                        <span className={`badge ${account.status === 'active' ? 'active' : 'suspended'}`}>
                          {account.status === 'active' ? 'Activa' : 'Suspendida'}
                        </span>
                      </td>
                      <td className="actions">
                        <button type="button" className="secondary" onClick={() => openAccount(account.id)}>
                          Ver
                        </button>
                        {!account.isPlatformOwner && (
                          <>
                            <button type="button" className="secondary" onClick={() => toggleCreator(account)}>
                              {account.canCreateCommunities ? 'Retirar permiso' : 'Dar permiso'}
                            </button>
                            <button type="button" className="secondary" onClick={() => toggleAccountStatus(account)}>
                              {account.status === 'active' ? 'Suspender' : 'Reactivar'}
                            </button>
                            <button type="button" className="danger" onClick={() => promoteOwner(account)}>
                              Nombrar propietaria
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {accountDetailError && <p className="error">{accountDetailError}</p>}
          {accountDetail && (
            <div className="card">
              <h3>{accountDetail.user.displayName}</h3>
              <p className="muted">{accountDetail.user.email}</p>
              <h4>Comunidades</h4>
              {accountDetail.memberships.length === 0 ? (
                <p className="muted">No pertenece a ninguna comunidad.</p>
              ) : (
                <ul className="plain-list">
                  {accountDetail.memberships.map((membership) => (
                    <li key={membership.communityId}>
                      {membership.name} ({membership.slug}) — {membership.role === 'admin' ? 'administra' : 'miembro'}, comunidad{' '}
                      {membership.status === 'active' ? 'activa' : 'suspendida'}
                    </li>
                  ))}
                </ul>
              )}
              <h4>Verificación en dos pasos</h4>
              {accountDetail.twoFactorEnabled ? (
                <p>
                  <span className="badge active">Activada</span>{' '}
                  {accountDetail.user.id !== me?.id && (
                    <button type="button" className="secondary" onClick={() => resetTwoFactor(accountDetail)}>
                      Quitarla (si ha perdido el móvil)
                    </button>
                  )}
                </p>
              ) : (
                <p className="muted">Sin activar.</p>
              )}
              {accountDetail.user.id !== me?.id && (
                <>
                  <h4>Correo</h4>
                  <form className="inline-form" onSubmit={(event) => changeAccountEmail(event, accountDetail)}>
                    <input
                      type="email"
                      required
                      maxLength={254}
                      placeholder="correo-nuevo@ejemplo.com"
                      aria-label="Correo nuevo"
                      value={newEmail}
                      onChange={(event) => setNewEmail(event.target.value)}
                    />{' '}
                    <button type="submit" className="secondary" disabled={emailBusy || !newEmail.trim()}>
                      {emailBusy ? 'Cambiando…' : 'Cambiar correo'}
                    </button>
                  </form>
                  {emailNotice && <p className="success">{emailNotice}</p>}
                </>
              )}
              <h4>Contraseña</h4>
              {accountDetail.user.status === 'active' ? (
                <>
                  <p className="muted">
                    Le llega por correo un enlace (vale 1 hora) para poner una contraseña nueva. Hasta que la cambie, la de ahora sigue sirviendo.
                  </p>
                  <label>
                    <input type="checkbox" checked={resetCloseSessions} onChange={(event) => setResetCloseSessions(event.target.checked)} /> Cerrar
                    también todas sus sesiones abiertas
                  </label>
                  <p>
                    <button type="button" disabled={resetBusy} onClick={() => sendPasswordReset(accountDetail)}>
                      {resetBusy ? 'Enviando…' : 'Enviar enlace para restablecer la contraseña'}
                    </button>
                  </p>
                  {resetNotice && <p className="success">{resetNotice}</p>}
                </>
              ) : (
                <p className="muted">La cuenta está suspendida: reactívala para poder enviarle el enlace.</p>
              )}
              <button type="button" className="secondary" onClick={() => setAccountDetail(undefined)}>
                Cerrar
              </button>
            </div>
          )}
        </section>
      )}
      {isOwner && (
        <section>
          <h2>Escritorio</h2>
          <p className={`notice ${serviceStatus === 'error' ? 'error' : ''}`}>
            Estado de los servicios:{' '}
            {serviceStatus === 'cargando' ? 'comprobando…' : serviceStatus === 'ok' ? 'todo en orden.' : 'hay un problema con la base de datos o Redis.'}
          </p>
          {stats && (
            <div className="stats-row">
              <StatCard label="Cuentas" value={stats.accountsTotal} note={`${stats.accountsDisabled} suspendidas`} tone="lilac" />
              <StatCard
                label="Comunidades"
                value={stats.communitiesTotal}
                note={`${stats.communitiesSuspended} suspendidas`}
                tone="orchid"
              />
              <StatCard label="Temas y mensajes" value={stats.topicsTotal + stats.postsTotal} note="en toda la plataforma" tone="periwinkle" />
            </div>
          )}
          <h3>Aviso global</h3>
          <form className="card" onSubmit={saveBanner}>
            <label htmlFor="banner-message">Mensaje</label>
            <textarea
              id="banner-message"
              value={banner.message}
              maxLength={500}
              rows={2}
              onChange={(event) => setBannerState((current) => ({ ...current, message: event.target.value }))}
            />
            <label>
              <input
                type="checkbox"
                checked={banner.enabled}
                onChange={(event) => setBannerState((current) => ({ ...current, enabled: event.target.checked }))}
              />{' '}
              Mostrar este aviso en todas las comunidades
            </label>
            <button className="margen" type="submit" disabled={bannerBusy}>
              {bannerBusy ? 'Guardando…' : 'Guardar aviso'}
            </button>
            {bannerSaved && <span className="muted"> Guardado.</span>}
          </form>
          <h3>Modo mantenimiento</h3>
          <form className={`card${maintenanceSaved?.enabled ? ' maintenance-on' : ''}`} onSubmit={saveMaintenance}>
            <p className={maintenanceSaved?.enabled ? 'error' : 'muted'}>
              {maintenanceSaved?.enabled
                ? 'Activo: las comunidades muestran la página de mantenimiento a todo el mundo salvo a las cuentas propietarias.'
                : 'Apagado. Al activarlo, las comunidades se cierran para todos menos para las cuentas propietarias; el panel central sigue funcionando.'}
            </p>
            <label htmlFor="maintenance-message">Mensaje (vacío: «Estamos haciendo tareas de mantenimiento. Vuelve dentro de un rato.»)</label>
            <textarea
              id="maintenance-message"
              value={maintenance.message}
              maxLength={500}
              rows={2}
              onChange={(event) => setMaintenanceState((current) => ({ ...current, message: event.target.value }))}
            />
            <label>
              <input
                type="checkbox"
                checked={maintenance.enabled}
                onChange={(event) => setMaintenanceState((current) => ({ ...current, enabled: event.target.checked }))}
              />{' '}
              Activar el modo mantenimiento
            </label>
            <button className="margen" type="submit" disabled={maintenanceBusy}>
              {maintenanceBusy ? 'Guardando…' : 'Guardar'}
            </button>
            <p className="muted small-text">El cambio tarda unos segundos en llegar a todas las comunidades.</p>
          </form>
          <h3>Copia de seguridad</h3>
          <div className="card">
            <p className="muted">
              Descarga una copia de toda la plataforma: comunidades, cuentas, foros, temas, mensajes, personalización,
              biblioteca y ajustes (no entran las sesiones abiertas ni los enlaces de un solo uso). Es un archivo
              comprimido <code>.jsonl.gz</code>.
            </p>
            <p className="error small-text">
              Guárdala en un sitio seguro: contiene los correos y las contraseñas cifradas de todas las cuentas.
            </p>
            <a
              className="button-link margen"
              href="/api/v1/platform/backup"
              download
              onClick={() => window.setTimeout(() => void loadAuditLog(), 3000)}
            >
              Descargar copia
            </a>
            <p className="muted small-text">
              Para restaurarla: <code>pnpm db:restore archivo.jsonl.gz</code> contra una base de datos vacía. Si la
              plataforma crece mucho y la descarga se corta, haz la copia desde tu ordenador con{' '}
              <code>pnpm db:backup</code> (guía: <code>docs/copias-de-seguridad.md</code>).
            </p>
          </div>
          <h3>Crecimiento (últimas semanas)</h3>
          {growth.length === 0 ? (
            <p className="muted">Todavía no hay datos suficientes.</p>
          ) : (
            <div className="card table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Semana</th>
                    <th>Cuentas nuevas</th>
                    <th>Comunidades nuevas</th>
                  </tr>
                </thead>
                <tbody>
                  {growth.map((week) => (
                    <tr key={week.weekStart}>
                      <td>{new Date(week.weekStart).toLocaleDateString('es-ES')}</td>
                      <td>{week.accounts}</td>
                      <td>{week.communities}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <h3>Comunidades más activas</h3>
          {activeCommunities.length === 0 ? (
            <p className="muted">Todavía no hay actividad que mostrar.</p>
          ) : (
            <ul className="plain-list">
              {activeCommunities.map((community) => (
                <li key={community.id}>
                  {community.name} ({community.slug}) — {community.recentTopics} temas, {community.recentPosts} mensajes
                  {community.lastActivityAt
                    ? `, última actividad el ${new Date(community.lastActivityAt).toLocaleString('es-ES')}`
                    : ''}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {isOwner && <SecurityPanel onOpenAccount={(id) => void openAccount(id)} onChanged={() => void loadAuditLog()} />}
      {isOwner && <LibraryReview />}
      {isOwner && (
        <section>
          <h2>Registro</h2>
          {auditError && <p className="error">{auditError}</p>}
          {auditLog.length === 0 && !auditError ? (
            <p className="muted">Todavía no hay nada que registrar.</p>
          ) : (
            <div className="card table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Cuándo</th>
                    <th>Quién</th>
                    <th>Qué</th>
                  </tr>
                </thead>
                <tbody>
                  {auditLog.map((entry) => (
                    <tr key={entry.id}>
                      <td>{new Date(entry.createdAt).toLocaleString('es-ES')}</td>
                      <td>{entry.actorEmail ?? '—'}</td>
                      <td>
                        {AUDIT_LABELS[entry.action]} <code>{entry.targetId ?? entry.targetType}</code>
                        {typeof entry.detail.status === 'string' && ` → ${entry.detail.status}`}
                        {typeof entry.detail.canCreateCommunities === 'boolean' && (entry.detail.canCreateCommunities ? ' → sí' : ' → no')}
                        {typeof entry.detail.value === 'string' && ` (${entry.detail.value})`}
                        {typeof entry.detail.to === 'string' && ` → ${entry.detail.to}`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!auditDone && (
                <button type="button" className="secondary" onClick={() => loadAuditLog(auditLog[auditLog.length - 1]?.createdAt)}>
                  Cargar más
                </button>
              )}
            </div>
          )}
        </section>
      )}
    </AppShell>
  );
}
