import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  changeEmail,
  changePasswordHash,
  countContentByAuthor,
  deleteOtherSessions,
  disableTwoFactor,
  enableTwoFactor,
  findAccount,
  findActiveUserById,
  findMemberProfile,
  findUserIdByMemberNumber,
  listBlockedTopicIds,
  listPostsByAuthor,
  listProfileCommunities,
  listTopicsByAuthor,
  listCharactersOf,
  listProfileFieldValues,
  listProfileSectionTexts,
  type ProfileFieldValue,
  type ProfileSection,
  listMemberDirectory,
  listDirectoryFieldValues,
  listDirectoryGroups,
  getTwoFactor,
  loadResolver,
  startTwoFactorSetup,
  updateProfile,
  createSnippet,
  deleteSnippet,
  listSnippets,
  updateSnippet,
  MAX_SNIPPETS,
  type Snippet,
  type Account,
  type MemberProfile,
  type PageOptions,
  type Pool,
  type ProfileCommunities,
  type UserPost,
  type UserTopic,
} from '@goblins/database';
import type { BlocklistChecker } from '../auth/blocklist';
import { canSeeField, canSeeSection, loadAudience, loadProfileLayout, type ProfileLayout } from '../forum/profile-visibility';
import type { PasswordHasher } from '../auth/password';
import { generateRecoveryCodes, generateTotpSecret, hashRecoveryCode, matchTotp, otpauthUri } from '../auth/totp';
import { checkSecondFactor } from '../auth/two-factor';
import { ranksFor } from '../economy/ranks';
import type { Viewer } from '../forum/viewer';
import type { ChangeEmailInput, ChangePasswordInput, DirectoryQuery, UpdateProfileInput } from './schemas';

/** Una persona del directorio de miembros. groups: solo para quien gestiona los grupos (null para el resto). */
export interface DirectoryEntry {
  id: string;
  displayName: string;
  avatarUrl: string;
  role: 'admin' | 'member';
  joinedAt: Date;
  topics: number;
  posts: number;
  lastPostAt: Date | null;
  /** Campos de perfil que ya se ven en el miniperfil: id del campo → valor. */
  fields: Record<string, string>;
  groups: { id: string; name: string }[] | null;
}

export interface PublicProfile {
  id: string;
  displayName: string;
  avatarUrl: string;
  bio: string;
  signature: string;
  /** Rol en la comunidad actual. */
  role: MemberProfile['role'];
  joinedAt: Date;
  /** Número de miembro en la comunidad: la dirección corta del perfil es /u<número>. */
  memberNumber: number;
  isSelf: boolean;
  /** Solo cuenta lo que quien mira puede abrir: los secretos no engordan el número. */
  stats: { topics: number; posts: number };
  communities: ProfileCommunities;
  /** Rango en la comunidad (solo con los puntos activos, rangos definidos y alcanzando alguno). */
  rank?: string;
  /**
   * Secciones del perfil que quien mira puede ver, en el orden que decide el administrador. Lo de
   * las secciones que no ve tampoco llega (bio, signature y communities quedan vacíos).
   */
  sections: ProfileSectionView[];
}

/** Una sección del perfil tal como la ve quien mira. */
export interface ProfileSectionView {
  id: string;
  kind: ProfileSection['kind'];
  title: string;
  visibility: ProfileSection['visibility'];
  /** No la ve cualquier miembro (para avisarlo a quien sí la ve). */
  restricted: boolean;
  /** fields: los campos que van aquí, en orden, y sus valores (solo los que tienen valor). */
  fieldIds?: string[];
  fields?: ProfileFieldValue[];
  /** recent: sus últimos temas y mensajes (según show y limit). */
  recent?: { topics: UserTopic[]; posts: UserPost[] };
  /** characters: sus personajes en esta comunidad. */
  characters?: { id: string; name: string; avatarUrl: string; characterNumber: number }[];
  /** text: lo que ha escrito (HTML limpio; vacío si nada) y el texto de ayuda para rellenarla. */
  text?: string;
  placeholder?: string;
}

/**
 * Cuenta y perfil. La cuenta es global: se edita igual desde el panel central que desde
 * cualquier comunidad. El perfil público se ve dentro de una comunidad y solo el de sus miembros;
 * el email nunca forma parte de él.
 */
export class AccountService {
  constructor(
    private readonly pool: Pool,
    private readonly hasher: PasswordHasher,
    private readonly blocklist?: BlocklistChecker,
  ) {}

  // ---------- Mi cuenta ----------

  async getAccount(userId: string): Promise<Account> {
    const account = await findAccount(this.pool, userId);
    if (!account) throw new NotFoundException('La cuenta no existe');
    return account;
  }

