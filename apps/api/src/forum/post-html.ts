import sanitizeHtml from 'sanitize-html';

/**
 * Limpieza del HTML de los mensajes. Se hace siempre en el servidor, al guardar: lo que llega del
 * editor no es de fiar (se puede saltar la web y llamar a la API directamente).
 *
 * Decisiones del usuario:
 * - Se admite HTML con casi todas las propiedades de `style` (también display grid/flex y
 *   position). La web encierra cada mensaje en `.post-html` (contain: paint; overflow: hidden),
 *   así que nada puede salirse del mensaje ni tapar la página.
 * - Imágenes y enlaces solo por https (las imágenes se alojan fuera, como el avatar).
 * - Scripts solo por enlace (`<script src="https://…">`), solo para quien tenga `post.scripts`, y la
 *   web los ejecuta dentro de un iframe aislado (sandbox="allow-scripts", sin el origen de la
 *   página). El código escrito dentro de <script> se descarta siempre.
 * - Hojas de estilo externas por enlace (`<link rel="stylesheet" href="https://…">`), para todos los
 *   miembros. Un mensaje con alguna se muestra también en el iframe aislado: así el CSS solo afecta
 *   a ese mensaje y no puede cambiar ni espiar el resto de la página.
 * - Sin vídeos ni iframes, formularios, <style>, <svg>, atributos on… ni esquemas peligrosos.
 */

export interface CleanPost {
  /** HTML limpio, listo para guardar y mostrar. */
  html: string;
  /** Si conserva algún <script src>: la web lo muestra en la caja aislada. */
  hasScripts: boolean;
  /** Si conserva alguna hoja de estilo externa (<link rel="stylesheet">): también va en la caja aislada. */
  hasStylesheets: boolean;
  /** Si no queda nada visible (ni texto ni imágenes). */
  isEmpty: boolean;
}

const TAGS = [
  // Texto
  'p', 'br', 'hr', 'span', 'div', 'strong', 'b', 'em', 'i', 'u', 's', 'del', 'ins', 'sub', 'sup', 'mark', 'small',
  'abbr', 'cite', 'q', 'kbd', 'samp', 'var', 'code', 'pre', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  // Listas
  'ul', 'ol', 'li', 'dl', 'dt', 'dd',
  // Tablas
  'table', 'caption', 'colgroup', 'col', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
  // Bloques y medios por enlace
  'section', 'article', 'aside', 'header', 'footer', 'nav', 'main', 'figure', 'figcaption', 'details', 'summary',
  'a', 'img', 'picture', 'center', 'font',
  // Hojas de estilo externas (solo rel="stylesheet" y https; la web las aísla en un iframe)
  'link',
];

/** Propiedades CSS admitidas en `style`. Quedan fuera las que ejecutan o cargan cosas raras (behavior, -moz-binding…). */
const STYLE_PROPERTIES = [
  // Caja y modelo
  'display', 'box-sizing', 'width', 'min-width', 'max-width', 'height', 'min-height', 'max-height', 'aspect-ratio',
  'margin', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left', 'margin-inline', 'margin-block',
  'padding', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'padding-inline', 'padding-block',
  'overflow', 'overflow-x', 'overflow-y', 'overflow-wrap', 'visibility', 'opacity', 'float', 'clear', 'vertical-align',
  'object-fit', 'object-position', 'resize',
  // Posición (encerrada en el mensaje por contain: paint)
  'position', 'top', 'right', 'bottom', 'left', 'inset', 'z-index',
  // Flex
  'flex', 'flex-direction', 'flex-wrap', 'flex-flow', 'flex-grow', 'flex-shrink', 'flex-basis', 'order',
  'justify-content', 'justify-items', 'justify-self', 'align-content', 'align-items', 'align-self',
  'place-content', 'place-items', 'place-self', 'gap', 'row-gap', 'column-gap',
  // Grid
  'grid', 'grid-template', 'grid-template-columns', 'grid-template-rows', 'grid-template-areas', 'grid-auto-columns',
  'grid-auto-rows', 'grid-auto-flow', 'grid-area', 'grid-column', 'grid-column-start', 'grid-column-end', 'grid-row',
  'grid-row-start', 'grid-row-end',
  // Columnas
  'columns', 'column-count', 'column-width', 'column-rule', 'column-span',
  // Colores, fondos y bordes
  'color', 'background', 'background-color', 'background-image', 'background-position', 'background-size',
  'background-repeat', 'background-clip', 'background-origin', 'background-attachment', 'background-blend-mode',
  'border', 'border-top', 'border-right', 'border-bottom', 'border-left', 'border-width', 'border-style', 'border-color',
  'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
  'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
  'border-top-style', 'border-right-style', 'border-bottom-style', 'border-left-style',
  'border-radius', 'border-top-left-radius', 'border-top-right-radius', 'border-bottom-left-radius',
  'border-bottom-right-radius', 'border-collapse', 'border-spacing', 'border-image', 'outline', 'outline-color',
  'outline-style', 'outline-width', 'outline-offset', 'box-shadow', 'filter', 'backdrop-filter', 'mix-blend-mode',
  'clip-path', 'mask', 'mask-image',
  // Texto
  'font', 'font-family', 'font-size', 'font-style', 'font-weight', 'font-variant', 'line-height', 'letter-spacing',
  'word-spacing', 'text-align', 'text-align-last', 'text-decoration', 'text-decoration-color', 'text-decoration-line',
  'text-decoration-style', 'text-decoration-thickness', 'text-underline-offset', 'text-indent', 'text-transform',
  'text-shadow', 'text-overflow', 'white-space', 'word-break', 'word-wrap', 'hyphens', 'direction', 'writing-mode',
  'list-style', 'list-style-type', 'list-style-position', 'list-style-image', 'caption-side', 'table-layout',
  'empty-cells', 'tab-size', 'font-feature-settings',
  // Transformaciones y animaciones (sin @keyframes propios: no hay <style>)
  'transform', 'transform-origin', 'transition', 'transition-property', 'transition-duration',
  'transition-timing-function', 'transition-delay', 'animation', 'animation-name', 'animation-duration',
  'animation-timing-function', 'animation-delay', 'animation-iteration-count', 'animation-direction',
  'animation-fill-mode', 'cursor', 'pointer-events', 'user-select', 'scroll-behavior',
];

