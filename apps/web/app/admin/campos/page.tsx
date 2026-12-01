'use client';

import { AdminTabs } from '../../../components/AdminTabs';
import { CommunityShell } from '../../../components/CommunityShell';
import { ProfileFieldsAdmin } from '../../../components/ProfileFieldsAdmin';

export default function ProfileFieldsPage() {
  return (
    <CommunityShell>
      {(session) => (
        <>
          <AdminTabs />
          {session.role === 'admin' ? (
            <ProfileFieldsAdmin />
          ) : (
            <p className="error">Solo los administradores gestionan los campos de perfil.</p>
          )}
        </>
      )}
    </CommunityShell>
  );
}
