import { BadRequestException, ConflictException, ForbiddenException, Logger, UnauthorizedException } from '@nestjs/common';
import {
  activeSanction,
  consumeEmailVerification,
  consumePasswordReset,
  createEmailVerification,
  createPasswordReset,
  addMembership,
  claimLoginAlert,
  countRecentAccountFailures,
  createSession,
  createUser,
  deleteSession,
  findActiveSession,
  findActiveUserById,
  findMembershipRole,
  findUserByEmail,
  pruneLoginFailures,
  recordLoginFailure,
  withTransaction,
  type LoginFailureReason,
  type Pool,
  type User,
} from '@goblins/database';
import type { Tenant } from '../tenant/tenant';
import type { AuthContext, AuthRole } from './auth';
import type { PasswordHasher } from './password';
import type { LoginInput, RegisterInput } from './schemas';
import { deriveCsrfToken, generateSessionToken, hashToken } from './tokens';
import type { BlocklistChecker } from './blocklist';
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
  /** Lista negra de IPs y correos (panel central). Sin ella no se bloquea a nadie. */
  blocklist?: BlocklistChecker;
}

/** Quien hace la petición: su IP, para la lista negra y el registro de intentos fallidos. */
export interface ClientInfo {
  ip?: string;
}

/** Intentos fallidos contra una cuenta, en LOGIN_ALERT_WINDOW_MINUTES, que hacen que se le avise por correo. */
export const LOGIN_ALERT_THRESHOLD = 5;
export const LOGIN_ALERT_WINDOW_MINUTES = 60;
/** Como mucho un aviso de intentos fallidos cada tantas horas por cuenta. */
export const LOGIN_ALERT_COOLDOWN_HOURS = 6;

/** Una de cada tantas anotaciones de intentos fallidos aprovecha para borrar los antiguos. */
const PRUNE_EVERY = 100;

