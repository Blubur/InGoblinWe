'use client';

import { AdminSection } from '../../../components/AdminTabs';
import { CommunityShell } from '../../../components/CommunityShell';
import { ProfileFieldsAdmin } from '../../../components/ProfileFieldsAdmin';

export default function ProfileFieldsPage() {
  return (
    <CommunityShell>
      {() => (
        <AdminSection tool="profile_fields.manage" denied="No tienes permiso para gestionar los campos de perfil.">
          <ProfileFieldsAdmin />
        </AdminSection>
      )}
    </CommunityShell>
  );
}
