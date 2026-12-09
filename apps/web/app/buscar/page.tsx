'use client';

import { CommunityShell } from '../../components/CommunityShell';
import { SearchPage } from '../../components/SearchPage';

export default function BuscarPage() {
  return <CommunityShell>{() => <SearchPage />}</CommunityShell>;
}
