'use client';

import { AdminHome } from '../../components/AdminTabs';
import { CommunityShell } from '../../components/CommunityShell';

/** /admin lleva a la primera sección que puede abrir quien mira. */
export default function AdminPage() {
  return <CommunityShell>{() => <AdminHome />}</CommunityShell>;
}
