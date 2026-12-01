'use client';

import { useParams } from 'next/navigation';
import { CommunityShell } from '../../../../components/CommunityShell';
import { ExtensionPage } from '../../../../components/ExtensionPage';

/** Página propia de una extensión activa: /x/<extensión>/<página>. */
export default function ExtensionPageRoute() {
  const { key, page } = useParams<{ key: string; page: string }>();
  return <CommunityShell>{() => <ExtensionPage extensionKey={decodeURIComponent(key)} pageName={decodeURIComponent(page)} />}</CommunityShell>;
}
