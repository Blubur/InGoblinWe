'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { AccountForms } from '../../components/AccountForms';
import { AppShell } from '../../components/AppShell';
import { CommunityShell } from '../../components/CommunityShell';
import { api, setCsrfToken, type Me, type TenantInfo } from '../../lib/api';

/**
 * La misma ruta sirve en las dos partes de Goblins: dentro de una comunidad usa el marco del
 * foro; en el panel central, uno propio con vuelta al panel.
 */
export default function AccountPage() {
  const [kind, setKind] = useState<'community' | 'platform' | undefined>();
  const [problem, setProblem] = useState<string | undefined>();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const tenant = await api<TenantInfo>('/tenant');
      if (cancelled) return;
      if (!tenant.ok) return setProblem(tenant.message);
      setKind(tenant.data.kind);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (problem) {
    return (
      <main>
        <p className="error">{problem}</p>
      </main>
    );
  }
  if (!kind) {
    return (
      <main>
        <p className="notice">Cargando…</p>
      </main>
    );
  }
  if (kind === 'community') {
    return (
      <CommunityShell>
        {() => (
          <>
            <p className="crumbs">
              <Link href="/">Inicio</Link>
              {' › Mi cuenta'}
            </p>
            <AccountForms />
          </>
        )}
      </CommunityShell>
    );
  }
  return <PlatformAccount />;
}

function PlatformAccount() {
  const router = useRouter();
  const [me, setMe] = useState<Me['user'] | undefined>();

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
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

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

  return (
    <AppShell
      brand="Goblins"
      tagline="panel central"
      user={{ name: me.displayName, avatarUrl: me.avatarUrl, role: me.role === 'owner' ? 'propietario' : 'administrador' }}
      nav={[
        { href: '/panel', label: me.role === 'owner' ? 'Panel central' : 'Mis comunidades' },
        { href: '/account', label: 'Mi cuenta' },
      ]}
      onLogout={logout}
    >
      <AccountForms />
    </AppShell>
  );
}
