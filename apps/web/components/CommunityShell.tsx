'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { api, setCsrfToken, type Me, type TenantInfo } from '../lib/api';
import { AppShell, type NavItem } from './AppShell';

export type Session = Me['user'];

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
      const me = await api<Me>('/auth/me');
      if (cancelled) return;
      if (!me.ok) {
        router.replace('/login');
        return;
      }
      setCsrfToken(me.data.csrfToken);
      setSession(me.data.user);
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
  if (!session || !communityName) {
    return (
      <main>
        <p className="notice">Cargando…</p>
      </main>
    );
  }

  const nav: NavItem[] = [
    { href: '/', label: 'Inicio', match: ['/forums', '/topics'] },
    { href: `/users/${session.id}`, label: 'Mi perfil' },
    { href: '/account', label: 'Mi cuenta' },
  ];
  if (session.role === 'admin') {
    nav.push({ href: '/admin/groups', label: 'Grupos' }, { href: '/admin/permissions', label: 'Permisos' });
  }

  return (
    <AppShell
      brand={communityName}
      tagline="comunidad"
      user={{ name: session.displayName, avatarUrl: session.avatarUrl, role: session.role === 'admin' ? 'administrador' : 'miembro' }}
      nav={nav}
      onLogout={logout}
    >
      {children(session)}
    </AppShell>
  );
}
