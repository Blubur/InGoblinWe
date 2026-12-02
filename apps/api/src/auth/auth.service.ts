import { BadRequestException, ConflictException, ForbiddenException, Logger, UnauthorizedException } from '@nestjs/common';
import {
  activeSanction,
  consumeEmailVerification,
  consumePasswordReset,
  createEmailVerification,
  createPasswordReset,
  addMembership,
  createSession,
  createUser,
  deleteSession,
  findActiveSession,
  findActiveUserById,
  findMembershipRole,
  findUserByEmail,
  withTransaction,
  type Pool,
  type User,
} from '@goblins/database';
import type { Tenant } from '../tenant/tenant';
import type { AuthContext, AuthRole } from './auth';
import type { PasswordHasher } from './password';
import type { LoginInput, RegisterInput } from './schemas';
import { deriveCsrfToken, generateSessionToken, hashToken } from './tokens';
import { checkSecondFactor, requireSecondFactor } from './two-factor';
import { escapeMailHtml, type Mailer } from '../mail/mailer';

export interface AuthServiceOptions {
  sessionTtlSeconds: number;
  /** Si las cuentas nuevas deben confirmar su correo antes de participar. */
  requireEmailVerification?: boolean;
  /** Para enviar el enlace de verificación. */
  mailer?: Mailer;
  /** Enlaces con https (producción). */
  secureLinks?: boolean;
}

/** Cuánto vale un enlace de verificación. */
export const VERIFICATION_TTL_SECONDS = 48 * 3600;

/** Cuánto vale un enlace para restablecer la contraseña. */
export const PASSWORD_RESET_TTL_SECONDS = 3600;

/** Dónde se registró o pidió el enlace: el host al que lleva. */
export interface LinkOrigin {
  host: string | undefined;
  communityName?: string;
}

export interface SessionResult {
  /** Token en claro: solo se entrega una vez, en la cookie. */
  token: string;
  auth: AuthContext;
}

const INVALID_CREDENTIALS = 'Email o contraseña incorrectos';

/** Rol de una cuenta en el panel central. */
function platformRole(user: User): AuthRole {
  return user.isPlatformOwner ? 'owner' : 'user';
}

/** El propietario siempre puede crear comunidades; el resto, solo con el permiso activado. */
function canCreate(user: User, role: AuthRole): boolean {
  if (role === 'owner') return true;
  return role === 'user' && user.canCreateCommunities;
}

export class AuthService {
  private readonly logger = new Logger('Cuentas');

  constructor(
    private readonly pool: Pool,
    private readonly hasher: PasswordHasher,
    private readonly options: AuthServiceOptions,
  ) {}

  /**
   * Alta de una cuenta. En una comunidad añade además la pertenencia a ella; en el
   * panel central crea solo la cuenta global. La cuenta es global: si el email ya
   * existe, solo se añade la pertenencia (o se inicia sesión en el panel central),
   * y únicamente si la contraseña es la de esa cuenta. Quien no la conozca no
   * averigua nada más que "no se pudo".
   */
  async register(tenant: Tenant, input: RegisterInput, origin: LinkOrigin = { host: undefined }): Promise<SessionResult> {
    const communityId = tenant.kind === 'community' ? tenant.community.id : null;
    const unavailable = new ConflictException(
      'No se pudo completar el registro: el email ya está en uso o la contraseña no coincide con esa cuenta',
    );

    const existing = await findUserByEmail(this.pool, input.email);
    let user: User;
    if (existing) {
      const matches =
        existing.status === 'active' && (await this.hasher.verify(existing.passwordHash, input.password));
      if (!matches) throw unavailable;
      // Con la verificación en dos pasos, unirse a otra comunidad también pide el código.
      requireSecondFactor(await checkSecondFactor(this.pool, existing.id, input.code));
      user = existing;
      if (communityId === null) {
        throw new ConflictException('Ya tienes una cuenta: inicia sesión');
      }
      if ((await findMembershipRole(this.pool, communityId, user.id)) !== null) {
        throw new ConflictException('Ya eres miembro de esta comunidad: inicia sesión');
      }
      await addMembership(this.pool, communityId, user.id, 'member');
    } else {
      const passwordHash = await this.hasher.hash(input.password);
      // Usuario y membresía juntos: no puede quedar una cuenta a medias.
      const created = await withTransaction(this.pool, async (client) => {
        const newUser = await createUser(client, {
          email: input.email,
          displayName: input.displayName,
          passwordHash,
        });
        if (!newUser) return null; // Otro registro con el mismo email se coló entre medias.
        if (communityId !== null) await addMembership(client, communityId, newUser.id, 'member');
        return newUser;
      });
      if (!created) throw unavailable;
      user = created;
      // Cuenta nueva: se le envía el enlace para confirmar el correo (si se pide). Si el correo
      // falla, la cuenta queda creada y puede pedir otro enlace.
      if (this.options.requireEmailVerification) await this.sendVerificationEmail(user, origin);
    }

    return this.openSession(user, communityId, communityId === null ? platformRole(user) : 'member');
  }

