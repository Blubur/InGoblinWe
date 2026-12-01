/** Texto blanco o oscuro según lo claro que sea el color de fondo. */
function textOn(hex: string): string {
  const value = Number.parseInt(hex.slice(1), 16);
  const r = (value >> 16) & 255;
  const g = (value >> 8) & 255;
  const b = value & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b > 160 ? '#1f2a24' : '#ffffff';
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
