import { createHash } from 'node:crypto';
import type { NextRequest } from 'next/server';

// Proxy hacia la API. El navegador solo habla con la web (mismo origen), así que
// no hace falta CORS y las cookies de sesión quedan atadas al host de la web.
//
// La API decide a qué comunidad va cada petición por el host, y desde aquí ella
// solo ve el host de la web. Por eso se reenvía el host original en una cabecera
// junto con el secreto compartido: la API solo hace caso a esa cabecera si el
// secreto coincide (ver apps/api/src/tenant/forwarded-host.ts).
export const dynamic = 'force-dynamic';

const FORWARDED_HOST_HEADER = 'x-goblins-host';
const PROXY_SECRET_HEADER = 'x-goblins-proxy-secret';
// IP del navegador (para los límites de intentos de la API): la primera de x-forwarded-for, que
// pone la plataforma de alojamiento (Vercel). La API solo la cree si llega con el secreto.
const CLIENT_IP_HEADER = 'x-goblins-client-ip';
const PASS_THROUGH = ['cookie', 'content-type', 'accept', 'origin', 'x-csrf-token'];
const TIMEOUT_MS = 10_000;
// Descargas de archivos (la copia de seguridad del panel central): pasan tal cual, sin leerlas
// enteras en memoria, y con más tiempo.
const DOWNLOAD_PATHS = ['/api/v1/platform/backup'];
const DOWNLOAD_TIMEOUT_MS = 280_000;

// Huella del secreto (8 primeros caracteres de su SHA-256), registrada una vez por instancia:
// se compara con la que escribe la API al arrancar, sin revelar el secreto.
let fingerprintLogged = false;
function logSecretFingerprint(secret: string | undefined): void {
  if (fingerprintLogged) return;
  fingerprintLogged = true;
  console.log(
    secret
      ? `[proxy] PROXY_SHARED_SECRET huella=${createHash('sha256').update(secret).digest('hex').slice(0, 8)} longitud=${secret.length}`
      : '[proxy] PROXY_SHARED_SECRET sin definir (vacío o ausente en este despliegue)',
  );
}

/** Respuesta de error siempre en JSON, con el formato que espera el cliente. */
function failure(status: number, message: string): Response {
  return Response.json({ statusCode: status, message }, { status, headers: { 'cache-control': 'no-store' } });
}

async function forward(req: NextRequest): Promise<Response> {
  try {
    return await forwardToApi(req);
  } catch (error) {
    // Cualquier fallo inesperado del proxy: se registra (sin cabeceras ni secretos) y se responde en JSON.
    // Solo el tipo de error: el mensaje de una excepción puede contener el valor de una cabecera (el secreto).
    console.error('[proxy] error inesperado:', error instanceof Error ? error.name : 'desconocido');
    return failure(500, 'Error interno del proxy');
  }
}

async function forwardToApi(req: NextRequest): Promise<Response> {
  const apiUrl = process.env.API_URL ?? 'http://127.0.0.1:4000';
  const secret = process.env.PROXY_SHARED_SECRET;
  logSecretFingerprint(secret);

  // Una cabecera HTTP no admite saltos de línea ni caracteres fuera del ASCII imprimible
  // (típico error al pegar el secreto varias veces o con comillas). Se avisa sin escribir el valor.
  if (secret !== undefined && secret !== '' && !/^[\x21-\x7e]+$/.test(secret)) {
    console.error(
      '[proxy] PROXY_SHARED_SECRET tiene caracteres no válidos (espacios, saltos de línea o símbolos raros): pégalo una sola vez, sin espacios, comillas ni saltos de línea',
    );
    return failure(500, 'Configuración del servidor incorrecta');
  }

  let target: URL;
  try {
    target = new URL(`${req.nextUrl.pathname}${req.nextUrl.search}`, apiUrl);
  } catch {
    console.error('[proxy] API_URL no es una URL válida: debe empezar por https:// (o http://)');
    return failure(500, 'Configuración del servidor incorrecta');
  }

  const headers = new Headers();
  for (const name of PASS_THROUGH) {
    const value = req.headers.get(name);
    if (value) headers.set(name, value);
  }
  const host = req.headers.get('host');
  if (host) headers.set(FORWARDED_HOST_HEADER, host);
  if (secret) headers.set(PROXY_SECRET_HEADER, secret);
  const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || req.headers.get('x-real-ip')?.trim();
  if (clientIp && /^[0-9a-fA-F:.]{2,64}$/.test(clientIp)) headers.set(CLIENT_IP_HEADER, clientIp);

  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method: req.method,
      headers,
      body: hasBody ? await req.text() : undefined,
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(DOWNLOAD_PATHS.includes(req.nextUrl.pathname) ? DOWNLOAD_TIMEOUT_MS : TIMEOUT_MS),
    });
  } catch (error) {
    console.error('[proxy] no se pudo contactar con la API:', error instanceof Error ? error.name : String(error));
    return failure(502, 'No se pudo contactar con la API');
  }

  const contentType = upstream.headers.get('content-type');
  if (upstream.status >= 500) {
    console.error(`[proxy] la API respondió ${upstream.status} a ${req.method} ${req.nextUrl.pathname}`);
    // Un fallo de la API que no viene en JSON (por ejemplo, la página de error de Railway) se traduce a JSON.
    if (!contentType?.includes('application/json')) {
      return failure(upstream.status, 'La API no respondió correctamente');
    }
  }

  const responseHeaders = new Headers();
  if (contentType) responseHeaders.set('content-type', contentType);
  for (const cookie of upstream.headers.getSetCookie()) responseHeaders.append('set-cookie', cookie);
  responseHeaders.set('cache-control', 'no-store');

  const disposition = upstream.headers.get('content-disposition');
  if (disposition?.startsWith('attachment') && upstream.ok && upstream.body) {
    responseHeaders.set('content-disposition', disposition);
    return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
  }

  const body = upstream.status === 204 || upstream.status === 304 ? null : await upstream.text();
  return new Response(body, { status: upstream.status, headers: responseHeaders });
}

export const GET = forward;
export const POST = forward;
export const PATCH = forward;
export const PUT = forward;
export const DELETE = forward;
