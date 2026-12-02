'use client';

import { AdminDashboard } from '../../components/AdminDashboard';
import { CommunityShell } from '../../components/CommunityShell';

/** /admin: el Escritorio de Administración. */
export default function AdminPage() {
  return <CommunityShell>{(session) => <AdminDashboard session={session} />}</CommunityShell>;
}
