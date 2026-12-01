/** Texto blanco o oscuro según lo claro que sea el color de fondo. */
function textOn(hex: string): string {
  const value = Number.parseInt(hex.slice(1), 16);
  const r = (value >> 16) & 255;
  const g = (value >> 8) & 255;
  const b = value & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b > 160 ? '#1f2a24' : '#ffffff';
}

/** El mismo prefijo como HTML (para las plantillas). '' si no hay. */
export function prefixBadgeHtml(name: string | null | undefined, color: string | null | undefined): string {
  if (!name) return '';
  const background = color && /^#[0-9a-fA-F]{6}$/.test(color) ? color : '#4f7f63';
  const escaped = name.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  return `<span class="badge prefix" style="background: ${background}; color: ${textOn(background)}">${escaped}</span>`;
}

/** Prefijo de un tema ([Abierta], [Trama]…) con su color. */
export function PrefixBadge({ name, color }: { name: string | null; color: string | null }) {
  if (!name) return null;
  const background = color && /^#[0-9a-fA-F]{6}$/.test(color) ? color : '#4f7f63';
  return (
    <span className="badge prefix" style={{ background, color: textOn(background) }}>
      {name}
    </span>
  );
}
