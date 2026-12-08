'use client';

import Link from 'next/link';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useAdminMenu, useAdminSearch } from '../AdminShell';
import { Icon } from '../Icon';

/*
 * Piezas comunes de Administración, con el mismo diseño que Personalización:
 *
 *   <Workspace title="Grupos" actions={…} help={…}>        barra superior única (+ pestañas)
 *     <WsSplit list={<WsList …>…</WsList>}>                 lista a la izquierda
 *       <WsPane title="…" actions={…}>…</WsPane>            detalle a la derecha (con scroll propio)
 *     </WsSplit>
 *   </Workspace>
 *
 * o, sin lista, <WsPage> (una columna con scroll propio). Dentro, <WsCard> para cada bloque.
 * Los avisos van con useWs(): notify('Guardado') / fail('No se pudo…'), flotando abajo a la derecha.
 */

interface WsContextValue {
  /** Aviso corto que se va solo. */
  notify: (message: string) => void;
  /** Error que se queda hasta cerrarlo. */
  fail: (message: string) => void;
}

const WsContext = createContext<WsContextValue>({ notify: () => undefined, fail: () => undefined });

/** Avisos flotantes de Administración (notify / fail), desde cualquier parte de una sección. */
export function useWs(): WsContextValue {
  return useContext(WsContext);
}

/** Los avisos flotantes: los pone el marco de Administración (AdminShell) para todas las secciones. */
export function WsToastProvider({ children }: { children: ReactNode }) {
  const [notice, setNotice] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();
  const timer = useRef<number | undefined>(undefined);

  const notify = useCallback((message: string) => {
    setNotice(message);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setNotice(undefined), 2600);
  }, []);
  const fail = useCallback((message: string) => setError(message), []);
  const value = useMemo(() => ({ notify, fail }), [notify, fail]);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  return (
    <WsContext.Provider value={value}>
      {children}
      {(error || notice) && (
        <div className="ws ws-toast-layer">
          <div className="ws-toasts" aria-live="polite">
            {error && (
              <div className="ws-toast error-toast" role="alert">
                <span>{error}</span>
                <button type="button" className="ws-plain ws-icon-button" aria-label="Cerrar" onClick={() => setError(undefined)}>
                  <Icon name="x" size={14} />
                </button>
              </div>
            )}
            {notice && <div className="ws-toast">{notice}</div>}
          </div>
        </div>
      )}
    </WsContext.Provider>
  );
}

/**
 * Menú desplegable: un botón y un panel que se cierra al elegir, al pulsar fuera o con Escape.
 * children recibe close() para cerrarlo desde cada opción.
 */
