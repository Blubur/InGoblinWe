'use client';

import { useState, type MouseEvent } from 'react';
import { Icon } from './Icon';

/**
 * Enlace propio de un tema o mensaje. Al pulsarlo copia la dirección completa al portapapeles
 * (y marca un momento que se ha copiado); como es un enlace de verdad, también se puede abrir o
 * copiar con el botón derecho.
 */
export function CopyLink({ path, label }: { path: string; label: string }) {
  const [copied, setCopied] = useState(false);

  async function copy(event: MouseEvent<HTMLAnchorElement>) {
    // Ctrl/Cmd/Mayús + clic o clic central: que el navegador haga lo suyo (abrir en pestaña nueva…).
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    try {
      await navigator.clipboard.writeText(new URL(path, window.location.origin).toString());
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      window.location.assign(path);
    }
  }

  return (
    <a
      href={path}
      className={copied ? 'copy-link copied' : 'copy-link'}
      title={copied ? 'Enlace copiado' : label}
      aria-label={label}
      onClick={copy}
    >
      <Icon name={copied ? 'check' : 'link'} size={15} />
    </a>
  );
}