  async updateProfile(userId: string, changes: UpdateProfileInput): Promise<Account> {
    const account = await updateProfile(this.pool, userId, changes);
    if (!account) throw new NotFoundException('La cuenta no existe');
    return account;
  }

  /** Pide la contraseña actual (403 si falla: un 401 haría creer que la sesión ha caducado). */
  private async requirePassword(userId: string, password: string): Promise<void> {
    const user = await findActiveUserById(this.pool, userId);
    if (!user) throw new NotFoundException('La cuenta no existe');
    if (!(await this.hasher.verify(user.passwordHash, password))) {
      throw new ForbiddenException('La contraseña actual no es correcta');
    }
  }

  // ---------- Verificación en dos pasos ----------

  async twoFactorStatus(userId: string): Promise<{ enabled: boolean; recoveryCodesLeft: number }> {
    const state = await getTwoFactor(this.pool, userId);
    if (!state) throw new NotFoundException('La cuenta no existe');
    return { enabled: state.enabledAt !== null, recoveryCodesLeft: state.enabledAt ? state.recoveryCodesLeft : 0 };
  }

  /**
   * Empieza a configurarla (pide la contraseña): genera una clave nueva, aún sin activar, y devuelve
   * la clave y el enlace otpauth:// para la app. Hasta confirmar un código, nada cambia al entrar.
   */
  async startTwoFactor(userId: string, currentPassword: string): Promise<{ secret: string; uri: string }> {
    await this.requirePassword(userId, currentPassword);
    const account = await findAccount(this.pool, userId);
    if (!account) throw new NotFoundException('La cuenta no existe');
    const secret = generateTotpSecret();
    if (!(await startTwoFactorSetup(this.pool, userId, secret))) {
      throw new ConflictException('La verificación en dos pasos ya está activada');
    }
    return { secret, uri: otpauthUri(secret, account.email) };
  }

  /** La activa con el primer código de la app; devuelve los códigos de recuperación (solo esta vez). */
  async enableTwoFactor(userId: string, code: string, nowMs = Date.now()): Promise<{ recoveryCodes: string[] }> {
    const state = await getTwoFactor(this.pool, userId);
    if (!state) throw new NotFoundException('La cuenta no existe');
    if (state.enabledAt) throw new ConflictException('La verificación en dos pasos ya está activada');
    if (!state.secret) throw new BadRequestException('Empieza por «Configurar»: todavía no hay ninguna clave');
    const step = matchTotp(state.secret, code, nowMs);
    if (step === null) throw new BadRequestException('El código no es correcto: comprueba que la hora del móvil está bien y prueba con el siguiente');
    const recoveryCodes = generateRecoveryCodes();
    const ok = await enableTwoFactor(this.pool, userId, { step, recoveryCodeHashes: recoveryCodes.map(hashRecoveryCode) });
    if (!ok) throw new ConflictException('No se pudo activar: vuelve a empezar la configuración');
    return { recoveryCodes };
  }

  /** La quita: pide la contraseña y un código válido (de la app o de recuperación). */
  async disableTwoFactor(userId: string, currentPassword: string, code: string): Promise<void> {
    await this.requirePassword(userId, currentPassword);
    const state = await getTwoFactor(this.pool, userId);
    if (!state?.secret) throw new BadRequestException('La verificación en dos pasos no está activada');
    // A medio configurar (sin confirmar) se puede cancelar sin código.
    if (state.enabledAt) {
      const result = await checkSecondFactor(this.pool, userId, code);
      if (result !== 'ok') throw new ForbiddenException('El código no es correcto o ya se usó');
    }
    await disableTwoFactor(this.pool, userId);
  }

  /**
   * Cambia la contraseña y cierra todas las demás sesiones de la cuenta (en todos los foros y en
   * el panel), para que quien la tuviera robada pierda el acceso. La sesión actual continúa.
   */
  async changePassword(userId: string, currentTokenHash: string, input: ChangePasswordInput): Promise<void> {
    await this.requirePassword(userId, input.currentPassword);
    await changePasswordHash(this.pool, userId, await this.hasher.hash(input.newPassword));
    await deleteOtherSessions(this.pool, userId, currentTokenHash);
  }

