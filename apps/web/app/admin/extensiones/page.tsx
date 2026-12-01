'use client';

import { AdminSection } from '../../../components/AdminTabs';
import { CommunityShell } from '../../../components/CommunityShell';
import { ExtensionsAdmin } from '../../../components/ExtensionsAdmin';

export default function ExtensionsPage() {
  return (
    <CommunityShell>
      {() => (
        <AdminSection tool="extensions.manage" denied="No tienes permiso para gestionar las extensiones.">
          <ExtensionsAdmin />
        </AdminSection>
      )}
    </CommunityShell>
  );
}
