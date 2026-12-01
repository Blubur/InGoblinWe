/**
 * JavaScript de las comunidades (paso 2 de la alineación: aislar el JS personalizado).
 *
 * - Aislados (scripts/*.js, lo normal): corren en un iframe sandbox="allow-scripts" SIN
 *   allow-same-origin. Su origen es opaco: no ven la página, ni las cookies, ni pueden llamar a la
 *   API como quien mira. Hablan con el foro solo por postMessage, con la API `goblins`:
 *     goblins.pagina.ruta, goblins.usuario (id, nombre, es_admin)
 *     goblins.on('navegacion', ({ ruta }) => …)       cada cambio de página
 *     goblins.on('accion', ({ nombre, valor }) => …)  clic en un elemento con data-goblins-accion
 *     goblins.zona('nombre', '<p>HTML</p>')          rellena los <div data-goblins-zona="nombre">
 *     goblins.css('…')                                 CSS extra
 *     goblins.clase('selector', 'clase', true/false)  pone o quita una clase
 *   El HTML de las zonas se limpia (sin scripts, formularios ni atributos on…).
 *
 * - De confianza (scripts/confianza/*.js): se ejecutan en la página, como antes, para lo que
 *   necesite tocarla. Nunca en Administración ni en las secciones privadas (mensajes, avisos,
 *   perfiles, cuenta, personajes); si ya se ejecutaron y se entra en una, la página se recarga.
 */
import { stripActiveContent } from './activeContent';

export interface CustomScript {
  path: string;
  code: string;
}

declare global {
  interface Window {
    /** Si ya se ejecutaron los scripts de confianza en esta carga de página. */
    __goblinsTrustedJs?: boolean;
    /** Si ya se cargó Tailwind (archivo de Goblins) en esta carga de página. */
    __goblinsTailwind?: boolean;
  }
}

export const TRUSTED_FOLDER = 'scripts/confianza/';

export function isTrustedScript(path: string): boolean {
  return path.startsWith(TRUSTED_FOLDER);
}

/** Secciones con datos de cada persona: los scripts de confianza nunca corren aquí. */
const PRIVATE_SECTIONS = ['/mensajes', '/avisos', '/users', '/account', '/personajes'];

