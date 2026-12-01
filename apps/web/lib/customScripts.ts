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
 * - Extensiones: igual que los aislados, cada una en su propio iframe y con la API limitada a los
 *   permisos de su manifiesto (pagina.zonas, pagina.estilos, pagina.clases, pagina.acciones,
 *   pagina.navegacion, usuario.basico). Solo rellenan sus zonas (su id o «id-…») y solo reciben
 *   sus acciones (data-goblins-accion="id:…"). Además tienen goblins.extension, goblins.ajustes
 *   y goblins.html (sus archivos html/), y con datos.comunidad / datos.miembros, goblins.datos y
 *   goblins.misDatos (promesas; la página hace la petición a la API por ellas).
 *
 * - De confianza (scripts/confianza/*.js): se ejecutan en la página, como antes, para lo que
 *   necesite tocarla. Nunca en Administración ni en las secciones privadas (mensajes, avisos,
 *   perfiles, cuenta, personajes); si ya se ejecutaron y se entra en una, la página se recarga.
 */
import { stripActiveContent } from './activeContent';
import { api } from './api';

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
    extension: inicial.extension,
    ajustes: inicial.ajustes,
    html: inicial.html,
    on: function (evento, fn) { if (typeof fn === 'function') (manejadores[evento] = manejadores[evento] || []).push(fn); },
    zona: function (nombre, html) { enviar('zona', { nombre: String(nombre), html: String(html == null ? '' : html) }); },
    css: function (texto) { enviar('css', String(texto == null ? '' : texto)); },
    clase: function (selector, clase, activar) { enviar('clase', { selector: String(selector), clase: String(clase), activar: activar !== false }); }
  };
  Object.freeze(api.usuario);
  Object.freeze(api.ajustes);
  Object.freeze(api.html);
  var pendientes = {};
  var siguiente = 0;
  function pedir(op, args) {
    return new Promise(function (ok, mal) {
      var id = ++siguiente;
      pendientes[id] = { ok: ok, mal: mal };
      enviar('datos', { id: id, op: op, args: args });
    });
  }
  var permisos = inicial.extension ? inicial.extension.permisos : [];
  function clave(c) { return String(c); }
  if (permisos.indexOf('datos.comunidad') !== -1) {
    api.datos = {
      puedeEscribir: inicial.puedeEscribir === true,
      leer: function (c) { return pedir('comunidad.leer', { clave: clave(c) }); },
      lista: function (p) { return pedir('comunidad.lista', { prefijo: p == null ? '' : String(p) }); },
      guardar: function (c, v) { return pedir('comunidad.guardar', { clave: clave(c), valor: v === undefined ? null : v }); },
      borrar: function (c) { return pedir('comunidad.borrar', { clave: clave(c) }); }
    };
  }
  if (permisos.indexOf('datos.miembros') !== -1) {
    api.misDatos = {
      leer: function (c) { return pedir('miembros.leer', { clave: clave(c) }); },
      lista: function (p) { return pedir('miembros.lista', { prefijo: p == null ? '' : String(p) }); },
      guardar: function (c, v) { return pedir('miembros.guardar', { clave: clave(c), valor: v === undefined ? null : v }); },
      borrar: function (c) { return pedir('miembros.borrar', { clave: clave(c) }); },
      deTodos: function (c) { return pedir('miembros.todos', { clave: clave(c) }); }
    };
  }
  window.goblins = api;
  window.addEventListener('message', function (evento) {
    var m = evento.data;
    if (evento.source !== padre || !m || m.goblins !== true) return;
    if (m.tipo === 'respuesta') {
      var p = m.datos && pendientes[m.datos.id];
      if (!p) return;
      delete pendientes[m.datos.id];
      if (m.datos.ok) p.ok(m.datos.valor); else p.mal(new Error(m.datos.error));
      return;
    }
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
const ZONE_NAME = /^[a-z0-9_-]{1,120}$/i;
const CLASS_NAME = /^[A-Za-z_-][\w-]{0,63}$/;
const SANDBOX_CSS_ID = 'goblins-sandbox-css';

/** Una extensión activa (GET /extensions/active). */
export interface SandboxExtension {
  key: string;
  name: string;
  version: string;
  permissions: string[];
  settings: Record<string, string | number | boolean>;
  html: Record<string, string>;
  /** Con datos.comunidad: si quien mira puede escribirlos. */
  canWriteData?: boolean;
}

const DATA_KEY = /^[A-Za-z0-9_.:-]{1,100}$/;
const DATA_PREFIX = /^[A-Za-z0-9_.:-]{0,100}$/;
/** Peticiones de datos por extensión: como mucho tantas por minuto. */
const MAX_DATA_REQUESTS_PER_MINUTE = 60;

type DataEntry = { key: string; value: unknown; updatedAt: string };
type MemberEntry = DataEntry & { userId: string; userName: string };

const entry = (item: DataEntry) => ({ clave: item.key, valor: item.value, actualizado: item.updatedAt });

/**
 * Una operación de datos pedida por una extensión desde su iframe. Comprueba el permiso y la
 * clave, y hace la petición a la API con la sesión de quien mira (la API lo vuelve a comprobar).
 */
async function dataRequest(extension: SandboxExtension, op: string, args: Record<string, unknown>): Promise<unknown> {
  const [space, action] = op.split('.') as [string, string];
  const permission = space === 'comunidad' ? 'datos.comunidad' : space === 'miembros' ? 'datos.miembros' : '';
  if (!permission || !extension.permissions.includes(permission)) throw new Error(`La extensión no tiene el permiso ${permission || op}`);
  const base = `/extensions/${extension.key}/${space === 'comunidad' ? 'data' : 'member-data'}`;
  const key = typeof args.clave === 'string' ? args.clave : '';
  const needKey = () => {
    if (!DATA_KEY.test(key)) throw new Error('Clave no válida: letras, números y _ . : - (hasta 100)');
    return encodeURIComponent(key);
  };
  const check = <T>(result: { ok: true; data: T } | { ok: false; message: string }): T => {
    if (!result.ok) throw new Error(result.message);
    return result.data;
  };
  switch (action) {
    case 'leer': {
      const data = check(await api<{ data: DataEntry | null }>(`${base}?clave=${needKey()}`)).data;
      return data ? data.value : null;
    }
    case 'lista': {
      const prefix = typeof args.prefijo === 'string' ? args.prefijo : '';
      if (!DATA_PREFIX.test(prefix)) throw new Error('Prefijo no válido');
      return check(await api<{ data: DataEntry[] }>(`${base}?prefijo=${encodeURIComponent(prefix)}`)).data.map(entry);
    }
    case 'guardar': {
      needKey();
      check(await api(base, { method: 'PUT', body: { clave: key, valor: args.valor } }));
      return true;
    }
    case 'borrar':
      check(await api(`${base}?clave=${needKey()}`, { method: 'DELETE' }));
      return true;
    case 'todos': {
      if (space !== 'miembros') break;
      const data = check(await api<{ data: MemberEntry[] }>(`${base}?clave=${needKey()}&todos=1`)).data;
      return data.map((item) => ({ ...entry(item), usuario: { id: item.userId, nombre: item.userName } }));
    }
  }
  throw new Error(`Operación desconocida: ${op}`);
}

/** Si una zona pertenece a la extensión: su id, o su id seguido de - o _ y más (igual que la API). */
export function ownsZone(key: string, zone: string): boolean {
  return zone === key || zone.startsWith(`${key}-`) || zone.startsWith(`${key}_`);
}

/**
 * Arranca los scripts aislados en un iframe oculto. initial: ruta actual y quién mira (solo id,
 * nombre y si es administrador). Con extension, los de una extensión: solo lo que permiten sus
 * permisos (sin ellos, la ruta y quién mira no se le dicen).
 */
export function startSandbox(
  scripts: CustomScript[],
  initial: { ruta: string; usuario: { id: string; nombre: string; es_admin: boolean } | null },
  extension?: SandboxExtension,
): Sandbox {
  const can = (permission: string) => !extension || extension.permissions.includes(permission);
  const cssId = extension ? `goblins-ext-css-${extension.key}` : SANDBOX_CSS_ID;
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.title = extension ? `Extensión ${extension.name} (aislada)` : 'Scripts de la comunidad (aislados)';
  frame.style.cssText = 'position:absolute;width:0;height:0;border:0;visibility:hidden;';
  const start = {
    ruta: can('pagina.navegacion') ? initial.ruta : '',
    usuario: can('usuario.basico') ? initial.usuario : null,
    extension: extension ? { id: extension.key, nombre: extension.name, version: extension.version, permisos: extension.permissions } : null,
    ajustes: extension?.settings ?? {},
    html: extension?.html ?? {},
    puedeEscribir: extension?.canWriteData === true,
  };
  // Con función: un $ en los ajustes no debe interpretarse como patrón de replace.
  const startJson = JSON.stringify(start).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  const boot = BOOT.replace('__INICIAL__', () => startJson);
  frame.srcdoc =
    '<!doctype html><meta charset="utf-8">' +
    inlineScript(boot) +
    scripts.map((script) => inlineScript(script.code, `${extension ? `goblins-extension/${extension.key}` : 'goblins-aislado'}/${script.path}`)).join('');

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

  // Límite de peticiones de datos (ventana de un minuto).
  let dataWindowStart = 0;
  let dataCount = 0;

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
      case 'datos': {
        const { id, op, args } = (datos ?? {}) as { id?: unknown; op?: unknown; args?: unknown };
        if (!extension || typeof id !== 'number' || typeof op !== 'string') return;
        const now = Date.now();
        if (now - dataWindowStart > 60_000) {
          dataWindowStart = now;
          dataCount = 0;
        }
        if (++dataCount > MAX_DATA_REQUESTS_PER_MINUTE) {
          post('respuesta', { id, ok: false, error: `Demasiadas peticiones de datos (como mucho ${MAX_DATA_REQUESTS_PER_MINUTE} por minuto)` });
          return;
        }
        const safeArgs = args && typeof args === 'object' ? (args as Record<string, unknown>) : {};
        dataRequest(extension, op, safeArgs).then(
          (valor) => post('respuesta', { id, ok: true, valor }),
          (failure: unknown) => post('respuesta', { id, ok: false, error: failure instanceof Error ? failure.message : String(failure) }),
        );
        break;
      }
      case 'zona': {
        const { nombre, html } = (datos ?? {}) as { nombre?: unknown; html?: unknown };
        if (typeof nombre !== 'string' || !ZONE_NAME.test(nombre) || typeof html !== 'string' || html.length > MAX_ZONE_HTML) return;
        if (extension && (!can('pagina.zonas') || !ownsZone(extension.key, nombre))) return;
        zones.set(nombre, { html: stripActiveContent(html, ['button']), version: ++version });
        fill();
        break;
      }
      case 'css': {
        if (typeof datos !== 'string' || datos.length > MAX_CSS || !can('pagina.estilos')) return;
        let style = document.getElementById(cssId) as HTMLStyleElement | null;
        if (!style) {
          style = document.createElement('style');
          style.id = cssId;
          document.head.append(style);
        }
        style.textContent = datos;
        break;
      }
      case 'clase': {
        const { selector, clase, activar } = (datos ?? {}) as { selector?: unknown; clase?: unknown; activar?: unknown };
        if (!can('pagina.clases')) return;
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
    const nombre = target.dataset.goblinsAccion ?? '';
    // Una extensión solo recibe las suyas (id:algo), y solo con pagina.acciones.
    if (extension && (!can('pagina.acciones') || !nombre.startsWith(`${extension.key}:`))) return;
    post('accion', { nombre, valor: target.dataset.goblinsValor ?? '' });
  };

  window.addEventListener('message', onMessage);
  document.addEventListener('click', onClick);
  document.body.append(frame);

  return {
    navigate(path: string) {
      if (can('pagina.navegacion')) post('navegacion', { ruta: path });
    },
    stop() {
      window.removeEventListener('message', onMessage);
      document.removeEventListener('click', onClick);
      observer.disconnect();
      frame.remove();
      document.getElementById(cssId)?.remove();
    },
  };
}
