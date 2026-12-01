'use client';

import { AdminSection } from '../../../components/AdminTabs';
import { CommunityShell } from '../../../components/CommunityShell';
import { DiceAdmin } from '../../../components/DiceAdmin';

export default function DicePage() {
  return (
    <CommunityShell>
      {() => (
        <AdminSection tool="dice.manage" denied="No tienes permiso para gestionar los dados.">
          <DiceAdmin />
        </AdminSection>
      )}
    </CommunityShell>
  );
}
