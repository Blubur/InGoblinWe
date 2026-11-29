'use client';

import Link from 'next/link';
import { CommunityShell } from '../../../components/CommunityShell';
import { RulesAdmin } from '../../../components/RulesAdmin';

export default function PermissionsPage() {
  return (
    <CommunityShell>
      {() => (
        <>
          <p className="crumbs">
            <Link href="/">Inicio</Link>
            {' › Permisos'}
          </p>
          <RulesAdmin />
        </>
      )}
    </CommunityShell>
  );
}
