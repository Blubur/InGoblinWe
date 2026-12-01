import type { Metadata } from 'next';
import { DM_Sans, Lora } from 'next/font/google';
import type { ReactNode } from 'react';

// Se descargan al compilar y se sirven desde el propio dominio.
const body = DM_Sans({ subsets: ['latin'], display: 'swap', variable: '--font-body' });
const display = Lora({ subsets: ['latin'], display: 'swap', variable: '--font-display' });

export const metadata: Metadata = {
  title: 'Goblins',
  description: 'Para que podamos hacer todos los foros que queramos <3',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es" className={`${body.variable} ${display.variable}`}>
      <head>
        {/* CSS base de Goblins (app/globals.css, copiado a public/ al compilar). Va aparte para que una
            comunidad pueda desactivarlo en sus páginas; Administración siempre lo lleva. */}
        <link id="goblins-css-base" rel="stylesheet" href="/goblins-base.css" />
      </head>
      <body>{children}</body>
    </html>
  );
}
