'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { api, type Category, type DirectoryMember, type Forum } from '../lib/api';
import { userHref, useShortLinks } from '../lib/shortLinks';
import { ADMIN_SECTIONS } from './AdminTabs';
import type { NavItem } from './AppShell';
import { Avatar } from './Avatar';
import { Icon } from './Icon';

interface AdminLink {
  href: string;
  label: string;
  badge?: number;
}

/** Secciones que puede abrir quien mira: el Escritorio y las de sus herramientas (Moderación, si modera algo). */
export function visibleAdminLinks(tools: string[] | undefined, canModerate: boolean, openReports: number): AdminLink[] {
  const list = tools ?? [];
  const links: AdminLink[] = [];
  if (list.length > 0 || canModerate) links.push({ href: '/admin', label: 'Escritorio' });
  for (const section of ADMIN_SECTIONS) {
    const allowed =
      list.includes(section.tool) ||
      (section.alsoTool !== undefined && list.includes(section.alsoTool)) ||
      (section.href === '/moderacion' && canModerate);
    if (!allowed) continue;
    links.push({ href: section.href, label: section.label, badge: section.href === '/moderacion' ? openReports : undefined });
  }
  return links;
}

/**
 * Páginas que ocupan toda la pantalla (modo foco): sin barra superior y con la barra lateral
 * plegada, que se abre como un cajón. La página la abre con useAdminMenu().
 */
const FOCUS_PATHS = ['/admin/personalizacion'];

