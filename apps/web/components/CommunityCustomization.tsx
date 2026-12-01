'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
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

/** Una zona HTML de la comunidad (cabecera, pie, portada o barra lateral). */
export function HtmlZone({ html, zone }: { html: string | undefined; zone: string }) {
  if (!html) return null;
  // HTML que escriben los administradores de la comunidad (de confianza, como su JavaScript).
  return <div className={`goblins-zone goblins-zone-${zone}`} dangerouslySetInnerHTML={{ __html: html }} />;
}

export function CommunityCustomization({ site, preview, problems }: SiteState) {
  const pathname = usePathname();
  const inAdmin = isAdminPath(pathname);

  // CSS: se pone fuera de /admin y se quita al entrar.
  useEffect(() => {
    if (inAdmin || !site) {
      removeNode(LIB_ID);
      removeNode(CSS_ID);
      return;
    }
    applyLibrary(site.library);
    applyCss(site.css);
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
