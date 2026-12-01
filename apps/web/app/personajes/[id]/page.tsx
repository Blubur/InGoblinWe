'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Avatar } from '../../../components/Avatar';
import { CommunityShell, type Session } from '../../../components/CommunityShell';
import { ProfileFieldsSection } from '../../../components/ProfileFieldsSection';
import { api, type Character } from '../../../lib/api';

export default function CharacterPage() {
  const { id } = useParams<{ id: string }>();
  return <CommunityShell>{(session) => <CharacterProfile id={id} session={session} />}</CommunityShell>;
}

function CharacterProfile({ id, session }: { id: string; session: Session }) {
  const [character, setCharacter] = useState<Character | undefined>();
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    let cancelled = false;
    void api<{ character: Character }>(`/characters/${id}`).then((result) => {
      if (cancelled) return;
      if (!result.ok) return setError(result.message);
      setCharacter(result.data.character);
    });
    return () => {
      cancelled = true;
    };
  }, [id]);

  return (
    <>
      <p className="crumbs">
        <Link href="/">Inicio</Link>
        {' › Personaje'}
      </p>
      {error && <p className="error">{error}</p>}
      {!character && !error && <p className="notice">Cargando…</p>}
      {character && (
        <>
          <div className="profile-head">
            <Avatar name={character.name} url={character.avatarUrl} size="lg" />
            <h2 className="page-title">{character.name}</h2>
          </div>
          <p className="muted">
            Personaje de <Link href={`/users/${character.userId}`}>{character.ownerName}</Link>
          </p>
          <section className="card profile">
            <h2>Descripción</h2>
            {character.bio ? <p className="post-body">{character.bio}</p> : <p className="muted">Sin descripción.</p>}
            {character.signature && (
              <>
                <h2>Firma</h2>
                <p className="post-body">{character.signature}</p>
              </>
            )}
          </section>
          <ProfileFieldsSection
            target="character"
            ownerId={character.id}
            canEdit={character.userId === session.id || session.role === 'admin'}
          />
        </>
      )}
    </>
  );
}
