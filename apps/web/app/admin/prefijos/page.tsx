'use client';

import Link from 'next/link';
import { CommunityShell } from '../../../components/CommunityShell';
import { PrefixesAdmin } from '../../../components/PrefixesAdmin';

export default function PrefixesPage() {
  return (
    <CommunityShell>
      {(session) => (
        <>
          <p className="crumbs">
            <Link href="/">Inicio</Link>
            {' › Prefijos'}
          </p>
          {session.role === 'admin' ? <PrefixesAdmin /> : <p className="error">Solo los administradores gestionan los prefijos.</p>}
        </>
      )}
    </CommunityShell>
  );
}