  async login(tenant: Tenant, input: LoginInput): Promise<SessionResult> {
    const user = await findUserByEmail(this.pool, input.email);
    if (!user) {
      await this.hasher.verifyDummy(input.password);
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }
    const passwordOk = await this.hasher.verify(user.passwordHash, input.password);
    if (!passwordOk || user.status !== 'active') throw new UnauthorizedException(INVALID_CREDENTIALS);
    requireSecondFactor(await checkSecondFactor(this.pool, user.id, input.code));

    if (tenant.kind === 'platform') {
      return this.openSession(user, null, platformRole(user));
    }

    const role = await findMembershipRole(this.pool, tenant.community.id, user.id);
    if (role === null) {
      throw new ForbiddenException('No eres miembro de esta comunidad: regístrate con esta misma cuenta');
    }
    return this.openSession(user, tenant.community.id, role);
  }

  async logout(token: string): Promise<void> {
    await deleteSession(this.pool, hashToken(token));
  }

  /**
   * Resuelve la sesión de la cookie para la comunidad actual. Una sesión solo
   * vale en el sitio donde se creó, y se vuelve a comprobar la pertenencia o el
   * rol en cada petición, así que quitar a alguien de una comunidad surte
   * efecto al instante.
   */
  async resolve(tenant: Tenant, token: string): Promise<AuthContext | null> {
    const session = await findActiveSession(this.pool, hashToken(token));
    if (!session) return null;

    const expectedCommunityId = tenant.kind === 'community' ? tenant.community.id : null;
    if (session.communityId !== expectedCommunityId) return null;

    const user = await findActiveUserById(this.pool, session.userId);
    if (!user) return null;

    let role: AuthRole;
    let sanction: AuthContext['sanction'];
    if (tenant.kind === 'platform') {
      role = platformRole(user);
    } else {
      const membership = await findMembershipRole(this.pool, tenant.community.id, user.id);
      if (membership === null) return null;
      role = membership;
      // Sanción vigente en esta comunidad (los administradores no se sancionan).
      if (role === 'member') {
        const active = await activeSanction(this.pool, tenant.community.id, user.id);
        if (active) sanction = { kind: active.kind, reason: active.reason, expiresAt: active.expiresAt?.toISOString() ?? null };
      }
    }

    return {
      ...(sanction ? { sanction } : {}),
      userId: user.id,
      email: user.email,
      displayName: user.displayName,
      avatarUrl: user.avatarUrl,
      role,
      canCreateCommunities: canCreate(user, role),
      csrfToken: deriveCsrfToken(token),
      ...this.verificationState(user, role),
    };
  }

