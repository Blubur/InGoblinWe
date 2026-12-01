import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';
import type { NextConfig } from 'next';

// En local la web comparte el .env de la raíz del repositorio, pero solo toma
// las variables que necesita: no hace falta que vea DATABASE_URL ni REDIS_URL.
// Las variables ya definidas (por ejemplo, las de Vercel) tienen prioridad.
const WEB_VARIABLES = ['API_URL', 'PROXY_SHARED_SECRET'];
const rootEnv = resolve(process.cwd(), '../../.env');
if (existsSync(rootEnv)) {
  const values = parseEnv(readFileSync(rootEnv, 'utf8'));
  for (const name of WEB_VARIABLES) {
    const value = values[name];
    if (process.env[name] === undefined && value) process.env[name] = value;
  }
}

/**
 * Política de seguridad del contenido (CSP). Solo lo que no rompe lo que ya funciona:
 * - object-src 'none': nada de <object>/<embed> (Flash y similares).
 * - base-uri 'self': nadie puede cambiar la base de los enlaces relativos.
 * - form-action 'self': los formularios solo envían a esta web (un login falso no puede mandar
 *   contraseñas fuera).
 * - frame-ancestors 'self': otras webs no pueden meter el foro en un iframe (clickjacking).
 * script-src y connect-src se dejan abiertos: los mensajes y las páginas de cada comunidad
 * enlazan scripts y estilos externos por https dentro de sus iframes aislados.
 */
const CONTENT_SECURITY_POLICY = ["object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'self'"].join('; ');

const config: NextConfig = {
  reactStrictMode: true,
  /**
   * Direcciones cortas: /u23 es el miembro número 23 de la comunidad y /pj12 el personaje 12 (la
   * API acepta el número en lugar del id). La barra de direcciones sigue mostrando la corta.
   */
  async rewrites() {
    return [
      { source: '/u:number(\\d+)', destination: '/users/:number' },
      { source: '/u:number(\\d+)/temas', destination: '/users/:number/topics' },
      { source: '/u:number(\\d+)/mensajes', destination: '/users/:number/posts' },
      // Personajes: /pj12 es el personaje número 12 de la comunidad.
      { source: '/pj:number(\\d+)', destination: '/personajes/:number' },
    ];
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: CONTENT_SECURITY_POLICY },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        ],
      },
    ];
  },
};

export default config;
