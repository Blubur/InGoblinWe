'use client';

import { AdminTabs } from '../../../components/AdminTabs';
import { CommunityShell } from '../../../components/CommunityShell';
import { CustomizationPanel } from '../../../components/CustomizationPanel';

export default function CustomizationPage() {
  return (
    <CommunityShell>
      {(session) => (
        <>
          <AdminTabs />
          {session.role === 'admin' ? (
            <CustomizationPanel />
          ) : (
            <p className="error">Solo los administradores personalizan la comunidad.</p>
          )}
        </>
      )}
    </CommunityShell>
  );
}
