'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { previewActive, previewEnvironment, TemplateHtml } from '../../../components/CommunityCustomization';
import { CommunityShell, useAdminTools, type Session } from '../../../components/CommunityShell';
import { api } from '../../../lib/api';

export default function CustomPage() {
  const { slug } = useParams<{ slug: string[] }>();
  const name = (Array.isArray(slug) ? slug : [slug]).map((part) => decodeURIComponent(part)).join('/');
  return <CommunityShell>{(session) => <PageView name={name} session={session} />}</CommunityShell>;
}

/** Página propia de la comunidad (de pages/ en Personalización, una vez publicada). */
function PageView({ name, session }: { name: string; session: Session }) {
  const tools = useAdminTools();
  const [page, setPage] = useState<{ title: string; html: string } | undefined>();
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    let cancelled = false;
    setPage(undefined);
    setError(undefined);
    const preview = previewActive(session.role === 'admin' || Boolean(tools?.includes('customization.edit')));
    const query = new URLSearchParams({ nombre: name });
    if (preview) {
      query.set('vista-previa', '1');
      const environment = previewEnvironment();
      if (environment) query.set('entorno', environment);
    }
    void api<{ page: { title: string; html: string } }>(`/customization/page?${query.toString()}`).then((result) => {
      if (cancelled) return;
      if (result.ok) {
        setPage(result.data.page);
        document.title = result.data.page.title;
      } else setError(result.message);
    });
    return () => {
      cancelled = true;
    };
  }, [name, session.role, tools]);

  return (
    <>
      <p className="crumbs">
        <Link href="/">Inicio</Link>
        {page ? ` › ${page.title}` : ''}
      </p>
      {error && <p className="error">{error}</p>}
      {!page && !error && <p className="notice">Cargando…</p>}
      {/* Plantilla de los administradores, pintada con los datos de quien mira. */}
      {page && <TemplateHtml source={page.html} className="card custom-page" />}
    </>
  );
}
