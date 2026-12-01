'use client';

import { CommunityShell } from '../../components/CommunityShell';
import { ModerationPage } from '../../components/moderation/ModerationPage';

export default function ModeracionPage() {
  return <CommunityShell>{(session) => <ModerationPage session={session} />}</CommunityShell>;
}