export function Menu({
  label,
  title,
  className = 'secondary small',
  align = 'right',
  children,
}: {
  label: ReactNode;
  title?: string;
  className?: string;
  align?: 'left' | 'right';
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (box.current && !box.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return (
    <div className="ws-menu" ref={box}>
      <button type="button" className={className} title={title} aria-label={title} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        {label}
      </button>
      {open && (
        <div className={`ws-menu-panel ${align}`} role="menu">
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

/** Una opción de Menu. */
export function MenuItem({
  onSelect,
  close,
  children,
  danger,
  disabled,
}: {
  onSelect: () => void;
  close: () => void;
  children: ReactNode;
  danger?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      className={danger ? 'ws-plain ws-menu-item danger' : 'ws-plain ws-menu-item'}
      onClick={() => {
        close();
        onSelect();
      }}
    >
      {children}
    </button>
  );
}

export interface WsTab<T extends string = string> {
  key: T;
  label: string;
  badge?: number;
}

/**
 * Marco de una sección: barra superior (menú de Administración, título, lo que se pase en
 * `extra`, acciones, buscar y ayuda), pestañas opcionales debajo, el cuerpo, la barra de estado
 * opcional y los avisos flotantes.
 */
export function Workspace<T extends string = string>({
  title,
  extra,
  actions,
  tabs,
  tab,
  onTab,
  help,
  status,
  children,
}: {
  title: string;
  extra?: ReactNode;
  actions?: ReactNode;
  tabs?: readonly WsTab<T>[];
  tab?: T;
  onTab?: (key: T) => void;
  help?: ReactNode;
  status?: ReactNode;
  children: ReactNode;
}) {
  const openAdminMenu = useAdminMenu();
  const openSearch = useAdminSearch();
  const [helpOpen, setHelpOpen] = useState(false);

  useEffect(() => {
    if (!helpOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setHelpOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [helpOpen]);

  return (
    <div className="ws">
      <header className="ws-top">
        {openAdminMenu ? (
          <button type="button" className="ws-plain ws-icon-button" title="Menú de Administración" aria-label="Menú de Administración" onClick={openAdminMenu}>
            <Icon name="menu" size={18} />
          </button>
        ) : (
          <Link href="/admin" className="ws-icon-button" aria-label="Volver a Administración">
            <Icon name="arrow-left" size={18} />
          </Link>
        )}
        <h2 className="ws-title">{title}</h2>
        {extra}
        <div className="ws-top-actions">
          {actions}
          {openSearch && (
            <button type="button" className="ws-plain ws-icon-button" title="Buscar (Ctrl K)" aria-label="Buscar en Administración" onClick={openSearch}>
              <Icon name="search" size={17} />
            </button>
          )}
          {help && (
            <button
              type="button"
              className={helpOpen ? 'ws-plain ws-icon-button pressed' : 'ws-plain ws-icon-button'}
              title="Ayuda"
              aria-label="Ayuda"
              aria-pressed={helpOpen}
              onClick={() => setHelpOpen(!helpOpen)}
            >
              <Icon name="info" size={18} />
            </button>
          )}
        </div>
      </header>

      {tabs && tabs.length > 0 && (
        <nav className="ws-tabs ws-section-tabs" role="tablist" aria-label={`Secciones de ${title}`}>
          {tabs.map((item) => (
            <div key={item.key} className={item.key === tab ? 'ws-tab active' : 'ws-tab'}>
              <button type="button" role="tab" aria-selected={item.key === tab} className="ws-plain" onClick={() => onTab?.(item.key)}>
                {item.label}
                {item.badge ? <span className="ws-tab-count">{item.badge > 99 ? '99+' : item.badge}</span> : null}
              </button>
            </div>
          ))}
        </nav>
      )}

      <div className="ws-stage">
        {children}
        {help && helpOpen && (
          <aside className="ws-side" aria-label="Ayuda">
            <div className="ws-side-head">
              <strong>Ayuda · {title}</strong>
              <button type="button" className="ws-plain ws-icon-button" aria-label="Cerrar" onClick={() => setHelpOpen(false)}>
                <Icon name="x" size={16} />
              </button>
            </div>
            <div className="ws-side-body ws-help">{help}</div>
          </aside>
        )}
      </div>

      {status && <footer className="ws-statusbar">{status}</footer>}
    </div>
  );
}

/** Lista a la izquierda (se pliega en el móvil) y el detalle a la derecha. */
export function WsSplit({ list, children }: { list: ReactNode; children: ReactNode }) {
  return (
    <div className="ws-body">
      {list}
      {children}
    </div>
  );
}

/**
 * La lista de la izquierda: cabecera (título, número y acciones), buscador opcional y elementos.
 * En pantallas estrechas se pliega tras un botón con `narrowLabel`.
 */
export function WsList({
  title,
  count,
  actions,
  filter,
  onFilter,
  filterPlaceholder = 'Filtrar…',
  narrowLabel,
  children,
}: {
  title: string;
  count?: number;
  actions?: ReactNode;
  filter?: string;
  onFilter?: (value: string) => void;
  filterPlaceholder?: string;
  narrowLabel?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <nav className={open ? 'ws-explorer open' : 'ws-explorer'} aria-label={title} onClick={(event) => {
      // En el móvil, elegir un elemento pliega la lista.
      if ((event.target as HTMLElement).closest('.ws-item-main')) setOpen(false);
    }}>
      <div className="ws-explorer-head">
        <strong className="ws-only-wide">
          {title}
          {count !== undefined && <span className="ws-list-count">{count}</span>}
        </strong>
        <button type="button" className="ws-plain ws-explorer-toggle ws-only-narrow" aria-expanded={open} onClick={() => setOpen(!open)}>
          {narrowLabel ?? title}
          {count !== undefined && ` (${count})`}
          <Icon name={open ? 'chevron-up' : 'chevron-down'} size={14} />
        </button>
        {actions && <span className="ws-list-actions">{actions}</span>}
      </div>
      <div className="ws-explorer-body">
        {onFilter && (
          <label className="ws-filter">
            <Icon name="search" size={13} />
            <span className="visually-hidden">{filterPlaceholder}</span>
            <input type="search" value={filter ?? ''} placeholder={filterPlaceholder} onChange={(e) => onFilter(e.target.value)} />
          </label>
        )}
        {children}
      </div>
    </nav>
  );
}

/** Un grupo de elementos de la lista, con su título opcional. */
export function WsListGroup({ title, children, empty }: { title?: string; children: ReactNode; empty?: string }) {
  const hasItems = Array.isArray(children) ? children.some(Boolean) : Boolean(children);
  return (
    <div className="ws-list-group">
      {title && <p className="ws-group-title">{title}</p>}
      {hasItems ? <ul className="ws-list">{children}</ul> : empty ? <p className="ws-empty">{empty}</p> : null}
    </div>
  );
}

/** Un elemento de la lista: nombre, una línea de detalle y lo que vaya a la derecha. */
export function WsItem({
  active,
  onSelect,
  label,
  meta,
  lead,
  trail,
  menu,
  title,
}: {
  active?: boolean;
  onSelect: () => void;
  label: ReactNode;
  meta?: ReactNode;
  lead?: ReactNode;
  trail?: ReactNode;
  menu?: ReactNode;
  title?: string;
}) {
  return (
    <li className={active ? 'ws-file ws-item active' : 'ws-file ws-item'}>
      <button type="button" className="ws-plain ws-item-main" title={title} aria-current={active ? 'true' : undefined} onClick={onSelect}>
        {lead && <span className="ws-item-lead">{lead}</span>}
        <span className="ws-item-text">
          <span className="ws-item-label">{label}</span>
          {meta && <span className="ws-item-meta">{meta}</span>}
        </span>
        {trail && <span className="ws-item-trail">{trail}</span>}
      </button>
      {menu}
    </li>
  );
}

/** El detalle de la derecha: barra con el título, un dato y las acciones; debajo, con scroll propio. */
export function WsPane({
  title,
  meta,
  actions,
  children,
  flush,
}: {
  title?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  /** Sin márgenes (el contenido se encarga de su scroll). */
  flush?: boolean;
}) {
  return (
    <section className="ws-editor ws-pane">
      {(title || actions) && (
        <div className="ws-toolbar">
          <div className="ws-file-info">
            {title && <strong className="ws-pane-title">{title}</strong>}
            {meta && <span className="ws-muted">{meta}</span>}
          </div>
          {actions && <div className="ws-toolbar-actions">{actions}</div>}
        </div>
      )}
      {flush ? children : <div className="ws-scroll">{children}</div>}
    </section>
  );
}

/** Una sección sin lista: una sola columna con scroll propio. */
export function WsPage({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return (
    <section className="ws-editor ws-pane">
      <div className="ws-scroll">
        <div className={wide ? 'ws-page wide' : 'ws-page'}>{children}</div>
      </div>
    </section>
  );
}

/** Un bloque del contenido, con título y acciones opcionales. */
export function WsCard({
  title,
  hint,
  actions,
  children,
  className,
  id,
}: {
  title?: ReactNode;
  hint?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <section className={className ? `ws-card ${className}` : 'ws-card'} id={id}>
      {(title || actions) && (
        <div className="ws-card-head">
          {title && <h3>{title}</h3>}
          {actions && <div className="ws-card-actions">{actions}</div>}
        </div>
      )}
      {hint && <p className="ws-card-hint">{hint}</p>}
      {children}
    </section>
  );
}

/** Lo que se ve sin nada elegido en la lista. */
export function WsEmpty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="ws-empty-state">
      <h3>{title}</h3>
      {children}
    </div>
  );
}

/** Mientras carga, o si falla la carga. */
export function WsLoading({ error }: { error?: string }) {
  return (
    <div className="ws-scroll">
      {error ? <p className="error">{error}</p> : <p className="ws-muted">Cargando…</p>}
    </div>
  );
}
