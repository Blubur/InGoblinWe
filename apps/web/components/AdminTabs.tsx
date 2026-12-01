'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

export const ADMIN_SECTIONS = [
  { href: '/admin/groups', label: 'Grupos' },
  { href: '/admin/permissions', label: 'Permisos' },
  { href: '/admin/prefijos', label: 'Prefijos' },
  { href: '/admin/campos', label: 'Campos de perfil' },
  { href: '/admin/personalizacion', label: 'Personalización' },
] as const;

/** Migas y pestañas comunes de las páginas de administración de la comunidad. */
export function AdminTabs() {
  const pathname = usePathname();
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
        {ADMIN_SECTIONS.map((section) => {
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
