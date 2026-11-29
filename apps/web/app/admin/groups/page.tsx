'use client';

import Link from 'next/link';
import { CommunityShell } from '../../../components/CommunityShell';
import { GroupsAdmin } from '../../../components/GroupsAdmin';

export default function GroupsPage() {
  return (
    <CommunityShell>
      {() => (
        <>
          <p className="crumbs">
            <Link href="/">Inicio</Link>
            {' › Grupos'}
          </p>
          <GroupsAdmin />
        </>
      )}
    </CommunityShell>
  );
}
