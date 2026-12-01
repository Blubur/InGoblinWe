'use client';

import Link from 'next/link';
import { useEffect, useMemo } from 'react';
import { stripActiveContent } from '../lib/activeContent';
import { TemplatePage } from './CommunityCustomization';
import { useActiveExtensions } from './CommunityShell';

/** Zona del contenido de una página de extensión (igual que pageZone en la API). */
export function extensionPageZone(key: string, page: string): string {
  return `${key}-pagina-${page}`;
}

/**
 * Página propia de una extensión (/x/<id>/<nombre>), pintada con templates/pagina_extension.html.
 * Su contenido es la zona «<id>-pagina-<nombre>», que rellena el script de la extensión; mientras,
 * se ve paginas/<nombre>.html (limpio, sin nada que ejecute código).
 */
export function ExtensionPage({ extensionKey, pageName }: { extensionKey: string; pageName: string }) {
  const extensions = useActiveExtensions();
  const extension = extensions?.find((item) => item.key === extensionKey);
  const page = extension?.pages.find((item) => item.nombre === pageName);

  useEffect(() => {
    if (page) document.title = page.titulo;
  }, [page]);

  const zone = extensionPageZone(extensionKey, pageName);
  // El contenido inicial, limpio. El mismo string mientras no cambie: React no vuelve a tocar el
  // interior, y la extensión lo puede sustituir con goblins.zona().
  const initial = useMemo(() => (typeof document === 'undefined' ? '' : stripActiveContent(page?.html ?? '', ['button'])), [page?.html]);

  const data = useMemo(
    () =>
      extension && page
        ? {
            extension: {
              id: extension.key,
              nombre: extension.name,
              version: extension.version,
              pagina: { nombre: page.nombre, titulo: page.titulo, url: `/x/${extension.key}/${page.nombre}` },
            },
          }
        : {},
    [extension, page],
  );

  if (extensions === undefined) return <p className="notice">Cargando…</p>;
  if (!extension || !page) {
    return (
      <>
        <p className="crumbs">
          <Link href="/">Inicio</Link>
        </p>
        <p className="error">Esta página no existe o su extensión no está activa.</p>
      </>
    );
  }

  const content = (
    <div className="goblins-zone extension-page-content" data-goblins-zona={zone} dangerouslySetInnerHTML={{ __html: initial }} />
  );
  return (
    <TemplatePage
      name="pagina_extension"
      data={data}
      components={{ contenido: () => content }}
      fallback={
        <>
          <p className="crumbs">
            <Link href="/">Inicio</Link> › {page.titulo}
          </p>
          <h2 className="page-title">{page.titulo}</h2>
          <div className="card extension-page">{content}</div>
        </>
      }
    />
  );
}
