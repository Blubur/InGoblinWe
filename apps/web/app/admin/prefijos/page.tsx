'use client';

import { AdminSection } from '../../../components/AdminTabs';
import { CommunityShell } from '../../../components/CommunityShell';
import { PrefixesAdmin } from '../../../components/PrefixesAdmin';

export default function PrefixesPage() {
  return (
    <CommunityShell>
      {() => (
        <AdminSection tool="prefixes.manage" denied="No tienes permiso para gestionar los prefijos.">
          <PrefixesAdmin />
        </AdminSection>
      )}
    </CommunityShell>
  );
}