/**
 * Valor de una propiedad: se rechaza si intenta ejecutar código o cargar algo que no sea https.
 * Las barras invertidas se rechazan porque permiten disfrazar palabras (u\72l = url).
 */
const SAFE_STYLE_VALUE =
  /^(?![\s\S]*(?:expression\s*\(|javascript:|vbscript:|@import|\\|<|image-set\s*\(|url\s*\(\s*(?!['"]?https:\/\/)))[\s\S]*$/i;

const allowedStyles = Object.fromEntries(STYLE_PROPERTIES.map((property) => [property, [SAFE_STYLE_VALUE]]));

const GLOBAL_ATTRIBUTES = ['style', 'class', 'id', 'title', 'dir', 'lang', 'align'];

/** Un id razonable (las hojas de estilo de códigos de rol los usan mucho: #Food, #Meh…). */
const SAFE_ID = /^[A-Za-z][\w:.-]{0,63}$/;

/** Prefijo de los id cuando el mensaje se pinta en la propia página (como hace GitHub). */
export const ID_PREFIX = 'user-content-';

/**
 * Los id se conservan tal cual dentro de la caja aislada (ahí las hojas de estilo externas los
 * necesitan). Si el mensaje va en la propia página, llevan prefijo para que no choquen con los de
 * la web ni puedan sobrescribir variables globales del navegador (DOM clobbering).
 */
function idTransform(prefixIds: boolean): sanitizeHtml.IOptions['transformTags'] {
  return {
    '*': (tagName, attribs) => {
      const { id, ...rest } = attribs;
      if (id === undefined) return { tagName, attribs };
      if (!SAFE_ID.test(id)) return { tagName, attribs: rest };
      return { tagName, attribs: { ...rest, id: prefixIds ? `${ID_PREFIX}${id}` : id } };
    },
  };
}

function options(allowScripts: boolean): sanitizeHtml.IOptions {
  return {
    allowedTags: allowScripts ? [...TAGS, 'script'] : TAGS,
    allowVulnerableTags: allowScripts,
    allowedAttributes: {
      '*': GLOBAL_ATTRIBUTES,
      a: ['href', 'target', 'rel'],
      img: ['src', 'alt', 'width', 'height', 'loading', 'referrerpolicy'],
      td: ['colspan', 'rowspan', 'width', 'valign'],
      th: ['colspan', 'rowspan', 'width', 'valign', 'scope'],
      col: ['span', 'width'],
      colgroup: ['span', 'width'],
      ol: ['start', 'type', 'reversed'],
      ul: ['type'],
      li: ['value'],
      details: ['open'],
      font: ['color', 'size', 'face'],
      table: ['width', 'border', 'cellpadding', 'cellspacing'],
      script: ['src', 'async', 'defer'],
      link: ['href', 'rel', 'media'],
    },
    allowedSchemes: ['https', 'mailto'],
    allowedSchemesByTag: { img: ['https'], script: ['https'], link: ['https'] },
    allowedSchemesAppliedToAttributes: ['href', 'src'],
    allowProtocolRelative: false,
    allowedStyles: { '*': allowedStyles },
    // Lo de dentro de estas etiquetas nunca se conserva como texto (tampoco el código de un <script>).
    nonTextTags: ['style', 'textarea', 'option', 'noscript', 'script', 'title', 'iframe', 'svg', 'math'],
    textFilter: (text, tagName) => (tagName === 'script' ? '' : text),
    // Un <script> sin src, o una imagen sin src (el limpiador quita los que no son https), desaparecen enteros.
    // Un <link> que no sea una hoja de estilo https también.
    exclusiveFilter: (frame) =>
      ((frame.tag === 'script' || frame.tag === 'img') && !frame.attribs.src) ||
      (frame.tag === 'link' && (!frame.attribs.href || frame.attribs.rel?.toLowerCase().trim() !== 'stylesheet')),
    transformTags: {
      // Enlaces de fuera: pestaña nueva y marcados como contenido de usuario. Los internos del
      // propio foro (empiezan por una sola /, como los de las citas) se abren en la misma pestaña.
      a: (tagName, attribs) => {
        const internal = /^\/(?!\/)/.test(attribs.href ?? '');
        const { target: _target, rel: _rel, ...rest } = attribs;
        return {
          tagName,
          attribs: internal ? rest : { ...rest, target: '_blank', rel: 'nofollow ugc noopener noreferrer' },
        };
      },
      img: (tagName, attribs) => ({
        tagName,
        attribs: { ...attribs, loading: 'lazy', referrerpolicy: 'no-referrer' },
      }),
      link: (tagName, attribs) => {
        const kept: Record<string, string> = { rel: (attribs.rel ?? '').toLowerCase().trim() };
        if (attribs.href) kept.href = attribs.href;
        if (attribs.media) kept.media = attribs.media;
        return { tagName, attribs: kept };
      },
      script: (tagName, attribs) => {
        const kept: Record<string, string> = attribs.src ? { src: attribs.src, async: '' } : {};
        return { tagName, attribs: kept, text: '' };
      },
    },
  };
}

/** Limpia el HTML de un mensaje. allowScripts: si quien guarda tiene `post.scripts`. */
export function cleanPostHtml(input: string, allowScripts: boolean): CleanPost {
  // Por si acaso, el código que quedara dentro de un <script src> se vacía también aquí.
  const firstPass = sanitizeHtml(input, options(allowScripts))
    .replace(/<script\b([^>]*)>[\s\S]*?<\/script>/gi, '<script$1></script>')
    .trim();
  const isolated = /<script\b/i.test(firstPass) || /<link\b/i.test(firstPass);
  // Segunda pasada solo para los id (sin quitar nada más: el HTML ya está limpio).
  const html = sanitizeHtml(firstPass, {
    ...options(allowScripts),
    transformTags: idTransform(!isolated),
    exclusiveFilter: undefined,
  }).replace(/<script\b([^>]*)>[\s\S]*?<\/script>/gi, '<script$1></script>');
  const text = sanitizeHtml(html, { allowedTags: [], allowedAttributes: {} })
    .replace(/&nbsp;|&#160;| /g, ' ')
    .trim();
  const hasScripts = /<script\b/i.test(html);
  const hasStylesheets = /<link\b/i.test(html);
  return { html, hasScripts, hasStylesheets, isEmpty: text === '' && !hasScripts && !/<img\b/i.test(html) };
}

/** Texto visible de un HTML ya limpio (sin etiquetas y con las entidades básicas decodificadas). */
export function htmlToText(html: string): string {
  return sanitizeHtml(html, { allowedTags: [], allowedAttributes: {} })
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&amp;/g, '&');
}

/** Citas de un mensaje: los id de los mensajes citados (enlace del autor en «X escribió:»). */
export function quotedPostIds(html: string): string[] {
  const ids = new Set<string>();
  const pattern = /<blockquote class="cita"><p class="cita-autor"><a href="\/topics\/[0-9a-f-]{36}#post-([0-9a-f-]{36})"/g;
  for (const match of html.matchAll(pattern)) ids.add(match[1]!);
  return [...ids];
}

/** El mensaje sin las citas (para no repetir las menciones que había en lo citado). */
export function withoutQuotes(html: string): string {
  return html.replace(/<blockquote class="cita">[\s\S]*?<\/blockquote>/g, ' ');
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** A quién menciona un texto con @nombre (nombres públicos, sin distinguir mayúsculas). */
export function mentionedUserIds(text: string, members: { userId: string; displayName: string }[]): string[] {
  if (!text.includes('@')) return [];
  const ids: string[] = [];
  for (const member of members) {
    const name = member.displayName.trim();
    if (!name) continue;
    const pattern = new RegExp(`(^|[^\\p{L}\\p{N}_])@${escapeRegExp(name)}(?![\\p{L}\\p{N}_])`, 'iu');
    if (pattern.test(text)) ids.push(member.userId);
  }
  return ids;
}
