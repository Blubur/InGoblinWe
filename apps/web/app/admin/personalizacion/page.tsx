'use client';

import { AdminSection } from '../../../components/AdminTabs';
import { CommunityShell } from '../../../components/CommunityShell';
import { CustomizationPanel } from '../../../components/CustomizationPanel';

export default function CustomizationPage() {
  return (
    <CommunityShell>
      {() => (
        <AdminSection tool="customization.edit" denied="No tienes permiso para editar la personalización.">
          <CustomizationPanel />
        </AdminSection>
      )}
    </CommunityShell>
  );
}
