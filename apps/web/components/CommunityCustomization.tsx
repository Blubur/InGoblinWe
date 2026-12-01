'use client';

import { usePathname, useRouter } from 'next/navigation';
import { createPortal } from 'react-dom';
import { createContext, useContext, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { hasTemplate, renderTemplate, TrustedHtml } from '../lib/templates';
import { api, type SiteCustomization } from '../lib/api';

const PREVIEW_KEY = 'goblins:vista-previa';
const LIB_ID = 'goblins-custom-library';
const CSS_ID = 'goblins-custom-css';

declare global {
  interface Window {
    /** Si ya se ejecutó el JavaScript de la comunidad (o Tailwind) en esta carga de página. */
    __goblinsCustomJs?: boolean;
  }
}

/** Las páginas de administración nunca llevan la personalización (ni CSS ni JS). */
export function isAdminPath(pathname: string): boolean {
  return pathname === '/admin' || pathname.startsWith('/admin/');
}

const BASE_ID = 'goblins-css-base';

/** Activa o desactiva el CSS base de Goblins (el <link> del layout). */
function setBaseCss(on: boolean) {
  const link = document.getElementById(BASE_ID) as HTMLLinkElement | null;
  if (link && link.disabled === on) link.disabled = !on;
}

function removeNode(id: string) {
  document.getElementById(id)?.remove();
}

/** CSS de la librería en una capa de menor prioridad: el diseño de Goblins y el CSS propio ganan. */
function applyLibrary(library: string) {
  removeNode(LIB_ID);
  if (!library || library === 'ninguna' || library === 'tailwind') return;
  const style = document.createElement('style');
  style.id = LIB_ID;
  style.textContent = `@import url('/vendor/${library}.css') layer(goblins-library);`;
  document.head.prepend(style);
}

function applyCss(css: string) {
  let style = document.getElementById(CSS_ID) as HTMLStyleElement | null;
  if (!css) return style?.remove();
  if (!style) {
    style = document.createElement('style');
    style.id = CSS_ID;
  }
  style.textContent = css;
  document.head.append(style); // Al final: gana a igualdad de especificidad.
}

/** Ejecuta los scripts (y Tailwind) una sola vez por carga de página, cada uno en su <script>. */
function runScripts(site: SiteCustomization) {
  if (window.__goblinsCustomJs) return;
  window.__goblinsCustomJs = true;
  if (site.library === 'tailwind') {
    const tailwind = document.createElement('script');
    tailwind.src = '/vendor/tailwind.js';
    document.head.append(tailwind);
  }
  for (const script of site.scripts) {
    const element = document.createElement('script');
    element.dataset.goblins = script.path;
    element.textContent = `${script.code}\n//# sourceURL=${location.origin}/personalizacion/${script.path}`;
    document.body.append(element);
  }
}

/**
 * Aplica la personalización (cargada con useSiteCustomization) a las páginas del foro (o la vista previa, para un administrador
 * que la abrió desde el panel) a las páginas del foro: librería CSS, CSS compilado y scripts.
 * En /admin no se aplica nada; si se llega a /admin después de haber ejecutado scripts, se recarga
 * la página para que Administración quede limpia. Los scripts pueden escuchar el evento
 * «goblins:navegacion» (window) para enterarse de los cambios de página sin recarga.
 */
export interface SiteState {
  site: SiteCustomization | null | undefined;
  preview: boolean;
  problems: { file: string; line?: number; message: string }[];
}

/** ¿Está activa la vista previa en esta pestaña? (la abre el panel con ?vista-previa=1). */
export function previewActive(isAdmin: boolean): boolean {
  if (!isAdmin) return false;
  try {
    return window.sessionStorage.getItem(PREVIEW_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Carga la personalización publicada (o la vista previa, para un administrador que la abrió desde
 * el panel). enabled: cuando ya se sabe quién es (sesión cargada).
 */
export function useSiteCustomization(enabled: boolean, isAdmin: boolean): SiteState {
  const [state, setState] = useState<SiteState>({ site: undefined, preview: false, problems: [] });

  useEffect(() => {
    if (!enabled) return;
    try {
      if (new URLSearchParams(window.location.search).has('vista-previa')) window.sessionStorage.setItem(PREVIEW_KEY, '1');
    } catch {
      // Sin almacenamiento de sesión: sin vista previa.
    }
    const wantsPreview = previewActive(isAdmin);
    let cancelled = false;
    (async () => {
      if (wantsPreview) {
        const result = await api<
          { ok: true; site: SiteCustomization } | { ok: false; problems: { file: string; line?: number; message: string }[] }
        >('/customization/preview');
        if (cancelled || !result.ok) return;
        if (result.data.ok) setState({ site: result.data.site, preview: true, problems: [] });
        else setState({ site: null, preview: true, problems: result.data.problems });
        return;
      }
      const result = await api<{ site: SiteCustomization | null }>('/customization/published');
      if (!cancelled && result.ok) setState({ site: result.data.site, preview: false, problems: [] });
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled, isAdmin]);

  return state;
}

/** Datos de las plantillas (variables integradas + páginas + variables propias) y si quien mira es admin. */
export interface TemplateData {
  data: Record<string, unknown> | null;
  isAdmin: boolean;
  /** Plantillas publicadas (zonas, páginas, componentes y layouts). undefined: aún cargando. */
  templates?: Record<string, string>;
  /** Páginas sin sesión (login, registro): se quita del HTML todo lo que podría ejecutar código. */
  safe?: boolean;
}

/** Etiquetas que no se pintan en las páginas sin sesión (código, marcos, formularios propios…). */
const ACTIVE_TAGS = 'script,iframe,frame,frameset,object,embed,applet,base,meta,form,input,textarea,select,button,portal,animate,set,animateMotion,animateTransform';
const URL_ATTRIBUTES = new Set(['href', 'src', 'action', 'xlink:href', 'data', 'formaction', 'poster', 'background']);

/**
 * Quita de un HTML lo que puede ejecutar código o recoger datos: etiquetas activas, atributos
 * on…, srcdoc y enlaces javascript:/vbscript: (o data: fuera de src). Se analiza en un <template>,
 * que no ejecuta ni carga nada.
 */
export function stripActiveContent(html: string): string {
  const box = document.createElement('template');
  box.innerHTML = html;
  box.content.querySelectorAll(ACTIVE_TAGS).forEach((element) => element.remove());
  box.content.querySelectorAll('*').forEach((element) => {
    for (const attribute of [...element.attributes]) {
      const name = attribute.name.toLowerCase();
      const value = attribute.value.replace(/[\s\u0000-\u001f]/g, '').toLowerCase();
      const badUrl =
        URL_ATTRIBUTES.has(name) &&
        (value.startsWith('javascript:') || value.startsWith('vbscript:') || (value.startsWith('data:') && name !== 'src'));
      if (name.startsWith('on') || name === 'srcdoc' || badUrl) element.removeAttribute(attribute.name);
    }
  });
  return box.innerHTML;
}

const TemplateDataContext = createContext<TemplateData>({ data: null, isAdmin: false, templates: {} });
export const TemplateDataProvider = TemplateDataContext.Provider;
export function useTemplateData(): TemplateData {
  return useContext(TemplateDataContext);
}

function usesTemplates(site: SiteCustomization): boolean {
  return Object.values(site.zones).some(hasTemplate) || Object.keys(site.pages).length > 0;
}

/**
 * Datos para las plantillas: GET /customization/context (lo que puede ver quien mira), más las
 * páginas propias, la fecha y las variables propias (su HTML se pinta sin escapar). Solo se piden
 * si la personalización usa plantillas.
 */
export function useTemplateContext(site: SiteCustomization | null | undefined): Record<string, unknown> | null {
  const [data, setData] = useState<Record<string, unknown> | null>(null);
  useEffect(() => {
    if (!site || !usesTemplates(site)) return;
    let cancelled = false;
    void api<{ context: Record<string, unknown> }>('/customization/context').then((result) => {
      if (cancelled) return;
      if (!result.ok) return setData({}); // Sin datos, las plantillas se pintan igual (con huecos).
      const own = Object.fromEntries(
        Object.entries(site.variables ?? {}).map(([name, value]) => [name, typeof value === 'string' ? new TrustedHtml(value) : value]),
      );
      setData({
        ...own,
        ...result.data.context,
        paginas: Object.entries(site.pages).map(([nombre, titulo]) => ({ nombre, titulo, url: `/p/${nombre}` })),
        fecha: { ahora: new Date().toISOString() },
      });
    });
    return () => {
      cancelled = true;
    };
  }, [site]);
  return data;
}

/**
 * HTML de la comunidad (zona o página propia), pintado como plantilla con los datos de quien mira.
 * Si la plantilla falla, los administradores ven el error; los demás, nada.
 */
export function TemplateHtml({ source, className }: { source: string | undefined; className: string }) {
  const { data, isAdmin, templates } = useTemplateData();
  const pathname = usePathname();
  const router = useRouter();
  const [html, setHtml] = useState<string | undefined>(source && !hasTemplate(source) ? source : undefined);
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    setError(undefined);
    if (!source) return setHtml(undefined);
    if (!hasTemplate(source)) return setHtml(source);
    if (!data) return;
    let cancelled = false;
    renderTemplate(source, { ...data, pagina: { ruta: pathname } }, templates).then(
      (rendered) => !cancelled && setHtml(rendered),
      (failure: unknown) => !cancelled && setError(failure instanceof Error ? failure.message.split('\n')[0] : String(failure)),
    );
    return () => {
      cancelled = true;
    };
  }, [source, data, pathname, templates]);

  if (error) return isAdmin ? <p className={`${className} template-error`}>Error en la plantilla: {error}</p> : null;
  if (!html) return null;
  // HTML que escriben los administradores de la comunidad (de confianza, como su JavaScript); lo
  // que viene de los miembros (títulos, nombres…) ya sale escapado del motor de plantillas.
  return (
    <div
      className={className}
      onClick={(event) => internalNavigation(event, (href) => router.push(href))}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

/** Si el clic es en un enlace interno normal, navega sin recargar la página. */
function internalNavigation(event: MouseEvent<HTMLElement>, push: (href: string) => void) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = (event.target as HTMLElement).closest('a');
  const href = link?.getAttribute('href');
  if (!link || !href || !href.startsWith('/') || href.startsWith('//') || (link.target && link.target !== '_self') || link.hasAttribute('download')) {
    return;
  }
  event.preventDefault();
  push(href);
}

/**
 * Hueco donde la web monta un componente interactivo dentro de una plantilla. inline: un <span>
 * (para ponerlo dentro de un párrafo); si no, un <div>.
 */
export function componentSlot(name: string, attrs: Record<string, string> = {}, inline = false): TrustedHtml {
  const extra = Object.entries(attrs)
    .map(([key, value]) => ` data-${key}="${value.replace(/[&"<>]/g, (c) => `&#${c.charCodeAt(0)};`)}"`)
    .join('');
  const tag = inline ? 'span' : 'div';
  return new TrustedHtml(`<${tag} class="goblins-componente" data-goblins-componente="${name}"${extra}></${tag}>`);
}

/** Una lista de la página cuyos elementos se pintan con su propia plantilla (p. ej. mensajes). */
export interface TemplateItems {
  /** Nombre de la lista en los datos (mensajes). */
  list: string;
  /** Plantilla de cada elemento (mensaje → templates/mensaje.html). */
  template: string;
  /** Nombre de cada elemento dentro de su plantilla (mensaje). */
  as: string;
}

export type TemplateComponents = Record<string, (attrs: Record<string, string>) => ReactNode>;

/**
 * Página pintada desde su plantilla publicada (templates/<name>.html), con los datos de la página
 * y los componentes interactivos montados donde la plantilla los coloca ({{ componentes.x }} o
 * huecos dentro de los datos). Sin plantilla publicada, o si la plantilla falla, se pinta fallback
 * (el diseño de Goblins); los administradores ven el error.
 * data debe venir de useMemo: cada objeto nuevo vuelve a pintar la plantilla.
 */
export function TemplatePage({
  name,
  data,
  components,
  fallback,
  items,
  loading = <p className="notice">Cargando…</p>,
}: {
  name: string;
  data: Record<string, unknown>;
  components: TemplateComponents;
  fallback: ReactNode;
  /** Lo que se ve mientras se carga (por defecto, «Cargando…»). */
  loading?: ReactNode;
  /** Elementos que se pintan antes con su plantilla; quedan en elemento.tarjeta. */
  items?: TemplateItems;
}) {
  const { data: globalData, isAdmin, templates, safe } = useTemplateData();
  const router = useRouter();
  const pathname = usePathname();
  const container = useRef<HTMLDivElement>(null);
  const source = templates?.[name];
  const [html, setHtml] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [slots, setSlots] = useState<{ element: HTMLElement; name: string; attrs: Record<string, string> }[]>([]);
  const componentNames = Object.keys(components).sort().join(',');

  const itemSource = items ? templates?.[items.template] : undefined;

  useEffect(() => {
    if (!source || !globalData) return;
    let cancelled = false;
    const placeholders = Object.fromEntries(componentNames.split(',').filter(Boolean).map((key) => [key, componentSlot(key)]));
    const base = { ...globalData, ...data, pagina: { ruta: pathname }, componentes: placeholders };
    (async () => {
      if (!items) return renderTemplate(source, base, templates);
      if (!itemSource) throw new Error(`falta la plantilla ${items.template}.html (publícala desde Personalización)`);
      // Cada elemento con su plantilla; el resultado queda en elemento.tarjeta para la página.
      const list = (Array.isArray(data[items.list]) ? (data[items.list] as Record<string, unknown>[]) : []);
      const rendered = await Promise.all(
        list.map(async (item) => ({ ...item, tarjeta: new TrustedHtml(await renderTemplate(itemSource, { ...base, [items.as]: item }, templates)) })),
      );
      return renderTemplate(source, { ...base, [items.list]: rendered }, templates);
    })().then(
      (rendered) => {
        if (cancelled) return;
        setHtml(safe ? stripActiveContent(rendered) : rendered);
        setError(undefined);
      },
      (failure: unknown) => !cancelled && setError(failure instanceof Error ? failure.message.split('\n')[0] : String(failure)),
    );
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, itemSource, globalData, data, pathname, componentNames, templates, safe]);

  // Tras pintar el HTML, se buscan los huecos de componentes para montarlos con portales.
  useEffect(() => {
    const root = container.current;
    if (!root || html === undefined) return setSlots([]);
    setSlots(
      [...root.querySelectorAll<HTMLElement>('[data-goblins-componente]')].map((element) => {
        const { goblinsComponente, ...attrs } = element.dataset;
        return { element, name: goblinsComponente ?? '', attrs: attrs as Record<string, string> };
      }),
    );
  }, [html]);

  if (templates === undefined) return loading;
  if (!source || error) {
    return (
      <>
        {error && isAdmin && <p className="template-error">La plantilla {name}.html falla y se muestra el diseño original: {error}</p>}
        {fallback}
      </>
    );
  }
  if (html === undefined) return loading;
  return (
    <>
      <div
        ref={container}
        className={`goblins-plantilla goblins-plantilla-${name}`}
        onClick={(event) => internalNavigation(event, (href) => router.push(href))}
        dangerouslySetInnerHTML={{ __html: html }}
      />
      {slots.map((slot, index) => {
        const render = components[slot.name];
        return render ? createPortal(render(slot.attrs), slot.element, `${slot.name}-${index}`) : null;
      })}
    </>
  );
}

/** Personalización para quien aún no ha entrado (GET /customization/public): sin scripts. */
interface PublicSite {
  css: string;
  library: string;
  baseCss: boolean;
  zones: Record<string, string>;
  variables: Record<string, string | number | boolean>;
}

const NO_PUBLIC_TEMPLATES: Record<string, string> = {};

/**
 * Login y registro: aplica el CSS publicado (y la librería) y da las plantillas login/registro con
 * sus componentes y layouts. Nunca ejecuta el JavaScript de la comunidad (la API ni lo envía): un
 * script en estas páginas podría leer las contraseñas. Fuera de una comunidad no hace nada.
 */
export function PublicTemplates({ communityName, children }: { communityName: string | undefined; children: ReactNode }) {
  const [site, setSite] = useState<PublicSite | null | undefined>();

  useEffect(() => {
    let cancelled = false;
    void api<{ site: PublicSite | null }>('/customization/public').then((result) => {
      if (!cancelled) setSite(result.ok ? result.data.site : null);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!site) return;
    applyLibrary(site.library);
    applyCss(site.css);
    setBaseCss(site.baseCss !== false);
    // Tailwind es un archivo de Goblins (no de la comunidad): se puede cargar.
    if (site.library === 'tailwind' && !document.getElementById('goblins-tailwind')) {
      const tailwind = document.createElement('script');
      tailwind.id = 'goblins-tailwind';
      tailwind.src = '/vendor/tailwind.js';
      document.head.append(tailwind);
    }
    return () => setBaseCss(true);
  }, [site]);

  const data = useMemo(() => {
    if (site === undefined || communityName === undefined) return null;
    const own = Object.fromEntries(
      Object.entries(site?.variables ?? {}).map(([name, value]) => [name, typeof value === 'string' ? new TrustedHtml(value) : value]),
    );
    return {
      ...own,
      comunidad: { nombre: communityName, url: '/' },
      login_url: '/login',
      registro_url: '/register',
      fecha: { ahora: new Date().toISOString() },
    };
  }, [site, communityName]);

  const templates = site === undefined ? undefined : (site?.zones ?? NO_PUBLIC_TEMPLATES);
  return <TemplateDataProvider value={{ data, isAdmin: false, templates, safe: true }}>{children}</TemplateDataProvider>;
}

/** Una zona HTML de la comunidad (cabecera, pie, portada o barra lateral). */
export function HtmlZone({ html, zone }: { html: string | undefined; zone: string }) {
  if (!html) return null;
  return <TemplateHtml source={html} className={`goblins-zone goblins-zone-${zone}`} />;
}

export function CommunityCustomization({ site, preview, problems }: SiteState) {
  const pathname = usePathname();
  const inAdmin = isAdminPath(pathname);

  // CSS: se pone fuera de /admin y se quita al entrar.
  useEffect(() => {
    if (inAdmin || !site) {
      removeNode(LIB_ID);
      removeNode(CSS_ID);
      setBaseCss(true);
      return;
    }
    applyLibrary(site.library);
    applyCss(site.css);
    setBaseCss(site.baseCss !== false);
  }, [site, inAdmin]);

  // JavaScript: una vez, fuera de /admin. Si ya se ejecutó y se entra en /admin, recarga limpia.
  useEffect(() => {
    if (inAdmin) {
      if (window.__goblinsCustomJs) window.location.reload();
      return;
    }
    if (site && (site.scripts.length > 0 || site.library === 'tailwind')) runScripts(site);
  }, [site, inAdmin]);

  // Aviso para los scripts en cada cambio de página.
  useEffect(() => {
    if (!inAdmin) window.dispatchEvent(new CustomEvent('goblins:navegacion', { detail: { path: pathname } }));
  }, [pathname, inAdmin]);

  if (!preview || inAdmin) return null;
  return (
    <div className="preview-banner" role="status">
      <strong>Vista previa</strong> de la personalización sin publicar.
      {problems.length > 0 && <span className="error"> Hay errores: {problems.map((p) => `${p.file}${p.line ? `:${p.line}` : ''} ${p.message}`).join(' · ')}</span>}
      <button
        type="button"
        className="secondary small"
        onClick={() => {
          try {
            window.sessionStorage.removeItem(PREVIEW_KEY);
          } catch {
            // Nada que limpiar.
          }
          const url = new URL(window.location.href);
          url.searchParams.delete('vista-previa');
          window.location.assign(url.toString());
        }}
      >
        Salir de la vista previa
      </button>
    </div>
  );
}
