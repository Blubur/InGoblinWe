'use client';

import { CommunityShell } from '../../components/CommunityShell';
import { ShopPage } from '../../components/economy/ShopPage';

export default function TiendaPage() {
  return <CommunityShell>{(session) => <ShopPage session={session} />}</CommunityShell>;
}
