import type { IncomingHttpHeaders } from 'node:http';
import { CLIENT_IP_HEADER, PROXY_SECRET_HEADER } from '../tenant/forwarded-host';
import { safeEqual } from './tokens';

/**
 * Dirección IP de quien hace la petición, para los límites de intentos. Detrás del proxy de la web,
 * la que este reenvía (solo si presenta el secreto compartido); si no, la de la conexión.
 */
export function clientIp(headers: IncomingHttpHeaders, remoteAddress: string | undefined, secret: string | undefined): string {
  const forwarded = headers[CLIENT_IP_HEADER];
  const value = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  const proof = headers[PROXY_SECRET_HEADER];
  if (secret && value && safeEqual(Array.isArray(proof) ? proof[0] : proof, secret)) return value.trim().slice(0, 64);
  return remoteAddress ?? 'desconocida';
}
