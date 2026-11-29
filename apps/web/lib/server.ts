import { headers } from 'next/headers';
import type { TenantInfo } from './api';

// Consulta hecha desde el servidor de la web (no desde el navegador): pregunta a la API a qué
// parte de Goblins va dirigido el host de la petición. Usa las mismas cabeceras que el proxy de
// /api/v1/*: el host original y el secreto compartido, para que la API resuelva la comunidad.
const API_URL = process.env.API_URL ?? 'http://127.0.0.1:4000';

/** null si la API no responde o el host no es de la plataforma ni de una comunidad. */
export async function fetchTenant(): Promise<TenantInfo | null> {
  try {
    const host = (await headers()).get('host');
    const secret = process.env.PROXY_SHARED_SECRET;
    const forwarded: Record<string, string> = { accept: 'application/json' };
    if (host) forwarded['x-goblins-host'] = host;
    if (secret && /^[\x21-\x7e]+$/.test(secret)) forwarded['x-goblins-proxy-secret'] = secret;
    const response = await fetch(new URL('/api/v1/tenant', API_URL), {
      headers: forwarded,
      cache: 'no-store',
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) return null;
    const body = (await response.json()) as Partial<TenantInfo>;
    if (body.kind === 'platform') return { kind: 'platform' };
    if (body.kind === 'community' && body.community) return { kind: 'community', community: body.community };
    return null;
  } catch {
    return null;
  }
}
