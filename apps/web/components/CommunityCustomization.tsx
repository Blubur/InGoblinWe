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
 * Aplica la personalización publicada de la comunidad (o la vista previa, para un administrador
 * que la abrió desde el panel) a las páginas del foro: librería CSS, CSS compilado y scripts.
 * En /admin no se aplica nada; si se llega a /admin después de haber ejecutado scripts, se recarga
 * la página para que Administración quede limpia. Los scripts pueden escuchar el evento
 * «goblins:navegacion» (window) para enterarse de los cambios de página sin recarga.
 */
export function CommunityCustomization({ isAdmin }: { isAdmin: boolean }) {
  const pathname = usePathname();
  const inAdmin = isAdminPath(pathname);
  const [site, setSite] = useState<SiteCustomization | null | undefined>();
  const [preview, setPreview] = useState(false);
  const [problems, setProblems] = useState<{ file: string; line?: number; message: string }[]>([]);

  useEffect(() => {
    let wantsPreview = false;
    try {
      if (new URLSearchParams(window.location.search).has('vista-previa')) window.sessionStorage.setItem(PREVIEW_KEY, '1');
      wantsPreview = isAdmin && window.sessionStorage.getItem(PREVIEW_KEY) === '1';
    } catch {
      // Sin almacenamiento de sesión: sin vista previa.
    }
    setPreview(wantsPreview);
    let cancelled = false;
    (async () => {
      if (wantsPreview) {
        const result = await api<
          { ok: true; site: SiteCustomization } | { ok: false; problems: { file: string; line?: number; message: string }[] }
        >('/customization/preview');
        if (cancelled || !result.ok) return;
        if (result.data.ok) setSite(result.data.site);
        else {
          setProblems(result.data.problems);
          setSite(null);
        }
        return;
      }
      const result = await api<{ site: SiteCustomization | null }>('/customization/published');
      if (!cancelled && result.ok) setSite(result.data.site);
    })();
    return () => {
      cancelled = true;
    };
  }, [isAdmin]);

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
