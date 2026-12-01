'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { CommunityShell, type Session } from '../../components/CommunityShell';

function ToOwn({ session }: { session: Session }) {
  const router = useRouter();
  useEffect(() => router.replace(`/inventario/${session.id}`), [router, session.id]);
  return <p className="notice">Cargando…</p>;
}

/** /inventario lleva al inventario propio. */
export default function MyInventoryPage() {
  return <CommunityShell>{(session) => <ToOwn session={session} />}</CommunityShell>;
}
