'use client';

import { CommunityShell } from '../../components/CommunityShell';
import { RankingPage } from '../../components/economy/RankingPage';

export default function ClasificacionPage() {
  return <CommunityShell>{(session) => <RankingPage session={session} />}</CommunityShell>;
}
