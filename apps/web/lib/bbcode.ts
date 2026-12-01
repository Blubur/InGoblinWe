/**
 * BBCode de los campos de texto largo, convertido a HTML seguro: primero se escapa todo el texto y
 * después se cambian solo las etiquetas conocidas, con los enlaces e imágenes solo por https y los
 * colores y tamaños comprobados. No admite HTML.
 *
 * [b] [i] [u] [s] [center] [quote] [code] [color=#hex|nombre] [size=8-36] [url] [url=…] [img] [list][*][/list]
 */
function escape(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function safeUrl(url: string): string | null {
  // El texto ya está escapado: &amp; vuelve a & para comprobarlo y se escapa otra vez al salir.
  const raw = url.replace(/&amp;/g, '&').trim();
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' && !/\s/.test(raw) ? escape(raw) : null;
  } catch {
    return null;
  }
}

const COLOR = /^(#[0-9a-f]{3}|#[0-9a-f]{6}|[a-z]{3,20})$/i;

export function bbcodeToHtml(source: string): string {
  let html = escape(source);
  const simple: [RegExp, string][] = [
    [/\[b\]([\s\S]*?)\[\/b\]/gi, '<strong>$1</strong>'],
    [/\[i\]([\s\S]*?)\[\/i\]/gi, '<em>$1</em>'],
    [/\[u\]([\s\S]*?)\[\/u\]/gi, '<u>$1</u>'],
    [/\[s\]([\s\S]*?)\[\/s\]/gi, '<s>$1</s>'],
    [/\[center\]([\s\S]*?)\[\/center\]/gi, '<div style="text-align:center">$1</div>'],
    [/\[quote\]([\s\S]*?)\[\/quote\]/gi, '<blockquote>$1</blockquote>'],
    [/\[code\]([\s\S]*?)\[\/code\]/gi, '<code>$1</code>'],
  ];
  // Varias pasadas para las etiquetas anidadas ([b][i]…[/i][/b]).
  for (let pass = 0; pass < 3; pass++) {
    for (const [pattern, replacement] of simple) html = html.replace(pattern, replacement);
    html = html.replace(/\[color=([^\]]{1,20})\]([\s\S]*?)\[\/color\]/gi, (all, color: string, text: string) =>
      COLOR.test(color) ? `<span style="color:${color}">${text}</span>` : text,
    );
    html = html.replace(/\[size=(\d{1,2})\]([\s\S]*?)\[\/size\]/gi, (all, size: string, text: string) => {
      const px = Math.min(Math.max(Number(size), 8), 36);
      return `<span style="font-size:${px}px">${text}</span>`;
    });
  }
  html = html.replace(/\[url=([^\]]{1,500})\]([\s\S]*?)\[\/url\]/gi, (all, url: string, text: string) => {
    const href = safeUrl(url);
    return href ? `<a href="${href}" target="_blank" rel="nofollow ugc noopener noreferrer">${text}</a>` : text;
  });
  html = html.replace(/\[url\]([^[]{1,500})\[\/url\]/gi, (all, url: string) => {
    const href = safeUrl(url);
    return href ? `<a href="${href}" target="_blank" rel="nofollow ugc noopener noreferrer">${href}</a>` : url;
  });
  html = html.replace(/\[img\]([^[]{1,500})\[\/img\]/gi, (all, url: string) => {
    const src = safeUrl(url);
    return src ? `<img src="${src}" alt="" loading="lazy" referrerpolicy="no-referrer" />` : '';
  });
  html = html.replace(/\[list\]([\s\S]*?)\[\/list\]/gi, (all, items: string) => {
    const lis = items
      .split(/\[\*\]/)
      .map((item) => item.trim())
      .filter(Boolean)
      .map((item) => `<li>${item}</li>`)
      .join('');
    return `<ul>${lis}</ul>`;
  });
  return html.replace(/\n/g, '<br />');
}

/** El texto sin etiquetas BBCode (para resúmenes cortos). */
export function bbcodeToText(source: string): string {
  return source.replace(/\[\/?[a-z*]+(?:=[^\]]*)?\]/gi, '');
}
