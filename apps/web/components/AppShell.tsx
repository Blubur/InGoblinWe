'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { Avatar } from './Avatar';
import { Icon, type IconName } from './Icon';

export interface NavItem {
  href: string;
  label: string;
  /** Otras rutas (por prefijo) en las que este enlace se marca como activo. */
  match?: string[];
  /** Icono en lugar del hexágono pequeño. */
  icon?: IconName;
  /** Número a la derecha (por ejemplo, avisos sin leer). 0 o nada: no se muestra. */
  badge?: number;
}

/**
 * Marco de toda la aplicación: barra lateral con el nombre del sitio, quién eres y la
 * navegación; a la derecha, el contenido. En el móvil la barra pasa arriba y se despliega
 * con un botón.
 */
export function AppShell({
  brand,
  tagline,
  user,
  nav,
  onLogout,
  children,
}: {
  brand: string;
  tagline?: string;
  user: { name: string; role: string; avatarUrl?: string };
  nav: NavItem[];
  onLogout: () => void;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const brandInitial = [...brand.trim()][0]?.toUpperCase() ?? 'G';

  function isActive(item: NavItem): boolean {
    if (pathname === item.href) return true;
    if (item.href !== '/' && item.href !== '/panel' && pathname.startsWith(`${item.href}/`)) return true;
    return (item.match ?? []).some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
  }

  return (
    <div className="app">
      <aside className={open ? 'sidebar open' : 'sidebar'}>
        <div className="sidebar-head">
          <Link href={nav[0]?.href ?? '/'} className="brand plain">
            <span className="logo hex" aria-hidden="true">
              {brandInitial}
            </span>
            <span className="brand-text">
              <strong>{brand}</strong>
              {tagline && <small>{tagline}</small>}
            </span>
          </Link>
          <button
            type="button"
            className="menu-toggle secondary"
            aria-expanded={open}
            aria-label="Abrir o cerrar el menú"
            onClick={() => setOpen(!open)}
          >
            {open ? 'Cerrar' : 'Menú'}
          </button>
        </div>

        <div className="sidebar-body">
          <div className="usercard">
            <Avatar name={user.name} url={user.avatarUrl} />
            <div>
              <strong>{user.name}</strong>
              <small>{user.role}</small>
            </div>
          </div>

          <nav className="sidenav" aria-label="Principal">
            {nav.map((item) => {
              const active = isActive(item);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={active ? 'active' : undefined}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => setOpen(false)}
                >
                  {item.icon ? <Icon name={item.icon} size={14} /> : <span className="pip hex" aria-hidden="true" />}
                  {item.label}
                  {item.badge ? (
                    <span className="nav-badge" aria-label={`${item.badge} sin leer`}>
                      {item.badge > 99 ? '99+' : item.badge}
                    </span>
                  ) : null}
                </Link>
              );
            })}
          </nav>

          <button type="button" className="secondary logout" onClick={onLogout}>
            Salir
          </button>
        </div>
      </aside>

      <div className="app-main">{children}</div>
    </div>
  );
}

/** Tarjeta de cifra: el número va dentro de un dado hexagonal, sobre un degradado lila. */
export function StatCard({
  label,
  value,
  note,
  tone,
}: {
  label: string;
  value: string | number;
  note?: string;
  tone: 'lilac' | 'orchid' | 'periwinkle';
}) {
  const text = String(value);
  return (
    <div className={`stat-card ${tone}`}>
      <span className={text.length > 3 ? 'd20 hex long' : 'd20 hex'}>{text}</span>
      <p className="stat-label">{label}</p>
      {note && <p className="stat-note">{note}</p>}
    </div>
  );
}
