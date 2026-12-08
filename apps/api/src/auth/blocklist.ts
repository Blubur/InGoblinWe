import { BlockList, isIP } from 'node:net';
import { listBlocks, type BlockEntry, type BlockKind, type Pool } from '@goblins/database';

/**
 * Lista negra de la plataforma: IPs (o rangos CIDR) y correos (o dominios enteros) que no pueden
 * registrarse ni iniciar sesión. Las comprobaciones se hacen en cada intento de entrar, así que la
 * lista se guarda en memoria unos segundos en vez de consultarla cada vez.
 */

/** «::ffff:1.2.3.4» (IPv4 dentro de IPv6, como la entregan algunos sockets) → «1.2.3.4». */
export function normalizeIp(ip: string): string {
  const trimmed = ip.trim().toLowerCase();
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(trimmed);
  return mapped ? mapped[1]! : trimmed;
}

/**
 * Normaliza lo que escribe el propietario. IP: una dirección («203.0.113.7», «2001:db8::1») o un
 * rango CIDR («203.0.113.0/24»); el rango tiene que ser de al menos /8 en IPv4 y /16 en IPv6, para
 * no bloquear medio Internet por un error. Correo: una dirección completa o un dominio entero,
 * escrito «@dominio.com» o «dominio.com» (incluye sus subdominios). Devuelve null si no vale.
 */
export function normalizeBlockValue(kind: BlockKind, raw: string): string | null {
  const value = raw.trim().toLowerCase();
  if (!value) return null;
  if (kind === 'ip') {
    const [address, prefixText, ...rest] = value.split('/');
    if (rest.length > 0 || !address) return null;
    const ip = normalizeIp(address);
    const family = isIP(ip);
    if (family === 0) return null;
    if (prefixText === undefined) return ip;
    if (!/^\d{1,3}$/.test(prefixText)) return null;
    const prefix = Number(prefixText);
    const [min, max] = family === 4 ? [8, 32] : [16, 128];
    if (prefix < min || prefix > max) return null;
    if (prefix === max) return ip;
    return `${networkAddress(ip, family === 4 ? 4 : 6, prefix)}/${prefix}`;
  }
  const domain = value.startsWith('@') ? value.slice(1) : value.includes('@') ? null : value;
  if (domain !== null) return isDomain(domain) ? `@${domain}` : null;
  const at = value.lastIndexOf('@');
  const local = value.slice(0, at);
  const host = value.slice(at + 1);
  if (!local || local.length > 64 || /[\s@]/.test(local) || !isDomain(host) || value.length > 254) return null;
  return value;
}

function isDomain(value: string): boolean {
  if (value.length > 253) return false;
  const labels = value.split('.');
  if (labels.length < 2) return false;
  return labels.every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
}

/** Dirección de red de un rango («203.0.113.77/24» → «203.0.113.0»). */
function networkAddress(ip: string, family: 4 | 6, prefix: number): string {
  if (family === 4) {
    const n = ip.split('.').reduce((acc, part) => (acc << 8n) | BigInt(Number(part)), 0n);
    const masked = n & (((1n << 32n) - 1n) ^ ((1n << BigInt(32 - prefix)) - 1n));
    return [24n, 16n, 8n, 0n].map((shift) => String((masked >> shift) & 255n)).join('.');
  }
  const groups = expandIpv6(ip);
  const n = groups.reduce((acc, group) => (acc << 16n) | BigInt(group), 0n);
  const all = (1n << 128n) - 1n;
  const masked = n & (all ^ ((1n << BigInt(128 - prefix)) - 1n));
  const out: string[] = [];
  for (let shift = 112n; shift >= 0n; shift -= 16n) out.push(((masked >> shift) & 0xffffn).toString(16));
  return compressIpv6(out);
}

