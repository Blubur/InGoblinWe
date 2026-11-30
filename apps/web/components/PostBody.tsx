'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * Contenido de un mensaje. El HTML ya viene limpio de la API (lista blanca en el servidor).
 *
 * - Sin scripts: se pinta dentro de .post-html, que lleva contain: paint y overflow: hidden, así que
 *   nada (ni un position: fixed) puede salirse del mensaje.
 * - Con hojas de estilo externas (<link rel="stylesheet">): en un iframe aislado sin scripts del
 *   mensaje, para que su CSS solo afecte al mensaje.
 * - Con scripts (<script src="https://…">, solo quien tiene post.scripts): se pinta en un iframe con
 *   sandbox="allow-scripts" y SIN allow-same-origin. El script corre en un origen opaco: no ve la
 *   sesión, no puede llamar a la API ni tocar esta página. Solo puede decirnos su altura.
 */
export function PostBody({ html, hasScripts }: { html: string; hasScripts?: boolean }) {
  if (hasScripts) return <SandboxedHtml html={html} allowScripts />;
  // Con hojas de estilo externas (<link rel="stylesheet">, ya filtradas por la API) también va
  // aislado: así su CSS solo afecta a este mensaje y no a la página.
  if (/<link\b/i.test(html)) return <SandboxedHtml html={html} />;
  return <PlainHtml html={html} />;
}

/** Copia al portapapeles. true si se pudo. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** Marca el botón como «Copiado» un momento (o «No se pudo copiar»). */
function flash(button: HTMLButtonElement, ok: boolean) {
  button.textContent = ok ? 'Copiado' : 'No se pudo copiar';
  window.setTimeout(() => {
    button.textContent = 'Copiar';
  }, 1500);
}

/**
 * HTML en la propia página, dentro de .post-html (contain: paint; overflow: hidden). A cada bloque
 * de código (<pre>) se le añade un botón «Copiar» que copia su texto.
 */
function PlainHtml({ html }: { html: string }) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const container = root.current;
    if (!container) return;
    const added: HTMLElement[] = [];
    container.querySelectorAll('pre').forEach((pre) => {
      const box = document.createElement('div');
      box.className = 'code-box';
      pre.replaceWith(box);
      box.appendChild(pre);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'code-copy';
      button.textContent = 'Copiar';
      button.addEventListener('click', async () => flash(button, await copyText(pre.innerText)));
      box.appendChild(button);
      added.push(box);
    });
    return () => {
      // Deja el HTML como estaba (por si React vuelve a usar el mismo nodo).
      added.forEach((box) => {
        const pre = box.querySelector('pre');
        if (pre) box.replaceWith(pre);
      });
    };
  }, [html]);
  // eslint-disable-next-line react/no-danger -- HTML limpiado por la API con lista blanca.
  return <div ref={root} className="post-html" dangerouslySetInnerHTML={{ __html: html }} />;
}

const FRAME_MAX_HEIGHT = 20_000;

