'use client';

import { AdminTabs } from '../../../components/AdminTabs';
import { CommunityShell } from '../../../components/CommunityShell';
import { GroupsAdmin } from '../../../components/GroupsAdmin';

export default function GroupsPage() {
  return (
    <CommunityShell>
      {() => (
        <>
          <AdminTabs />
          <GroupsAdmin />
        </>
      )}
    </CommunityShell>
  );
}
