'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { useAdminTools } from './CommunityShell';

/** Secciones de Administración y la herramienta (permiso de comunidad) que abre cada una. */
export const ADMIN_SECTIONS = [
  { href: '/admin/groups', label: 'Grupos', tool: 'groups.manage' },
  { href: '/admin/permissions', label: 'Permisos', tool: 'access.manage' },
  { href: '/admin/prefijos', label: 'Prefijos', tool: 'prefixes.manage' },
  { href: '/admin/campos', label: 'Campos de perfil', tool: 'profile_fields.manage' },
  { href: '/admin/personalizacion', label: 'Personalización', tool: 'customization.edit' },
  { href: '/admin/extensiones', label: 'Extensiones', tool: 'extensions.manage' },
  { href: '/admin/dados', label: 'Dados', tool: 'dice.manage' },
  { href: '/admin/economia', label: 'Puntos y tienda', tool: 'economy.manage' },
  { href: '/moderacion', label: 'Moderación', tool: 'moderation.manage' },
] as const;

/** Migas y pestañas comunes de las páginas de administración: solo las secciones que puede abrir quien mira. */
export function AdminTabs() {
  const pathname = usePathname();
  const tools = useAdminTools() ?? [];
  const sections = ADMIN_SECTIONS.filter((section) => tools.includes(section.tool));
  const current = ADMIN_SECTIONS.find((section) => pathname.startsWith(section.href));
  return (
    <>
      <p className="crumbs">
        <Link href="/">Inicio</Link>
        {' › '}
        <Link href="/admin">Administración</Link>
        {current ? ` › ${current.label}` : ''}
      </p>
      <nav className="admin-tabs" aria-label="Administración">
        {sections.map((section) => {
          const active = section === current;
          return (
            <Link
              key={section.href}
              href={section.href}
              className={active ? 'admin-tab active' : 'admin-tab'}
              aria-current={active ? 'page' : undefined}
            >
              {section.label}
            </Link>
          );
        })}
      </nav>
    </>
  );
}

/**
 * Una sección de Administración: pestañas y el contenido si quien mira tiene su herramienta (los
 * administradores, todas). La API lo comprueba igualmente en cada operación.
 */
export function AdminSection({ tool, denied, children }: { tool: string; denied: string; children: ReactNode }) {
  const tools = useAdminTools();
  return (
    <>
      <AdminTabs />
      {tools === undefined ? <p className="notice">Cargando…</p> : tools.includes(tool) ? children : <p className="error">{denied}</p>}
    </>
  );
}

/** /admin: lleva a la primera sección que puede abrir quien mira. */
export function AdminHome() {
  const router = useRouter();
  const tools = useAdminTools();
  const first = ADMIN_SECTIONS.find((section) => tools?.includes(section.tool));
  useEffect(() => {
    if (first) router.replace(first.href);
  }, [first, router]);
  if (tools === undefined || first) return <p className="notice">Cargando…</p>;
  return (
    <>
      <AdminTabs />
      <p className="notice">No tienes ninguna herramienta de administración en esta comunidad.</p>
    </>
  );
}
