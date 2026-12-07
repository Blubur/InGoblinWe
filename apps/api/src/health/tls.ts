import { classifyHost, normalizeHost } from '@goblins/core';

/**
 * ¿Se puede pedir un certificado HTTPS para este dominio? Lo pregunta el proxy de la instalación
 * independiente (Caddy, con «on_demand_tls») antes de pedir uno a Let's Encrypt, para que nadie
 * pueda hacerle pedir certificados de dominios ajenos apuntándolos al servidor. Sí al dominio de
 * la plataforma (y a www.) y a los dominios de las comunidades que existen.
 */
export async function tlsAllowed(
  domain: string | undefined,
  options: { baseDomain: string; lookup: (host: string) => Promise<unknown> },
): Promise<boolean> {
  const host = normalizeHost(domain);
  if (!host) return false;
  const base = options.baseDomain.toLowerCase();
  if (host === `www.${base}`) return true;
  if (classifyHost(host, { baseDomain: base, allowLoopback: false }) === 'platform') return true;
  return (await options.lookup(host)) !== null;
}