  /** Si confirmó su correo y si debe hacerlo antes de participar (el propietario nunca lo necesita). */
  private verificationState(user: User, role: AuthRole): { emailVerified: boolean; mustVerifyEmail: boolean } {
    const emailVerified = user.emailVerifiedAt !== null;
    return { emailVerified, mustVerifyEmail: Boolean(this.options.requireEmailVerification) && !emailVerified && role !== 'owner' };
  }

  /** Si la plataforma pide verificar el correo. */
  get verificationRequired(): boolean {
    return Boolean(this.options.requireEmailVerification);
  }

  /**
   * Envía (otra vez) el enlace para confirmar el correo actual de la cuenta. 'already' si ya está
   * confirmado; 'unavailable' si no se pueden enviar correos o el envío falló.
   */
  async sendVerification(userId: string, origin: LinkOrigin): Promise<'sent' | 'already' | 'unavailable'> {
    const user = await findActiveUserById(this.pool, userId);
    if (!user) throw new UnauthorizedException('No has iniciado sesión');
    if (user.emailVerifiedAt !== null) return 'already';
    return (await this.sendVerificationEmail(user, origin)) ? 'sent' : 'unavailable';
  }

  private async sendVerificationEmail(user: User, origin: LinkOrigin): Promise<boolean> {
    const mailer = this.options.mailer;
    if (!mailer?.enabled || !origin.host) return false;
    const token = generateSessionToken();
    await createEmailVerification(this.pool, {
      userId: user.id,
      email: user.email,
      tokenHash: hashToken(token),
      ttlSeconds: VERIFICATION_TTL_SECONDS,
    });
    const link = `${this.options.secureLinks ? 'https' : 'http'}://${origin.host}/verificar?token=${encodeURIComponent(token)}`;
    const site = origin.communityName ?? 'Goblins';
    return mailer.send({
      to: user.email,
      subject: `Confirma tu correo en ${site}`,
      text: `Hola, ${user.displayName}:\n\nPara confirmar tu correo y empezar a participar en ${site}, abre este enlace (vale 48 horas):\n\n${link}\n\nSi no te has registrado tú, ignora este mensaje.`,
      html:
        `<p>Hola, ${escapeMailHtml(user.displayName)}:</p>` +
        `<p>Para confirmar tu correo y empezar a participar en <strong>${escapeMailHtml(site)}</strong>, pulsa el enlace (vale 48 horas):</p>` +
        `<p><a href="${escapeMailHtml(link)}">Confirmar mi correo</a></p>` +
        `<p style="color:#666">Si no te has registrado tú, ignora este mensaje.</p>`,
    });
  }

  /**
   * «He olvidado mi contraseña»: si hay una cuenta activa con ese correo, le envía un enlace para
   * poner otra. La respuesta es la misma exista o no (y el envío va aparte, sin esperarlo), para que
   * no sirva para averiguar qué correos tienen cuenta. 'unavailable' solo si este sitio no puede
   * enviar correos, que no depende de la cuenta.
   */
  async requestPasswordReset(email: string, origin: LinkOrigin): Promise<'sent' | 'unavailable'> {
    if (!this.options.mailer?.enabled || !origin.host) return 'unavailable';
    void (async () => {
      const user = await findUserByEmail(this.pool, email);
      if (user && user.status === 'active') await this.sendPasswordResetEmail(user, origin, null);
    })().catch((error: unknown) => this.logger.error(`No se pudo preparar el enlace para restablecer la contraseña: ${String(error)}`));
    return 'sent';
  }

  /**
   * El propietario envía desde el panel central un enlace para restablecer la contraseña de una
   * cuenta. 'not_found' si no existe o está suspendida; 'unavailable' si no se pueden enviar correos
   * o el envío falló.
   */
  async sendPasswordResetFor(userId: string, origin: LinkOrigin, requestedBy: string): Promise<'sent' | 'unavailable' | 'not_found'> {
    const user = await findActiveUserById(this.pool, userId);
    if (!user) return 'not_found';
    return (await this.sendPasswordResetEmail(user, origin, requestedBy)) ? 'sent' : 'unavailable';
  }

