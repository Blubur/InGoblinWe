'use client';

import { useParams } from 'next/navigation';
import { CommunityShell } from '../../../components/CommunityShell';
import { InventoryPage } from '../../../components/economy/InventoryPage';

export default function InventarioPage() {
  const { id } = useParams<{ id: string }>();
  return <CommunityShell>{() => <InventoryPage userId={decodeURIComponent(id)} />}</CommunityShell>;
}