export function isFocusPath(pathname: string): boolean {
  return FOCUS_PATHS.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

/** Abrir la barra lateral de Administración desde una página en modo foco (undefined fuera del marco). */
const AdminMenuContext = createContext<(() => void) | undefined>(undefined);
export function useAdminMenu(): (() => void) | undefined {
  return useContext(AdminMenuContext);
}

function isLinkActive(pathname: string, href: string): boolean {
  if (href === '/admin') return pathname === '/admin';
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** El goblin del icono de la comunidad: un cuadradito verde con orejas y ojos. Solo formas CSS. */
function GoblinMark() {
  return (
    <span className="admin-goblin" aria-hidden="true">
      <span className="ear left" />
      <span className="ear right" />
      <span className="eye left" />
      <span className="eye right" />
    </span>
  );
}

interface SearchResult {
  key: string;
  kind: string;
  label: string;
  href: string;
}

/**
 * Buscador de la barra superior: secciones y foros (al momento) y miembros (por la API, con una
 * pequeña espera). Ctrl K (o Cmd K) lo enfoca desde cualquier sitio; flechas y Enter para elegir.
 */
function AdminSearch({ links, forums }: { links: AdminLink[]; forums: Forum[] }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [members, setMembers] = useState<DirectoryMember[]>([]);
  const [selected, setSelected] = useState(0);
  useShortLinks();

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        input.current?.focus();
        input.current?.select();
        setOpen(true);
      }
    };
    const onDown = (event: MouseEvent) => {
      if (box.current && !box.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  }, []);

  const term = query.trim();
  useEffect(() => {
    if (term.length < 2) {
      setMembers([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void api<{ members: DirectoryMember[] }>(`/directory?buscar=${encodeURIComponent(term)}&limit=5`).then((result) => {
        if (!cancelled && result.ok) setMembers(result.data.members);
      });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [term]);

  const results = useMemo((): SearchResult[] => {
    if (!term) return [];
    const needle = term.toLocaleLowerCase('es');
    const has = (text: string) => text.toLocaleLowerCase('es').includes(needle);
    return [
      ...links.filter((link) => has(link.label)).map((link) => ({ key: `s${link.href}`, kind: 'Sección', label: link.label, href: link.href })),
      ...forums
        .filter((forum) => has(forum.name))
        .slice(0, 5)
        .map((forum) => ({ key: `f${forum.id}`, kind: 'Foro', label: forum.name, href: `/forums/${forum.id}` })),
      ...members.map((member) => ({ key: `m${member.id}`, kind: 'Miembro', label: member.displayName, href: userHref(member.id) })),
    ];
  }, [term, links, forums, members]);

  useEffect(() => setSelected(0), [term]);

  function go(result: SearchResult) {
    setOpen(false);
    setQuery('');
    router.push(result.href);
  }

  function onKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Escape') {
      setOpen(false);
      input.current?.blur();
    } else if (event.key === 'ArrowDown' && results.length > 0) {
      event.preventDefault();
      setSelected((selected + 1) % results.length);
    } else if (event.key === 'ArrowUp' && results.length > 0) {
      event.preventDefault();
      setSelected((selected - 1 + results.length) % results.length);
    } else if (event.key === 'Enter' && results[selected]) {
      event.preventDefault();
      go(results[selected]);
    }
  }

  return (
    <div className="admin-search" ref={box}>
      <label className="admin-search-field">
        <Icon name="search" size={15} />
        <span className="visually-hidden">Buscar en Administración</span>
        <input
          ref={input}
          type="search"
          value={query}
          placeholder="Buscar miembros, foros o ajustes…"
          autoComplete="off"
          role="combobox"
          aria-expanded={open && results.length > 0}
          aria-controls="admin-search-results"
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
        />
        <kbd>Ctrl K</kbd>
      </label>
      {open && term && (
        <ul id="admin-search-results" className="admin-search-results" role="listbox">
          {results.length === 0 ? (
            <li className="admin-search-empty">{term.length < 2 ? 'Escribe un poco más…' : 'Sin resultados'}</li>
          ) : (
            results.map((result, index) => (
              <li key={result.key} role="option" aria-selected={index === selected}>
                <button
                  type="button"
                  className={index === selected ? 'selected' : undefined}
                  onMouseEnter={() => setSelected(index)}
                  onClick={() => go(result)}
                >
                  <span className="admin-search-kind">{result.kind}</span>
                  {result.label}
                </button>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}

/**
 * Marco de Administración (diseño «Estudio»): barra lateral propia con las secciones, los foros y
 * accesos rápidos; arriba, migas, buscador y la cuenta. En el móvil la barra pasa arriba y se
 * despliega con un botón.
 */
export function AdminShell({
  communityName,
  user,
  tools,
  canModerate,
  openReports,
  userMenu,
  onLogout,
  children,
}: {
  communityName: string;
  user: { name: string; role: string; avatarUrl?: string };
  tools: string[] | undefined;
  canModerate: boolean;
  openReports: number;
  userMenu: NavItem[];
  onLogout: () => void;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [categories, setCategories] = useState<Category[]>([]);
  const [forums, setForums] = useState<Forum[]>([]);
  const userBox = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void Promise.all([api<{ categories: Category[] }>('/categories'), api<{ forums: Forum[] }>('/forums')]).then(([cats, fors]) => {
      if (cats.ok) setCategories(cats.data.categories);
      if (fors.ok) setForums(fors.data.forums);
    });
  }, []);

  useEffect(() => {
    setOpen(false);
    setMenuOpen(false);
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

  const focus = isFocusPath(pathname);

  // En modo foco la barra lateral es un cajón: Escape lo cierra.
  useEffect(() => {
    if (!focus || !open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [focus, open]);

  const links = visibleAdminLinks(tools, canModerate, openReports);
  const current = links.find((link) => isLinkActive(pathname, link.href));
  const sortedCategories = [...categories].sort((a, b) => a.position - b.position);

  return (
    <AdminMenuContext.Provider value={() => setOpen(true)}>
    <div className={focus ? 'admin-shell admin-focus' : 'admin-shell'}>
      {focus && open && <div className="admin-drawer-backdrop" aria-hidden="true" onClick={() => setOpen(false)} />}
      <aside className={open ? 'admin-side open' : 'admin-side'}>
        <div className="admin-side-head">
          <Link href="/admin" className="admin-brand plain">
            <GoblinMark />
            <span>{communityName}</span>
          </Link>
          <button type="button" className="admin-menu-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? 'Cerrar' : 'Menú'}
          </button>
        </div>
        <div className="admin-side-body">
          <p className="admin-side-label">Administración</p>
          <nav className="admin-nav" aria-label="Administración">
            {links.map((link) => {
              const active = isLinkActive(pathname, link.href);
              return (
                <Link key={link.href} href={link.href} className={active ? 'active' : undefined} aria-current={active ? 'page' : undefined}>
                  {link.label}
                  {link.badge ? <span className="admin-count">{link.badge > 99 ? '99+' : link.badge}</span> : null}
                </Link>
              );
            })}
          </nav>
          {sortedCategories.length > 0 && links.length > 0 && (
            <>
              <p className="admin-side-label">Estructura</p>
              <nav className="admin-nav admin-tree" aria-label="Categorías">
                {sortedCategories.map((category) => (
                  <Link key={category.id} href={`/admin#categoria-${category.id}`}>
                    {category.name}
                  </Link>
                ))}
              </nav>
            </>
          )}
          <p className="admin-side-label">Accesos rápidos</p>
          <nav className="admin-nav" aria-label="Accesos rápidos">
            {tools?.includes('customization.edit') && <Link href="/admin/personalizacion">Plantillas</Link>}
            {tools?.includes('prefixes.manage') && <Link href="/admin/prefijos">Prefijos de tema</Link>}
            <Link href="/">Volver al foro</Link>
          </nav>
        </div>
      </aside>

      <div className="admin-main">
        {!focus && (
        <header className="admin-top">
          <p className="admin-crumbs">
            <Link href="/admin">Administración</Link>
            {current && current.href !== '/admin' ? (
              <>
                {' / '}
                <strong>{current.label}</strong>
              </>
            ) : (
              <>
                {' / '}
                <strong>Escritorio</strong>
              </>
            )}
          </p>
          <AdminSearch links={links} forums={forums} />
          <div className="admin-user" ref={userBox}>
            <button type="button" className="admin-user-button" aria-expanded={menuOpen} aria-controls="admin-user-menu" onClick={() => setMenuOpen(!menuOpen)}>
              <Avatar name={user.name} url={user.avatarUrl} size="sm" />
              <span>{user.name}</span>
            </button>
            {menuOpen && (
              <nav id="admin-user-menu" className="admin-user-menu" aria-label="Tu cuenta">
                {userMenu.map((item) => (
                  <Link key={item.href} href={item.href}>
                    {item.label}
                  </Link>
                ))}
                <button type="button" className="link-button" onClick={onLogout}>
                  Salir
                </button>
              </nav>
            )}
          </div>
        </header>
        )}
        <div className="admin-content">{children}</div>
      </div>
    </div>
    </AdminMenuContext.Provider>
  );
}
