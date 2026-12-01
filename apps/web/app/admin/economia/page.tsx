'use client';

import { AdminSection } from '../../../components/AdminTabs';
import { CommunityShell } from '../../../components/CommunityShell';
import { EconomyAdmin } from '../../../components/economy/EconomyAdmin';

export default function EconomyPage() {
  return (
    <CommunityShell>
      {(session) => (
        <AdminSection tool="economy.manage" denied="No tienes permiso para gestionar los puntos y la tienda.">
          <EconomyAdmin session={session} />
        </AdminSection>
      )}
    </CommunityShell>
  );
}
