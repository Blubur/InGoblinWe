'use client';

import { useEffect, useState } from 'react';
import { api } from './api';

/**
 * Direcciones cortas de perfiles (/u23) y personajes (/pj12).
 *
 * Los mensajes, temas y avisos traen el id (uuid) de cada persona o personaje; el número corto se
 * pide aparte, en lotes (GET /short-ids), la primera vez que hace falta un enlace. Mientras llega,
 * el enlace apunta a la dirección larga (que también funciona: el perfil corrige la barra de
 * direcciones). Cuando llegan los números, los componentes suscritos con useShortLinks() se
 * vuelven a pintar ya con /u23.
 *
 * La caché es de la pestaña: cada comunidad tiene su host, así que no se mezclan.
 */

const users = new Map<string, number>();
const characters = new Map<string, number>();
const asked = new Set<string>();
const pendingUsers = new Set<string>();
const pendingCharacters = new Set<string>();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BATCH = 200;

function notify() {
  for (const listener of listeners) listener();
}

async function flush() {
  timer = undefined;
  while (pendingUsers.size > 0 || pendingCharacters.size > 0) {
    const userIds = [...pendingUsers].slice(0, BATCH);
    const characterIds = [...pendingCharacters].slice(0, BATCH);
    for (const id of userIds) pendingUsers.delete(id);
    for (const id of characterIds) pendingCharacters.delete(id);
    const query = new URLSearchParams();
    if (userIds.length) query.set('usuarios', userIds.join(','));
    if (characterIds.length) query.set('personajes', characterIds.join(','));
    const result = await api<{ users: Record<string, number>; characters: Record<string, number> }>(`/short-ids?${query.toString()}`);
    if (!result.ok) continue;
    for (const [id, n] of Object.entries(result.data.users)) users.set(id, n);
    for (const [id, n] of Object.entries(result.data.characters)) characters.set(id, n);
    notify();
  }
}

function request(kind: 'u' | 'c', id: string) {
  const key = `${kind}:${id}`;
  if (asked.has(key) || !UUID.test(id) || typeof window === 'undefined') return;
  asked.add(key);
  (kind === 'u' ? pendingUsers : pendingCharacters).add(id);
  timer ??= setTimeout(() => void flush(), 0);
}

/** Enlace al perfil de una cuenta: /u23 si ya se sabe su número; si no, /users/<id> (y lo pide). */
export function userHref(id: string): string {
  const n = users.get(id);
  if (n !== undefined) return `/u${n}`;
  request('u', id);
  return `/users/${id}`;
}

/** Enlace a un personaje: /pj12 si ya se sabe su número; si no, /personajes/<id> (y lo pide). */
export function characterHref(id: string): string {
  const n = characters.get(id);
  if (n !== undefined) return `/pj${n}`;
  request('c', id);
  return `/personajes/${id}`;
}

/** Guarda un número que ya se conoce (p. ej., al cargar un perfil o un personaje). */
export function rememberShortId(kind: 'user' | 'character', id: string, n: number) {
  const map = kind === 'user' ? users : characters;
  if (map.get(id) === n) return;
  map.set(id, n);
  asked.add(`${kind === 'user' ? 'u' : 'c'}:${id}`);
  notify();
}

/**
 * Suscribe el componente a los números que vayan llegando. Devuelve una versión que cambia cada
 * vez: úsala en las dependencias de los useMemo que construyen enlaces.
 */
export function useShortLinks(): number {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const listener = () => setVersion((value) => value + 1);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);
  return version;
}