  private async sendPasswordResetEmail(user: User, origin: LinkOrigin, requestedBy: string | null): Promise<boolean> {
    const mailer = this.options.mailer;
    if (!mailer?.enabled || !origin.host) return false;
    const token = generateSessionToken();
    await createPasswordReset(this.pool, {
      userId: user.id,
      email: user.email,
      tokenHash: hashToken(token),
      ttlSeconds: PASSWORD_RESET_TTL_SECONDS,
      requestedBy,
    });
    const link = `${this.options.secureLinks ? 'https' : 'http'}://${origin.host}/restablecer?token=${encodeURIComponent(token)}`;
    const site = origin.communityName ?? 'Goblins';
    const why = requestedBy
      ? `El equipo de ${site} te envía este enlace para que pongas una contraseña nueva.`
      : `Alguien (seguramente tú) ha pedido restablecer la contraseña de tu cuenta en ${site}.`;
    return mailer.send({
      to: user.email,
      subject: `Restablece tu contraseña en ${site}`,
      text: `Hola, ${user.displayName}:\n\n${why} Para elegir una contraseña nueva, abre este enlace (vale 1 hora y solo una vez):\n\n${link}\n\nAl cambiarla se cerrarán todas tus sesiones abiertas. Si no lo has pedido tú, ignora este mensaje: tu contraseña sigue igual.`,
      html:
        `<p>Hola, ${escapeMailHtml(user.displayName)}:</p>` +
        `<p>${escapeMailHtml(why)} Para elegir una contraseña nueva, pulsa el enlace (vale 1 hora y solo una vez):</p>` +
        `<p><a href="${escapeMailHtml(link)}">Poner una contraseña nueva</a></p>` +
        `<p style="color:#666">Al cambiarla se cerrarán todas tus sesiones abiertas. Si no lo has pedido tú, ignora este mensaje: tu contraseña sigue igual.</p>`,
    });
  }

  /** Usa un enlace para restablecer la contraseña: pone la nueva y cierra todas las sesiones. */
  async resetPassword(token: string, password: string): Promise<void> {
    const result = await consumePasswordReset(this.pool, hashToken(token), await this.hasher.hash(password));
    if (result.ok) return;
    switch (result.reason) {
      case 'expired':
        throw new BadRequestException('El enlace ha caducado (vale 1 hora): pide otro desde «¿Has olvidado tu contraseña?»');
      case 'changed':
        throw new BadRequestException('Ese enlace era para otro correo: la cuenta lo ha cambiado. Pide otro enlace');
      default:
        throw new BadRequestException('El enlace no es válido o ya se usó');
    }
  }

  /** Usa un enlace de verificación. */
  async verifyEmail(token: string): Promise<{ userId: string }> {
    const result = await consumeEmailVerification(this.pool, hashToken(token));
    if (result.ok) return { userId: result.userId };
    switch (result.reason) {
      case 'expired':
        throw new BadRequestException('El enlace ha caducado: pide otro desde el aviso del foro');
      case 'changed':
        throw new BadRequestException('Ese enlace era para otro correo: la cuenta lo ha cambiado. Pide otro enlace');
      default:
        throw new BadRequestException('El enlace no es válido o ya se usó');
    }
  }

  private async openSession(user: User, communityId: string | null, role: AuthRole): Promise<SessionResult> {
    const token = generateSessionToken();
    await createSession(this.pool, {
      tokenHash: hashToken(token),
      userId: user.id,
      communityId,
      ttlSeconds: this.options.sessionTtlSeconds,
    });
    return {
      token,
      auth: {
        userId: user.id,
        email: user.email,
        displayName: user.displayName,
        avatarUrl: user.avatarUrl,
        role,
        canCreateCommunities: canCreate(user, role),
        csrfToken: deriveCsrfToken(token),
        ...this.verificationState(user, role),
      },
    };
  }
}
