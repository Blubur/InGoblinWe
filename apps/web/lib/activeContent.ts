/**
 * Limpieza de HTML que no debe ejecutar código: el de las plantillas de las páginas sin sesión
 * (login, registro) y el que mandan los scripts aislados a sus zonas.
 */

/** Etiquetas que nunca se pintan (código, marcos, formularios y campos, animaciones SVG…). */
const ACTIVE_TAGS = [
  'script',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'applet',
  'base',
  'meta',
  'form',
  'input',
  'textarea',
  'select',
  'button',
  'portal',
  'animate',
  'set',
  'animateMotion',
  'animateTransform',
];
const URL_ATTRIBUTES = new Set(['href', 'src', 'action', 'xlink:href', 'data', 'formaction', 'poster', 'background']);

/**
 * Quita de un HTML lo que puede ejecutar código o recoger datos: etiquetas activas, atributos
 * on…, srcdoc y enlaces javascript:/vbscript: (o data: fuera de src). Se analiza en un <template>,
 * que no ejecuta ni carga nada. allow: etiquetas de la lista que sí se permiten (p. ej. button).
 */
export function stripActiveContent(html: string, allow: string[] = []): string {
  const box = document.createElement('template');
  box.innerHTML = html;
  const blocked = ACTIVE_TAGS.filter((tag) => !allow.includes(tag)).join(',');
  box.content.querySelectorAll(blocked).forEach((element) => element.remove());
  box.content.querySelectorAll('*').forEach((element) => {
    for (const attribute of [...element.attributes]) {
      const name = attribute.name.toLowerCase();
      const value = attribute.value.replace(/[\s\u0000-\u001f]/g, '').toLowerCase();
      const badUrl =
        URL_ATTRIBUTES.has(name) &&
        (value.startsWith('javascript:') || value.startsWith('vbscript:') || (value.startsWith('data:') && name !== 'src'));
      if (name.startsWith('on') || name === 'srcdoc' || badUrl) element.removeAttribute(attribute.name);
    }
    // Un botón dentro de una zona nunca envía nada: solo avisa al script (data-goblins-accion).
    if (element.tagName === 'BUTTON') element.setAttribute('type', 'button');
  });
  return box.innerHTML;
}
