'use client';

import { useState } from 'react';
import { AdminSection } from '../../../components/AdminTabs';
import { CommunityShell } from '../../../components/CommunityShell';
import { ProfileFieldsAdmin, type ProfileAdminNav } from '../../../components/ProfileFieldsAdmin';
import { ProfileSectionsAdmin } from '../../../components/ProfileSectionsAdmin';

const TABS = [
  { key: 'secciones', label: 'Secciones' },
  { key: 'campos', label: 'Campos' },
] as const;

/** Administración › Perfil: las secciones del perfil (orden y quién ve cada una) y los campos de perfil. */
export default function ProfileAdminPage() {
  const [tab, setTab] = useState<ProfileAdminNav['tab']>('secciones');
  const nav: ProfileAdminNav = { tabs: TABS, tab, onTab: setTab };
  return (
    <CommunityShell>
      {() => (
        <AdminSection tool="profile_fields.manage" denied="No tienes permiso para configurar el perfil.">
          {tab === 'secciones' ? <ProfileSectionsAdmin nav={nav} /> : <ProfileFieldsAdmin nav={nav} />}
        </AdminSection>
      )}
    </CommunityShell>
  );
}
