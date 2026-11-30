'use client';

import { useEffect, useState } from 'react';

/**
 * Avatar de una persona: la imagen de su enlace recortada en el hexágono, o su inicial si no
 * tiene o si el enlace no carga. La imagen está alojada fuera: se pide sin enviar la página de
 * origen (referrerPolicy) y nunca pasa por nuestro servidor.
 */
export function Avatar({ name, url, size = 'md' }: { name: string | null; url?: string | null; size?: 'sm' | 'md' | 'lg' }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [url]);
  const initial = [...(name ?? '').trim()][0]?.toUpperCase() ?? '?';
  return (
    <span className={`avatar hex avatar-${size}`} aria-hidden="true">
      {url && !broken ? (
        <img src={url} alt="" referrerPolicy="no-referrer" loading="lazy" decoding="async" onError={() => setBroken(true)} />
      ) : (
        initial
      )}
    </span>
  );
}
