'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { ADMIN_SECTIONS } from '../../components/AdminTabs';

/** /admin lleva a la primera sección (Grupos). */
export default function AdminPage() {
  const router = useRouter();
  useEffect(() => {
    router.replace(ADMIN_SECTIONS[0].href);
  }, [router]);
  return (
    <main>
      <p className="notice">Cargando…</p>
    </main>
  );
}
