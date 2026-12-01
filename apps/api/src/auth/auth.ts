import type { TenantRequest } from '../tenant/tenant';

/**
 * owner: propietario de la plataforma. user: cuenta en el panel central.
 * admin y member: rol dentro de una comunidad.
 */
export type AuthRole = 'owner' | 'user' | 'admin' | 'member';

/** Quién es la persona que hace la petición, ya verificado contra la comunidad actual. */
export interface AuthContext {
  userId: string;
  email: string;
  displayName: string;
  /** Enlace https al avatar, o '' si no tiene. */
  avatarUrl: string;
  role: AuthRole;
  /**
   * Puede crear comunidades: el propietario siempre; el resto, si el propietario
   * se lo ha activado. Solo tiene sentido en el panel central.
   */
  canCreateCommunities: boolean;
  /** Token que el cliente debe devolver en X-CSRF-Token al modificar datos. */
  csrfToken: string;
  /** Si confirmó su correo. */
  emailVerified?: boolean;
  /**
   * Debe confirmar su correo antes de participar (publicar, escribir mensajes, comprar…): la
   * plataforma pide verificación y aún no lo ha hecho.
   */
  mustVerifyEmail?: boolean;
  /** Sanción vigente en la comunidad: silencio (lee, no participa) o expulsión (no entra). */
  sanction?: { kind: 'silencio' | 'expulsion'; reason: string; expiresAt: string | null };
}

export type AuthRequest = TenantRequest & { auth?: AuthContext };
