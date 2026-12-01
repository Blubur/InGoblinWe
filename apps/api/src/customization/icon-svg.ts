import sanitizeHtml from 'sanitize-html';

/**
 * Saneado de los iconos SVG propios (icons/*.svg). Va aparte de icons.ts para cargarlo solo al
 * compilar una personalización que tenga iconos.
 */

/** Etiquetas y atributos SVG que se conservan (sin scripts, estilos, enlaces, <use> ni <foreignObject>). */
const SVG_TAGS = [
  'svg',
  'g',
  'path',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'rect',
  'defs',
  'linearGradient',
  'radialGradient',
  'stop',
  'clipPath',
  'mask',
  'title',
  'desc',
];
const SVG_ATTRIBUTES = [
  'xmlns',
  'viewBox',
  'width',
  'height',
  'fill',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-miterlimit',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-opacity',
  'fill-opacity',
  'fill-rule',
  'clip-rule',
  'opacity',
  'd',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'points',
  'transform',
  'offset',
  'stop-color',
  'stop-opacity',
  'gradientUnits',
  'gradientTransform',
  'clip-path',
  'mask',
  'id',
  'class',
  'preserveAspectRatio',
];

/**
 * Sanea un SVG subido por la comunidad: solo dibujo (ver listas de arriba). Las referencias
 * internas (fill="url(#degradado)", clip-path) se permiten solo hacia un id del propio SVG.
 * Devuelve null si no queda un <svg>.
 */
export function sanitizeSvg(source: string): string | null {
  const clean = sanitizeHtml(source, {
    allowedTags: SVG_TAGS,
    allowedAttributes: { '*': SVG_ATTRIBUTES },
    allowedSchemes: [],
    allowProtocolRelative: false,
    disallowedTagsMode: 'discard',
    nonTextTags: ['script', 'style', 'textarea', 'option', 'noscript', 'foreignObject'],
    parser: { lowerCaseTags: false, lowerCaseAttributeNames: false },
    transformTags: {
      '*': (tagName: string, attribs: Record<string, string>) => {
        const kept: Record<string, string> = {};
        for (const [name, value] of Object.entries(attribs)) {
          // url(...) solo hacia #ids del propio SVG (nada de cargar cosas de fuera).
          if (/url\s*\(/i.test(value) && !/^url\(\s*#[A-Za-z0-9_-]+\s*\)$/.test(value.trim())) continue;
          kept[name] = value;
        }
        return { tagName, attribs: kept };
      },
    },
  }).trim();
  return clean.startsWith('<svg') ? clean : null;
}
