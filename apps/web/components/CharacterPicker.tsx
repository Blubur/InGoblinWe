'use client';

import { useEffect, useState } from 'react';
import { api, type Character } from '../lib/api';

/** Personajes propios en esta comunidad (se piden una vez por página). */
let cache: Promise<Character[]> | null = null;
function myCharacters(): Promise<Character[]> {
  cache ??= api<{ characters: Character[] }>('/characters').then((result) => (result.ok ? result.data.characters : []));
  return cache;
}

/** Tras crear, cambiar o borrar personajes: que el selector los vuelva a pedir. */
export function forgetMyCharacters(): void {
  cache = null;
}

/**
 * Con quién se escribe el mensaje: la propia cuenta o uno de sus personajes. No se muestra si la
 * persona no tiene personajes. value '' = como la propia cuenta.
 */
export function CharacterPicker({
  accountName,
  value,
  onChange,
}: {
  accountName: string;
  value: string;
  onChange: (characterId: string) => void;
}) {
  const [characters, setCharacters] = useState<Character[]>([]);
  useEffect(() => {
    let cancelled = false;
    void myCharacters().then((list) => {
      if (!cancelled) setCharacters(list);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  if (characters.length === 0) return null;
  return (
    <label>
      Escribir como
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{accountName} (tu cuenta)</option>
        {characters.map((character) => (
          <option key={character.id} value={character.id}>
            {character.name}
          </option>
        ))}
      </select>
    </label>
  );
}
