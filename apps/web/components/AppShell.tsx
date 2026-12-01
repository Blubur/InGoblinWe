'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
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

/** Si un enlace está activo en la ruta actual (la propia, sus subpáginas o las de match). */
export function isNavActive(pathname: string, item: NavItem): boolean {
  if (pathname === item.href) return true;
  if (item.href !== '/' && item.href !== '/panel' && pathname.startsWith(`${item.href}/`)) return true;
  return (item.match ?? []).some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

/**
 * Piezas de la barra lateral para una plantilla (templates/barra_lateral.html): los componentes
 * interactivos y la barra de Goblins entera (standard), por si la plantilla no está o falla.
 */
export interface SidebarParts {
  boton_menu: ReactNode;
  cuenta: ReactNode;
  salir: ReactNode;
  extra: ReactNode;
  standard: ReactNode;
}

/**
 * Marco de toda la aplicación: barra lateral con el nombre del sitio, quién eres y la
 * navegación; a la derecha, el contenido. En el móvil la barra pasa arriba y se despliega
 * con un botón.
 *
 * Con userMenu, la tarjeta de la persona abre un menú (sus páginas y «Salir»); quick son
 * iconos con número junto a la tarjeta (avisos, mensajes). Sin userMenu, «Salir» va abajo.
 */
export function AppShell({
  brand,
  tagline,
  user,
  nav,
  userMenu,
  quick,
  sidebarExtra,
  sidebarTemplate,
  onLogout,
  children,
}: {
  brand: string;
  tagline?: string;
  user: { name: string; role: string; avatarUrl?: string };
  nav: NavItem[];
  userMenu?: NavItem[];
  quick?: NavItem[];
  /** Contenido extra bajo la navegación (la zona «sidebar» de la comunidad). */
  sidebarExtra?: ReactNode;
  /** Pinta el interior de la barra lateral con una plantilla (si no, la de Goblins). */
  sidebarTemplate?: (parts: SidebarParts) => ReactNode;
  onLogout: () => void;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const userBox = useRef<HTMLDivElement>(null);

  // El menú de la persona se cierra al cambiar de página, al pulsar fuera o con Escape.
  // En el móvil, la barra también se cierra al cambiar de página (vale para los enlaces de una plantilla).
  useEffect(() => {
    setMenuOpen(false);
    setOpen(false);
  }, [pathname]);
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (event: MouseEvent) => {
      if (userBox.current && !userBox.current.contains(event.target as Node)) setMenuOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);
  const brandInitial = [...brand.trim()][0]?.toUpperCase() ?? 'G';

  const isActive = (item: NavItem) => isNavActive(pathname, item);

  const toggle = (
    <button
      type="button"
      className="menu-toggle secondary"
      aria-expanded={open}
      aria-label="Abrir o cerrar el menú"
      onClick={() => setOpen(!open)}
    >
      {open ? 'Cerrar' : 'Menú'}
    </button>
  );

  const account = userMenu ? (
    <div className="userbox" ref={userBox}>
      <div className="usercard-row">
        <button
          type="button"
          className="usercard usercard-button"
          aria-expanded={menuOpen}
          aria-controls="user-menu"
          onClick={() => setMenuOpen(!menuOpen)}
        >
          <Avatar name={user.name} url={user.avatarUrl} />
          <div>
            <strong>{user.name}</strong>
            <small>{user.role}</small>
          </div>
          <span className={menuOpen ? 'caret up' : 'caret'} aria-hidden="true">
            ▾
          </span>
        </button>
        {quick && quick.length > 0 && (
          <div className="quick-links">
            {quick.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={isActive(item) ? 'quick-link active' : 'quick-link'}
                aria-label={item.badge ? `${item.label}: ${item.badge} sin leer` : item.label}
                title={item.label}
                onClick={() => setOpen(false)}
              >
                <Icon name={item.icon ?? 'bell'} size={18} />
                {item.badge ? <span className="quick-badge">{item.badge > 99 ? '99+' : item.badge}</span> : null}
              </Link>
            ))}
          </div>
        )}
      </div>
      {menuOpen && (
        <nav id="user-menu" className="user-menu" aria-label="Tu cuenta">
          {userMenu.map((item) => (
            <Link key={item.href} href={item.href} className={isActive(item) ? 'active' : undefined} onClick={() => setOpen(false)}>
              {item.label}
            </Link>
          ))}
          <button type="button" className="link-button" onClick={onLogout}>
            Salir
          </button>
        </nav>
      )}
    </div>
  ) : (
    <div className="usercard">
      <Avatar name={user.name} url={user.avatarUrl} />
      <div>
        <strong>{user.name}</strong>
        <small>{user.role}</small>
      </div>
    </div>
  );

  const logout = (
    <button type="button" className="secondary logout" onClick={onLogout}>
      Salir
    </button>
  );

  const standard = (
    <>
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
        {toggle}
      </div>

      <div className="sidebar-body">
        {account}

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

        {sidebarExtra}

        {!userMenu && logout}
      </div>
    </>
  );

  // Administración y el panel central usan casi todo el ancho (el editor necesita sitio).
  const wide = ['/admin', '/panel'].some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));

  return (
    <div className={wide ? 'app app-wide' : 'app'}>
      <aside className={open ? 'sidebar open' : 'sidebar'}>
        {sidebarTemplate ? sidebarTemplate({ boton_menu: toggle, cuenta: account, salir: logout, extra: sidebarExtra, standard }) : standard}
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
