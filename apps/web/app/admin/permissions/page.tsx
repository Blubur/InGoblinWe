'use client';

import { AdminTabs } from '../../../components/AdminTabs';
import { CommunityShell } from '../../../components/CommunityShell';
import { RulesAdmin } from '../../../components/RulesAdmin';

export default function PermissionsPage() {
  return (
    <CommunityShell>
      {() => (
        <>
          <AdminTabs />
          <RulesAdmin />
        </>
      )}
    </CommunityShell>
  );
}
