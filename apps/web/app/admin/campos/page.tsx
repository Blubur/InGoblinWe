'use client';

import Link from 'next/link';
import { CommunityShell } from '../../../components/CommunityShell';
import { ProfileFieldsAdmin } from '../../../components/ProfileFieldsAdmin';

export default function ProfileFieldsPage() {
  return (
    <CommunityShell>
      {(session) => (
        <>
          <p className="crumbs">
            <Link href="/">Inicio</Link>
            {' › Campos de perfil'}
          </p>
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
