'use client';

import { AdminSection } from '../../../components/AdminTabs';
import { CommunityShell } from '../../../components/CommunityShell';
import { RulesAdmin } from '../../../components/RulesAdmin';

export default function PermissionsPage() {
  return (
    <CommunityShell>
      {() => (
        <AdminSection tool="access.manage" denied="No tienes permiso para gestionar los permisos.">
          <RulesAdmin />
        </AdminSection>
      )}
    </CommunityShell>
  );
}