function expandIpv6(ip: string): number[] {
  let text = ip;
  // IPv4 al final («::ffff:1.2.3.4» que no se haya normalizado antes, o «64:ff9b::1.2.3.4»).
  const v4 = /(\d{1,3}(?:\.\d{1,3}){3})$/.exec(text);
  if (v4) {
    const [a, b, c, d] = v4[1]!.split('.').map(Number) as [number, number, number, number];
    text = text.slice(0, -v4[1]!.length) + `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, tail] = text.split('::') as [string, string | undefined];
  const left = head ? head.split(':') : [];
  const right = tail !== undefined && tail ? tail.split(':') : [];
  const middle = tail === undefined ? [] : new Array(8 - left.length - right.length).fill('0');
  return [...left, ...middle, ...right].map((group) => parseInt(group, 16));
}

function compressIpv6(groups: string[]): string {
  // El tramo de ceros más largo (de al menos dos grupos) se escribe «::».
  let best = { start: -1, length: 0 };
  for (let i = 0; i < groups.length; ) {
    if (groups[i] !== '0') {
      i++;
      continue;
    }
    let j = i;
    while (j < groups.length && groups[j] === '0') j++;
    if (j - i > best.length) best = { start: i, length: j - i };
    i = j;
  }
  if (best.length < 2) return groups.join(':');
  const left = groups.slice(0, best.start).join(':');
  const right = groups.slice(best.start + best.length).join(':');
  return `${left}::${right}`;
}

/** Si un correo (ya en minúsculas) coincide con una entrada: la dirección exacta o su dominio (o uno superior). */
export function emailMatches(entry: string, email: string): boolean {
  const address = email.trim().toLowerCase();
  if (!entry.startsWith('@')) return entry === address;
  const host = address.slice(address.lastIndexOf('@') + 1);
  const domain = entry.slice(1);
  return host === domain || host.endsWith(`.${domain}`);
}

/** Lista ya preparada para consultar. */
export class BlockMatcher {
  private readonly ips = new BlockList();
  private readonly emails: string[] = [];

  constructor(entries: Pick<BlockEntry, 'kind' | 'value'>[]) {
    for (const entry of entries) {
      if (entry.kind === 'email') {
        this.emails.push(entry.value);
        continue;
      }
      const [address, prefix] = entry.value.split('/');
      const type = isIP(address ?? '') === 6 ? 'ipv6' : 'ipv4';
      try {
        if (prefix === undefined) this.ips.addAddress(address!, type);
        else this.ips.addSubnet(address!, Number(prefix), type);
      } catch {
        // Una entrada que no se entiende (no debería haberla: se normalizan al guardarlas) no bloquea nada.
      }
    }
  }

  ipBlocked(ip: string | undefined): boolean {
    if (!ip) return false;
    const normalized = normalizeIp(ip);
    const family = isIP(normalized);
    if (family === 0) return false;
    return this.ips.check(normalized, family === 6 ? 'ipv6' : 'ipv4');
  }

  emailBlocked(email: string | undefined): boolean {
    if (!email) return false;
    return this.emails.some((entry) => emailMatches(entry, email));
  }
}

/** Lo que el resto de la API necesita de la lista negra. */
export interface BlocklistChecker {
  ipBlocked(ip: string | undefined): Promise<boolean>;
  emailBlocked(email: string | undefined): Promise<boolean>;
}

/** Cuánto se guarda la lista en memoria antes de volver a leerla. */
export const BLOCKLIST_CACHE_MS = 30_000;

/**
 * La lista negra de la base de datos, guardada en memoria `ttlMs`. Al cambiarla desde el panel se
 * llama a `invalidate()`; en otras réplicas de la API el cambio llega como mucho `ttlMs` después.
 * Si la base de datos falla, no bloquea a nadie (mejor que cerrar la puerta a todo el mundo).
 */
export class Blocklist implements BlocklistChecker {
  private cached: { matcher: BlockMatcher; at: number } | undefined;
  private loading: Promise<BlockMatcher> | undefined;

  constructor(
    private readonly pool: Pool,
    private readonly ttlMs = BLOCKLIST_CACHE_MS,
    private readonly now: () => number = Date.now,
  ) {}

  invalidate(): void {
    this.cached = undefined;
  }

  async ipBlocked(ip: string | undefined): Promise<boolean> {
    return (await this.matcher()).ipBlocked(ip);
  }

  async emailBlocked(email: string | undefined): Promise<boolean> {
    return (await this.matcher()).emailBlocked(email);
  }

  private async matcher(): Promise<BlockMatcher> {
    if (this.cached && this.now() - this.cached.at < this.ttlMs) return this.cached.matcher;
    this.loading ??= listBlocks(this.pool, { activeOnly: true })
      .then((entries) => new BlockMatcher(entries))
      .catch(() => new BlockMatcher([]))
      .then((matcher) => {
        this.cached = { matcher, at: this.now() };
        return matcher;
      })
      .finally(() => {
        this.loading = undefined;
      });
    return this.loading;
  }
}