export function isPrivateSection(pathname: string): boolean {
  return PRIVATE_SECTIONS.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

/** Carga Tailwind (archivo propio de Goblins, no de la comunidad) una vez por carga de página. */
export function loadTailwind(): void {
  if (window.__goblinsTailwind) return;
  window.__goblinsTailwind = true;
  const tailwind = document.createElement('script');
  tailwind.src = '/vendor/tailwind.js';
  document.head.append(tailwind);
}

/** Ejecuta los scripts de confianza en la página, una sola vez por carga, cada uno en su <script>. */
export function runTrustedScripts(scripts: CustomScript[]): void {
  if (window.__goblinsTrustedJs || scripts.length === 0) return;
  window.__goblinsTrustedJs = true;
  for (const script of scripts) {
    const element = document.createElement('script');
    element.dataset.goblins = script.path;
    element.textContent = `${script.code}\n//# sourceURL=${location.origin}/personalizacion/${script.path}`;
    document.body.append(element);
  }
}

// ---------- Scripts aislados ----------

/** Lo que corre dentro del iframe antes que los scripts: la API `goblins`. */
const BOOT = `(function () {
  var inicial = __INICIAL__;
  var manejadores = {};
  var padre = window.parent;
  function enviar(tipo, datos) { padre.postMessage({ goblins: true, tipo: tipo, datos: datos }, '*'); }
  var api = {
    pagina: { ruta: inicial.ruta },
    usuario: inicial.usuario,
    on: function (evento, fn) { if (typeof fn === 'function') (manejadores[evento] = manejadores[evento] || []).push(fn); },
    zona: function (nombre, html) { enviar('zona', { nombre: String(nombre), html: String(html == null ? '' : html) }); },
    css: function (texto) { enviar('css', String(texto == null ? '' : texto)); },
    clase: function (selector, clase, activar) { enviar('clase', { selector: String(selector), clase: String(clase), activar: activar !== false }); }
  };
  Object.freeze(api.usuario);
  window.goblins = api;
  window.addEventListener('message', function (evento) {
    var m = evento.data;
    if (evento.source !== padre || !m || m.goblins !== true) return;
    if (m.tipo === 'navegacion') api.pagina = { ruta: m.datos.ruta };
    (manejadores[m.tipo] || []).forEach(function (fn) {
      try { fn(m.datos); } catch (error) { console.error('[goblins]', error); }
    });
  });
  enviar('listo', null);
})();`;

/** Código dentro de un <script> del srcdoc: que no pueda cerrar la etiqueta antes de tiempo. */
function inlineScript(code: string, sourceUrl?: string): string {
  const safe = code.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');
  return `<script>${safe}${sourceUrl ? `\n//# sourceURL=${sourceUrl}` : ''}</script>`;
}

export interface Sandbox {
  /** Avisa a los scripts de un cambio de página. */
  navigate(path: string): void;
  /** Quita el iframe y lo que añadió (zonas aparte). */
  stop(): void;
}

const MAX_ZONE_HTML = 100_000;
const MAX_CSS = 200_000;
const ZONE_NAME = /^[a-z0-9_-]{1,50}$/i;
const CLASS_NAME = /^[A-Za-z_-][\w-]{0,63}$/;
const SANDBOX_CSS_ID = 'goblins-sandbox-css';

/**
 * Arranca los scripts aislados en un iframe oculto. initial: ruta actual y quién mira (solo id,
 * nombre y si es administrador).
 */
export function startSandbox(
  scripts: CustomScript[],
  initial: { ruta: string; usuario: { id: string; nombre: string; es_admin: boolean } | null },
): Sandbox {
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.title = 'Scripts de la comunidad (aislados)';
  frame.style.cssText = 'position:absolute;width:0;height:0;border:0;visibility:hidden;';
  const boot = BOOT.replace('__INICIAL__', JSON.stringify(initial).replace(/</g, '\\u003c'));
  frame.srcdoc =
    '<!doctype html><meta charset="utf-8">' +
    inlineScript(boot) +
    scripts.map((script) => inlineScript(script.code, `goblins-aislado/${script.path}`)).join('');

  let ready = false;
  const queue: { tipo: string; datos: unknown }[] = [];
  const post = (tipo: string, datos: unknown) => {
    if (!ready) return void queue.push({ tipo, datos });
    frame.contentWindow?.postMessage({ goblins: true, tipo, datos }, '*');
  };

  // Zonas: el último HTML de cada una, y en qué versión está cada elemento (las plantillas se
  // repintan; un observador vuelve a rellenar las zonas nuevas).
  const zones = new Map<string, { html: string; version: number }>();
  let version = 0;
  const fill = () => {
    for (const [name, zone] of zones) {
      document.querySelectorAll<HTMLElement>(`[data-goblins-zona="${CSS.escape(name)}"]`).forEach((element) => {
        if (element.dataset.goblinsZonaVersion === String(zone.version)) return;
        element.innerHTML = zone.html;
        element.dataset.goblinsZonaVersion = String(zone.version);
      });
    }
  };
  let pending = false;
  const observer = new MutationObserver(() => {
    if (pending || zones.size === 0) return;
    pending = true;
    window.requestAnimationFrame(() => {
      pending = false;
      fill();
    });
  });
  observer.observe(document.body, { childList: true, subtree: true });

  const onMessage = (event: MessageEvent) => {
    if (event.source !== frame.contentWindow) return;
    const message = event.data as { goblins?: boolean; tipo?: string; datos?: unknown } | null;
    if (!message || message.goblins !== true) return;
    const datos = message.datos as Record<string, unknown> | string | null;
    switch (message.tipo) {
      case 'listo':
        ready = true;
        for (const item of queue.splice(0)) post(item.tipo, item.datos);
        break;
      case 'zona': {
        const { nombre, html } = (datos ?? {}) as { nombre?: unknown; html?: unknown };
        if (typeof nombre !== 'string' || !ZONE_NAME.test(nombre) || typeof html !== 'string' || html.length > MAX_ZONE_HTML) return;
        zones.set(nombre, { html: stripActiveContent(html, ['button']), version: ++version });
        fill();
        break;
      }
      case 'css': {
        if (typeof datos !== 'string' || datos.length > MAX_CSS) return;
        let style = document.getElementById(SANDBOX_CSS_ID) as HTMLStyleElement | null;
        if (!style) {
          style = document.createElement('style');
          style.id = SANDBOX_CSS_ID;
          document.head.append(style);
        }
        style.textContent = datos;
        break;
      }
      case 'clase': {
        const { selector, clase, activar } = (datos ?? {}) as { selector?: unknown; clase?: unknown; activar?: unknown };
        if (typeof selector !== 'string' || selector.length > 500 || typeof clase !== 'string' || !CLASS_NAME.test(clase)) return;
        try {
          document.querySelectorAll(selector).forEach((element) => element.classList.toggle(clase, activar !== false));
        } catch {
          // Selector no válido: se ignora.
        }
        break;
      }
    }
  };

  // Clics en elementos con data-goblins-accion: solo se envían sus propios atributos, nada más.
  const onClick = (event: globalThis.MouseEvent) => {
    const target = (event.target as Element | null)?.closest<HTMLElement>('[data-goblins-accion]');
    if (!target) return;
    post('accion', { nombre: target.dataset.goblinsAccion ?? '', valor: target.dataset.goblinsValor ?? '' });
  };

  window.addEventListener('message', onMessage);
  document.addEventListener('click', onClick);
  document.body.append(frame);

  return {
    navigate(path: string) {
      post('navegacion', { ruta: path });
    },
    stop() {
      window.removeEventListener('message', onMessage);
      document.removeEventListener('click', onClick);
      observer.disconnect();
      frame.remove();
      document.getElementById(SANDBOX_CSS_ID)?.remove();
    },
  };
}