  /**
   * Cambia el email. Todavía no hay verificación por correo (no hay envío de emails): por eso se
   * exige la contraseña, y la respuesta ante un email ya usado no distingue el motivo.
   */
  async changeEmail(userId: string, input: ChangeEmailInput): Promise<Account> {
    await this.requirePassword(userId, input.currentPassword);
    const current = await findAccount(this.pool, userId);
    if (current?.email === input.email) throw new BadRequestException('Ese ya es tu email');
    if (await this.blocklist?.emailBlocked(input.email)) throw new BadRequestException('Ese correo no se admite en esta plataforma');
    if (!(await changeEmail(this.pool, userId, input.email))) {
      throw new ConflictException('No se pudo cambiar el email: puede que ya esté en uso');
    }
    return this.getAccount(userId);
  }

  // ---------- Biblioteca personal de códigos (global, de la cuenta) ----------

  listSnippets(userId: string): Promise<Snippet[]> {
    return listSnippets(this.pool, userId);
  }

  async createSnippet(userId: string, input: { name: string; body: string }): Promise<Snippet> {
    const snippet = await createSnippet(this.pool, userId, input);
    if (!snippet) throw new ConflictException(`Ya tienes ${MAX_SNIPPETS} códigos guardados: borra alguno antes`);
    return snippet;
  }

  async updateSnippet(userId: string, id: string, changes: { name?: string; body?: string }): Promise<Snippet> {
    const snippet = await updateSnippet(this.pool, userId, id, changes);
    if (!snippet) throw new NotFoundException('Ese código no existe');
    return snippet;
  }

  async deleteSnippet(userId: string, id: string): Promise<void> {
    if (!(await deleteSnippet(this.pool, userId, id))) throw new NotFoundException('Ese código no existe');
  }

  // ---------- Perfil público dentro de una comunidad ----------

  /** El id de un miembro a partir de su id o de su número en la comunidad (/u23 → «23»). 404 si no existe. */
  async resolveMember(viewer: Viewer, ref: string): Promise<string> {
    if (!/^\d+$/.test(ref)) return ref;
    const userId = await findUserIdByMemberNumber(this.pool, viewer.communityId, Number(ref));
    if (!userId) throw new NotFoundException('Esa persona no es miembro de esta comunidad');
    return userId;
  }

  private async memberOr404(viewer: Viewer, userId: string): Promise<MemberProfile> {
    const profile = await findMemberProfile(this.pool, viewer.communityId, userId);
    if (!profile) throw new NotFoundException('Esa persona no es miembro de esta comunidad');
    return profile;
  }

  /** Los temas que quien mira no puede abrir, para que no aparezcan ni cuenten. */
  private async blockedFor(viewer: Viewer): Promise<string[]> {
    const resolver = await loadResolver(this.pool, viewer.communityId, viewer.userId, viewer.isAdmin);
    return listBlockedTopicIds(this.pool, viewer.communityId, resolver);
  }

  async getProfile(viewer: Viewer, userId: string): Promise<PublicProfile> {
    const member = await this.memberOr404(viewer, userId);
    const blocked = await this.blockedFor(viewer);
    const [stats, communities, ranks, audience, layout] = await Promise.all([
      countContentByAuthor(this.pool, viewer.communityId, userId, blocked),
      listProfileCommunities(this.pool, userId),
      ranksFor(this.pool, viewer.communityId, [userId]).catch(() => new Map<string, string>()),
      loadAudience(this.pool, viewer),
      loadProfileLayout(this.pool, viewer.communityId),
    ]);
    const rank = ranks.get(userId);
    const visible = layout.sections.filter((section) => canSeeSection(audience, section, userId));
    const sees = (kind: ProfileSection['kind']) => visible.some((section) => section.kind === kind);
    return {
      id: member.id,
      displayName: member.displayName,
      avatarUrl: member.avatarUrl,
      bio: sees('bio') ? member.bio : '',
      signature: sees('signature') ? member.signature : '',
      role: member.role,
      joinedAt: member.joinedAt,
      memberNumber: member.memberNumber,
      isSelf: viewer.userId === member.id,
      stats,
      communities: sees('communities') ? communities : { created: [], memberOf: [] },
      ...(rank ? { rank } : {}),
      sections: await this.sectionViews(viewer, userId, visible, layout, blocked),
    };
  }

