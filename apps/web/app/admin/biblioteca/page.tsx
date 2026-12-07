'use client';

import { AdminSection } from '../../../components/AdminTabs';
import { CommunityShell } from '../../../components/CommunityShell';
import { LibraryAdmin } from '../../../components/library/LibraryAdmin';

export default function LibraryPage() {
  return (
    <CommunityShell>
      {() => (
        <AdminSection tool={['customization.edit', 'extensions.manage']} denied="La biblioteca es para quien gestiona la personalización o las extensiones.">
          <LibraryAdmin />
        </AdminSection>
      )}
    </CommunityShell>
  );
}