/** Huella corta de un texto (FNV-1a), para usarla como key del iframe. */
function hashOf(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

/** Documento del iframe: CSP estricta, el HTML del mensaje y un script nuestro que solo envía la altura. */
function frameDocument(html: string, look: { color: string; font: string }, allowScripts: boolean): string {
  const csp = allowScripts
    ? "default-src 'none'; script-src https: 'nonce-goblins-alto'; style-src 'unsafe-inline' https:; img-src https: data:; font-src https:; connect-src https:; media-src https:"
    : "default-src 'none'; script-src 'nonce-goblins-alto'; style-src 'unsafe-inline' https:; img-src https: data:; font-src https:";
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<base target="_blank">
<style>
html,body{margin:0;padding:0;background:transparent}
body{color:${look.color};font:${look.font};overflow:hidden;overflow-wrap:anywhere}
img{max-width:100%;height:auto}
#post{contain:paint;overflow:hidden;position:relative}
.code-box{position:relative;margin:8px 0}
pre{margin:0;padding:12px 14px;padding-right:84px;overflow-x:auto;white-space:pre;border:1px solid #b6d6bb;border-radius:10px;background:#f6f3ec;color:#24382c;font:13px/1.5 ui-monospace,'Cascadia Code','Fira Code',Consolas,Menlo,monospace;tab-size:2}
:not(pre)>code{padding:1px 5px;border-radius:6px;background:#efeadd;font-family:ui-monospace,'Cascadia Code',Consolas,Menlo,monospace;font-size:.9em}
.code-copy{position:absolute;top:6px;right:6px;padding:3px 10px;border:1px solid #b6d6bb;border-radius:999px;background:#fff;color:#2f5440;font:12px system-ui,sans-serif;cursor:pointer}
#post>:first-child{margin-top:0}#post>:last-child{margin-bottom:0}
</style></head><body><div id="post">${html}</div>
<script nonce="goblins-alto">(function(){
document.querySelectorAll('#post pre').forEach(function(pre){var box=document.createElement('div');box.className='code-box';pre.parentNode.insertBefore(box,pre);box.appendChild(pre);var b=document.createElement('button');b.type='button';b.className='code-copy';b.textContent='Copiar';b.addEventListener('click',function(){parent.postMessage({goblinsCopy:pre.innerText},'*');b.textContent='Copiado';setTimeout(function(){b.textContent='Copiar';},1500);});box.appendChild(b);});
var last=0;function send(){var h=Math.ceil(document.documentElement.scrollHeight);if(h!==last){last=h;parent.postMessage({goblinsPostHeight:h},'*');}}
try{new ResizeObserver(send).observe(document.body);}catch(e){}window.addEventListener('load',send);setInterval(send,1000);send();})();</script>
</body></html>`;
}

/**
 * HTML en una caja aislada. allowScripts=false sirve para la vista previa del editor: ahí no se
 * ejecuta nada (ni siquiera lo que el limpiador quitaría al guardar).
 */
export function SandboxedHtml({ html, allowScripts = false }: { html: string; allowScripts?: boolean }) {
  const holder = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(80);
  const [look, setLook] = useState({ color: '#24382c', font: '16px/1.6 system-ui, sans-serif' });

  // La caja copia el color y la letra de la página para que no desentone.
  useEffect(() => {
    if (!holder.current) return;
    const style = window.getComputedStyle(holder.current);
    setLook({ color: style.color, font: `${style.fontSize}/${style.lineHeight} ${style.fontFamily}`.replace(/"/g, "'") });
  }, []);

  useEffect(() => {
    function onMessage(event: MessageEvent) {
      // Solo se hace caso a nuestro iframe: su altura (un número) y el texto de un bloque de código
      // para copiarlo (desde el iframe aislado no se puede usar el portapapeles directamente).
      if (!frame.current || event.source !== frame.current.contentWindow) return;
      const data = event.data as { goblinsPostHeight?: unknown; goblinsCopy?: unknown } | null;
      const value = data?.goblinsPostHeight;
      if (typeof value === 'number' && Number.isFinite(value)) {
        setHeight(Math.min(Math.max(Math.round(value), 20), FRAME_MAX_HEIGHT));
      }
      // Solo justo después de un clic (activación del usuario) y con un tamaño razonable: un script
      // del mensaje no puede cambiar el portapapeles cuando quiera.
      const text = data?.goblinsCopy;
      if (typeof text === 'string' && text.length <= 200_000 && navigator.userActivation?.isActive !== false) {
        void copyText(text);
      }
    }
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  // Para la altura hace falta nuestro script, así que la vista previa también lleva allow-scripts;
  // la CSP de dentro solo deja correr ese script (con nonce) cuando allowScripts es false.
  //
  // Cada contenido nuevo monta un iframe nuevo (key): cambiar el srcdoc de un iframe aislado ya
  // cargado deja en Chromium la caja en blanco aunque el documento se cargue (lo que le pasaba a la
  // vista previa del editor, que cambia mientras se escribe).
  const doc = frameDocument(html, look, allowScripts);
  return (
    <div ref={holder} className="post-frame">
      <iframe
        key={hashOf(doc)}
        ref={frame}
        title="Contenido del mensaje"
        sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
        referrerPolicy="no-referrer"
        srcDoc={doc}
        style={{ height }}
      />
    </div>
  );
}
