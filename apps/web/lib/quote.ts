import type { Post } from './api';
import { authorLabel } from './format';

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * HTML para citar un mensaje en una respuesta: un <blockquote class="cita"> con quién lo escribió
 * (enlazado al mensaje) y su contenido. Se quitan las citas que el mensaje traía dentro (para que
 * no se aniden sin fin) y sus scripts y hojas de estilo (son del otro mensaje y la respuesta no
 * debe heredarlos). Lo demás lo vuelve a limpiar la API al guardar.
 */
export function quoteHtml(post: Post): string {
  const doc = new DOMParser().parseFromString(`<div>${post.body}</div>`, 'text/html');
  const root = doc.body.firstElementChild ?? doc.body;
  root.querySelectorAll('blockquote.cita, script, link').forEach((node) => node.remove());
  // Los id de la página llevan prefijo; dentro de la cita no hacen falta.
  root.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
  const author = escapeHtml(post.characterName ?? authorLabel(post.authorName));
  return (
    `<blockquote class="cita"><p class="cita-autor"><a href="/topics/${post.topicId}#post-${post.id}">${author}</a> escribió:</p>` +
    `${root.innerHTML.trim()}</blockquote><p></p>`
  );
}