  /** Los datos de cada sección visible que no van ya en el perfil (campos, recientes, personajes, textos). */
  private async sectionViews(
    viewer: Viewer,
    userId: string,
    visible: ProfileSection[],
    layout: ProfileLayout,
    blocked: string[],
  ): Promise<ProfileSectionView[]> {
    const has = (kind: ProfileSection['kind']) => visible.some((section) => section.kind === kind);
    const recentSection = visible.find((section) => section.kind === 'recent');
    const limit = recentSection?.settings.limit ?? 5;
    const show = recentSection?.settings.show ?? 'both';
    const [values, texts, characters, topics, posts] = await Promise.all([
      has('fields') ? listProfileFieldValues(this.pool, viewer.communityId, { userIds: [userId], characterIds: [] }) : Promise.resolve([]),
      has('text') ? listProfileSectionTexts(this.pool, viewer.communityId, userId) : Promise.resolve(new Map<string, string>()),
      has('characters') ? listCharactersOf(this.pool, viewer.communityId, userId) : Promise.resolve([]),
      recentSection && show !== 'posts'
        ? listTopicsByAuthor(this.pool, viewer.communityId, userId, { limit, offset: 0, excludeTopicIds: blocked })
        : Promise.resolve([]),
      recentSection && show !== 'topics'
        ? listPostsByAuthor(this.pool, viewer.communityId, userId, { limit, offset: 0, excludeTopicIds: blocked })
        : Promise.resolve([]),
    ]);
    return visible.map((section) => {
      const view: ProfileSectionView = {
        id: section.id,
        kind: section.kind,
        title: section.title,
        visibility: section.visibility,
        restricted: section.visibility !== 'members',
      };
      if (section.kind === 'fields') {
        const fieldIds = layout.fields
          .filter((field) => field.appliesTo === 'account' && layout.fieldSection.get(field.id)?.id === section.id)
          .map((field) => field.id);
        view.fieldIds = fieldIds;
        view.fields = values.filter((value) => fieldIds.includes(value.fieldId)).map(({ fieldId, value }) => ({ fieldId, value }));
      } else if (section.kind === 'recent') {
        view.recent = { topics, posts };
      } else if (section.kind === 'characters') {
        view.characters = characters.map((c) => ({ id: c.id, name: c.name, avatarUrl: c.avatarUrl, characterNumber: c.characterNumber }));
      } else if (section.kind === 'text') {
        view.text = texts.get(section.id) ?? '';
        view.placeholder = section.settings.placeholder ?? '';
      }
      return view;
    });
  }

  /**
   * Directorio de miembros: cualquier miembro lo ve. Las cifras no cuentan lo que quien mira no
   * puede abrir; filtrar por grupo y ver los grupos de cada persona es solo de administradores.
   */
  async directory(viewer: Viewer, query: DirectoryQuery): Promise<{ members: DirectoryEntry[]; total: number }> {
    // Los grupos pueden ser privados: solo los ven quienes los gestionan.
    const resolver = await loadResolver(this.pool, viewer.communityId, viewer.userId, viewer.isAdmin);
    const seesGroups = viewer.isAdmin || resolver.can('groups.manage');
    if (query.grupo && !seesGroups) throw new ForbiddenException('Solo quien gestiona los grupos puede filtrar por grupo');
    const excludeTopicIds = await listBlockedTopicIds(this.pool, viewer.communityId, resolver);
    const { members, total } = await listMemberDirectory(this.pool, viewer.communityId, {
      search: query.buscar || undefined,
      role: query.rol,
      groupId: query.grupo,
      sort: query.orden,
      direction: query.dir,
      limit: query.limit ?? 30,
      offset: query.offset ?? 0,
      excludeTopicIds,
    });
    const ids = members.map((member) => member.id);
    const [allValues, groups, audience, layout] = await Promise.all([
      listDirectoryFieldValues(this.pool, viewer.communityId, ids),
      seesGroups ? listDirectoryGroups(this.pool, viewer.communityId, ids) : Promise.resolve([]),
      loadAudience(this.pool, viewer),
      loadProfileLayout(this.pool, viewer.communityId),
    ]);
    // Solo los campos cuya sección del perfil ve quien mira.
    const values = allValues.filter((v) => canSeeField(audience, layout, v.fieldId, v.userId));
    return {
      total,
      members: members.map((member) => ({
        ...member,
        fields: Object.fromEntries(values.filter((v) => v.userId === member.id).map((v) => [v.fieldId, v.value])),
        groups: seesGroups ? groups.filter((g) => g.userId === member.id).map((g) => ({ id: g.groupId, name: g.name })) : null,
      })),
    };
  }

  async listTopics(viewer: Viewer, userId: string, page: PageOptions): Promise<UserTopic[]> {
    await this.memberOr404(viewer, userId);
    const excludeTopicIds = await this.blockedFor(viewer);
    return listTopicsByAuthor(this.pool, viewer.communityId, userId, { ...page, excludeTopicIds });
  }

  async listPosts(viewer: Viewer, userId: string, page: PageOptions): Promise<UserPost[]> {
    await this.memberOr404(viewer, userId);
    const excludeTopicIds = await this.blockedFor(viewer);
    return listPostsByAuthor(this.pool, viewer.communityId, userId, { ...page, excludeTopicIds });
  }
}
