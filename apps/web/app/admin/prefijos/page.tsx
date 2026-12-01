'use client';

import { AdminTabs } from '../../../components/AdminTabs';
import { CommunityShell } from '../../../components/CommunityShell';
import { PrefixesAdmin } from '../../../components/PrefixesAdmin';

export default function PrefixesPage() {
  return (
    <CommunityShell>
      {(session) => (
        <>
          <AdminTabs />
          {session.role === 'admin' ? <PrefixesAdmin /> : <p className="error">Solo los administradores gestionan los prefijos.</p>}
        </>
      )}
    </CommunityShell>
  );
}
