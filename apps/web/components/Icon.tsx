/**
 * Iconos de Lucide (https://lucide.dev, licencia ISC), la biblioteca estándar de Goblins según el
 * documento maestro. Van en línea como SVG (el formato recomendado) y toman el color del texto.
 */
import { ICON_PATHS, type IconName } from '../lib/icons';

export type { IconName };

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg
      className={`icon icon-${name}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {ICON_PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
