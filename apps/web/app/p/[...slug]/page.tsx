'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { previewActive } from '../../../components/CommunityCustomization';
import { CommunityShell, type Session } from '../../../components/CommunityShell';
import { api } from '../../../lib/api';

export default function CustomPage() {
  const { slug } = useParams<{ slug: string[] }>();
  const name = (Array.isArray(slug) ? slug : [slug]).map((part) => decodeURIComponent(part)).join('/');
  return <CommunityShell>{(session) => <PageView name={name} session={session} />}</CommunityShell>;
}

/** Página propia de la comunidad (de pages/ en Personalización, una vez publicada). */
function PageView({ name, session }: { name: string; session: Session }) {
  const [page, setPage] = useState<{ title: string; html: string } | undefined>();
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    let cancelled = false;
    setPage(undefined);
    setError(undefined);
    const preview = previewActive(session.role === 'admin');
    const query = new URLSearchParams({ nombre: name });
    if (preview) query.set('vista-previa', '1');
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
  }, [name, session.role]);

  return (
    <>
      <p className="crumbs">
        <Link href="/">Inicio</Link>
        {page ? ` › ${page.title}` : ''}
      </p>
      {error && <p className="error">{error}</p>}
      {!page && !error && <p className="notice">Cargando…</p>}
      {/* HTML de los administradores de la comunidad (de confianza, como su JavaScript). */}
      {page && <article className="card custom-page" dangerouslySetInnerHTML={{ __html: page.html }} />}
    </>
  );
}