export const BLOCKED_LOGIN = 'No se puede iniciar sesión desde esta conexión o con ese correo';
export const BLOCKED_REGISTER_IP = 'No se admiten registros desde esta conexión';
export const BLOCKED_REGISTER_EMAIL = 'No se admiten registros con ese correo';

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
  private readonly pendingAlerts = new Set<Promise<void>>();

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
  async register(
    tenant: Tenant,
    input: RegisterInput,
    origin: LinkOrigin = { host: undefined },
    client: ClientInfo = {},
  ): Promise<SessionResult> {
    const communityId = tenant.kind === 'community' ? tenant.community.id : null;
    const unavailable = new ConflictException(
      'No se pudo completar el registro: el email ya está en uso o la contraseña no coincide con esa cuenta',
    );
    const blocked = await this.blockedBy(client.ip, input.email);

    const existing = await findUserByEmail(this.pool, input.email);
    let user: User;
    if (existing) {
      const matches =
        existing.status === 'active' && (await this.hasher.verify(existing.passwordHash, input.password));
      // Las cuentas propietarias nunca se quedan fuera por la lista negra.
      if (blocked && !(matches && existing.isPlatformOwner)) throw this.blockedRegistration(blocked);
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
      if (blocked) throw this.blockedRegistration(blocked);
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

  async login(tenant: Tenant, input: LoginInput, client: ClientInfo = {}): Promise<SessionResult> {
    const communityId = tenant.kind === 'community' ? tenant.community.id : null;
    const failed = (userId: string | null, reason: LoginFailureReason) =>
      this.recordFailure({ userId, email: input.email, ip: client.ip ?? '', communityId, reason });
    const blocked = await this.blockedBy(client.ip, input.email);

    const user = await findUserByEmail(this.pool, input.email);
    if (!user) {
      await this.hasher.verifyDummy(input.password);
      await failed(null, blocked ? 'blocked' : 'unknown');
      throw blocked ? new ForbiddenException(BLOCKED_LOGIN) : new UnauthorizedException(INVALID_CREDENTIALS);
    }
    const passwordOk = await this.hasher.verify(user.passwordHash, input.password);
    // Las cuentas propietarias entran aunque su IP o su correo estén en la lista negra.
    if (blocked && !(passwordOk && user.isPlatformOwner && user.status === 'active')) {
      await failed(user.id, 'blocked');
      throw new ForbiddenException(BLOCKED_LOGIN);
    }
    if (!passwordOk) {
      await failed(user.id, 'password');
      this.alertIfRepeated(user, tenant);
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }
    if (user.status !== 'active') {
      await failed(user.id, 'disabled');
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }
    const secondFactor = await checkSecondFactor(this.pool, user.id, input.code);
    if (secondFactor === 'invalid') {
      await failed(user.id, 'two_factor');
      this.alertIfRepeated(user, tenant);
    }
    requireSecondFactor(secondFactor);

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
  async requestPasswordReset(email: string, origin: LinkOrigin, client: ClientInfo = {}): Promise<'sent' | 'unavailable'> {
    if (!this.options.mailer?.enabled || !origin.host) return 'unavailable';
    // Desde una IP o a un correo de la lista negra no se envía nada, pero la respuesta es la misma.
    if (await this.blockedBy(client.ip, email)) return 'sent';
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

  /**
   * Avisa por correo al propietario del panel central de que otro le ha cambiado el correo de la
   * cuenta: el aviso va a la dirección antigua, por si no lo ha pedido. false si no se pudo enviar.
   */
  async sendEmailChangedNotice(input: { oldEmail: string; displayName: string; newEmail: string }): Promise<boolean> {
    const mailer = this.options.mailer;
    if (!mailer?.enabled) return false;
    const masked = maskEmail(input.newEmail);
    return mailer.send({
      to: input.oldEmail,
      subject: 'Han cambiado el correo de tu cuenta en Goblins',
      text: `Hola, ${input.displayName}:\n\nEl equipo de Goblins ha cambiado el correo de tu cuenta a ${masked}. A partir de ahora, para entrar tendrás que usar el correo nuevo.\n\nSi no lo has pedido tú, responde a este mensaje o ponte en contacto con el equipo cuanto antes.`,
      html:
        `<p>Hola, ${escapeMailHtml(input.displayName)}:</p>` +
        `<p>El equipo de Goblins ha cambiado el correo de tu cuenta a <strong>${escapeMailHtml(masked)}</strong>. A partir de ahora, para entrar tendrás que usar el correo nuevo.</p>` +
        `<p style="color:#666">Si no lo has pedido tú, responde a este mensaje o ponte en contacto con el equipo cuanto antes.</p>`,
    });
  }

  /** Si la IP o el correo están en la lista negra (y cuál de los dos). */
  private async blockedBy(ip: string | undefined, email: string): Promise<'ip' | 'email' | null> {
    const blocklist = this.options.blocklist;
    if (!blocklist) return null;
    if (await blocklist.ipBlocked(ip)) return 'ip';
    if (await blocklist.emailBlocked(email)) return 'email';
    return null;
  }

  private blockedRegistration(by: 'ip' | 'email'): ForbiddenException {
    return new ForbiddenException(by === 'ip' ? BLOCKED_REGISTER_IP : BLOCKED_REGISTER_EMAIL);
  }

  /** Apunta un intento de entrar fallido. Si falla la anotación, el inicio de sesión sigue su curso. */
  private async recordFailure(input: Parameters<typeof recordLoginFailure>[1]): Promise<void> {
    try {
      await recordLoginFailure(this.pool, input);
      if (Math.random() < 1 / PRUNE_EVERY) await pruneLoginFailures(this.pool);
    } catch (error) {
      this.logger.error(`No se pudo anotar un inicio de sesión fallido: ${String(error)}`);
    }
  }

  /**
   * Tras un intento fallido contra una cuenta: si ya van LOGIN_ALERT_THRESHOLD en la última hora, le
   * avisa por correo (como mucho uno cada LOGIN_ALERT_COOLDOWN_HOURS). Va aparte, sin hacer esperar
   * la respuesta del intento.
   */
  private alertIfRepeated(user: User, tenant: Tenant): void {
    const mailer = this.options.mailer;
    if (!mailer?.enabled) return;
    const pending = (async () => {
      const attempts = await countRecentAccountFailures(this.pool, user.id, LOGIN_ALERT_WINDOW_MINUTES);
      if (attempts < LOGIN_ALERT_THRESHOLD) return;
      if (!(await claimLoginAlert(this.pool, user.id, LOGIN_ALERT_COOLDOWN_HOURS))) return;
      const site = tenant.kind === 'community' ? tenant.community.name : 'Goblins';
      await mailer.send({
        to: user.email,
        subject: `Intentos fallidos de entrar en tu cuenta de ${site}`,
        text: `Hola, ${user.displayName}:\n\nEn la última hora ha habido ${attempts} intentos fallidos de entrar en tu cuenta de ${site} (contraseña o código de verificación incorrectos).\n\nSi has sido tú, no tienes que hacer nada. Si no, te recomendamos cambiar la contraseña desde Mi cuenta y activar la verificación en dos pasos.`,
        html:
          `<p>Hola, ${escapeMailHtml(user.displayName)}:</p>` +
          `<p>En la última hora ha habido <strong>${attempts}</strong> intentos fallidos de entrar en tu cuenta de <strong>${escapeMailHtml(site)}</strong> (contraseña o código de verificación incorrectos).</p>` +
          `<p>Si has sido tú, no tienes que hacer nada. Si no, te recomendamos cambiar la contraseña desde Mi cuenta y activar la verificación en dos pasos.</p>`,
      });
    })();
    this.pendingAlerts.add(pending);
    pending
      .catch((error: unknown) => this.logger.error(`No se pudo avisar de los intentos fallidos: ${String(error)}`))
      .finally(() => this.pendingAlerts.delete(pending));
  }

  /** Para las pruebas: espera a que terminen los avisos que van aparte. */
  async settleAlerts(): Promise<void> {
    await Promise.allSettled([...this.pendingAlerts]);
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

/** «nombre@dominio.com» → «n•••@dominio.com», para no mostrar el correo entero en un aviso. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at <= 0) return email;
  return `${email[0]}•••${email.slice(at)}`;
}
