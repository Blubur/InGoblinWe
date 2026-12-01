'use client';

import { AdminSection } from '../../../components/AdminTabs';
import { CommunityShell } from '../../../components/CommunityShell';
import { GroupsAdmin } from '../../../components/GroupsAdmin';

export default function GroupsPage() {
  return (
    <CommunityShell>
      {() => (
        <AdminSection tool="groups.manage" denied="No tienes permiso para gestionar los grupos.">
          <GroupsAdmin />
        </AdminSection>
      )}
    </CommunityShell>
  );
}
