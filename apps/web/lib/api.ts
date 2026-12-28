// Cliente mínimo para hablar con la API a través del proxy de la web (mismo origen).
// El token CSRF se obtiene de /auth/me o del login y se envía en cada petición que modifica datos.

/** code: identificador del error cuando la API lo da (por ejemplo, two_factor_required). */
export type ApiResult<T> = { ok: true; status: number; data: T } | { ok: false; status: number; message: string; code?: string };

/** Errores de la API que piden el código de la verificación en dos pasos. */
export const TWO_FACTOR_CODES = ['two_factor_required', 'two_factor_invalid'];

export interface Me {
  user: {
    id: string;
    email: string;
    displayName: string;
    /** Enlace https al avatar, o '' si no tiene. */
    avatarUrl: string;
    role: 'owner' | 'user' | 'admin' | 'member';
    canCreateCommunities: boolean;
  };
  csrfToken: string;
  /** Si confirmó su correo. */
  emailVerified?: boolean;
  /** Debe confirmarlo antes de participar (publicar, escribir mensajes, comprar…). */
  mustVerifyEmail?: boolean;
  /** Sanción vigente en la comunidad. */
  sanction?: { kind: 'silencio' | 'expulsion'; reason: string; expiresAt: string | null } | null;
}

// ---------- Moderación ----------

export interface ReportReason {
  clave: string;
  etiqueta: string;
}

export interface WordFilterEntry {
  palabra: string;
  accion: 'censurar' | 'bloquear';
}

export interface ModerationSettings {
  reportReasons: ReportReason[];
  wordFilter: WordFilterEntry[];
  /** Reportes abiertos con los que un mensaje se oculta solo (null: nunca). */
  autoHideThreshold: number | null;
  /** Avisar en la campana a quien puede atender un reporte nuevo. */
  notifyModerators: boolean;
}

/** GET /moderation/summary */
export interface ModerationSummary {
  canModerate: boolean;
  canManage: boolean;
  openReports: number;
}

export interface Report {
  id: string;
  /** Qué se reportó: un mensaje del foro, un perfil o un mensaje privado. */
  targetKind: 'mensaje' | 'perfil' | 'privado';
  conversationId: string | null;
  messageId: string | null;
  postId: string | null;
  topicId: string | null;
  topicTitle: string | null;
  forumId: string | null;
  reportedUserId: string | null;
  reportedUserName: string | null;
  reporterId: string | null;
  reporterName: string | null;
  reason: string;
  comment: string;
  excerpt: string;
  status: 'abierto' | 'resuelto' | 'descartado';
  resolvedByName: string | null;
  resolutionNote: string;
  createdAt: string;
  resolvedAt: string | null;
}

export interface Sanction {
  id: string;
  userId: string;
  userName: string | null;
  /** advertencia: sin efecto ni duración; queda en el historial y avisa a la persona. */
  kind: 'silencio' | 'expulsion' | 'advertencia';
  reason: string;
  expiresAt: string | null;
  createdByName: string | null;
  createdAt: string;
  revokedAt: string | null;
  revokedByName: string | null;
}

export interface ModerationLogEntry {
  id: string;
  actorId: string | null;
  actorName: string | null;
  action: string;
  targetUserId: string | null;
  targetUserName: string | null;
  topicId: string | null;
  postId: string | null;
  details: string;
  createdAt: string;
}

export interface CommunitySummary {
  id: string;
  slug: string;
  name: string;
  status: 'active' | 'suspended';
  primaryHost: string | null;
  memberCount: number;
  createdAt: string;
}

/** Cuenta tal como la ve el propietario en su panel. */
export interface AccountSummary {
  id: string;
  email: string;
  displayName: string;
  isPlatformOwner: boolean;
  canCreateCommunities: boolean;
  status: 'active' | 'disabled';
  createdAt: string;
  adminOf: number;
}

/** GET /platform/stats: escritorio del panel central. */
export interface PlatformStats {
  communitiesTotal: number;
  communitiesActive: number;
  communitiesSuspended: number;
  accountsTotal: number;
  accountsDisabled: number;
  membershipsTotal: number;
  topicsTotal: number;
  postsTotal: number;
}

/** GET /platform/audit-log: una línea del registro del propietario. */
export interface PlatformAuditEntry {
  id: string;
  actorEmail: string | null;
  action:
    | 'community.create'
    | 'community.status'
    | 'community.delete'
    | 'community.transfer'
    | 'account.can_create_communities'
    | 'account.status'
    | 'account.promote_owner'
    | 'account.password_reset'
    | 'account.two_factor_reset'
    | 'account.email'
    | 'platform.block_add'
    | 'platform.block_remove'
    | 'platform.banner'
    | 'platform.maintenance'
    | 'platform.backup'
    | 'library.review'
    | 'library.status'
    | 'library.featured'
    | 'library.report_close';
  targetType: string;
  targetId: string | null;
  detail: Record<string, unknown>;
  createdAt: string;
}

/** Una entrada de la lista negra (panel central). */
export interface BlockEntry {
  id: string;
  kind: 'ip' | 'email';
  /** IP o rango CIDR; correo completo o «@dominio». */
  value: string;
  reason: string;
  createdByEmail: string | null;
  createdAt: string;
  /** null: no caduca. */
  expiresAt: string | null;
}

export type LoginFailureReason = 'password' | 'unknown' | 'two_factor' | 'disabled' | 'blocked';

/** GET /platform/login-failures */
export interface LoginFailureSummary {
  hours: number;
  total: number;
  byIp: { ip: string; attempts: number; emails: number; lastAt: string }[];
  byEmail: { email: string; userId: string | null; attempts: number; ips: number; lastAt: string }[];
  recent: { id: string; email: string; ip: string; reason: LoginFailureReason; communitySlug: string | null; createdAt: string }[];
}

/** Una comunidad de la que una cuenta es miembro, en su ficha del panel central. */
export interface AccountMembership {
  communityId: string;
  slug: string;
  name: string;
  status: 'active' | 'suspended';
  role: 'admin' | 'member';
}

/** GET /platform/users/:id */
export interface AccountDetail {
  user: AccountSummary;
  memberships: AccountMembership[];
  /** Si tiene activada la verificación en dos pasos. */
  twoFactorEnabled?: boolean;
}

/** GET /communities/:id/overview */
export interface CommunityOverviewData {
  recentMembers: { userId: string; displayName: string; role: 'admin' | 'member'; joinedAt: string }[];
  lastActivityAt: string | null;
  topicsTotal: number;
  postsTotal: number;
}

/** GET /platform/growth: una semana del gráfico de altas. */
export interface GrowthWeek {
  weekStart: string;
  accounts: number;
  communities: number;
}

/** GET /platform/active-communities */
export interface ActiveCommunityEntry {
  id: string;
  slug: string;
  name: string;
  recentTopics: number;
  recentPosts: number;
  lastActivityAt: string | null;
}

/** GET y PUT /platform/banner */
export interface PlatformBannerSetting {
  message: string;
  enabled: boolean;
}

/** GET y PUT /platform/maintenance */
export interface PlatformMaintenanceSetting {
  message: string;
  enabled: boolean;
}

/** Modo mantenimiento visto desde una comunidad (en GET /tenant): bypass, si quien mira es propietario. */
export interface MaintenanceState {
  message: string;
  bypass: boolean;
}

export interface CreatedCommunity {
  id: string;
  slug: string;
  name: string;
  status: 'active' | 'suspended';
  host: string;
}

// ---------- Foro (dentro de una comunidad) ----------

/** Lo que devuelve GET /tenant: a qué parte de Goblins va dirigido el host. */
export type TenantInfo =
  | { kind: 'platform' }
  | { kind: 'community'; community: { name: string; slug: string }; banner?: string | null; maintenance?: MaintenanceState };

export type AccessMode = 'public' | 'private';
export type VisibilityMode = 'visible' | 'secret';

export interface Category {
  id: string;
  name: string;
  /** Icono (nombre de Lucide o de icons/ de la comunidad); '' si no tiene. */
  icon?: string;
  position: number;
  /** false = se lista pero no se puede entrar (privado). */
  accessible: boolean;
  access?: AccessMode;
  visibility?: VisibilityMode;
}

export interface Forum {
  id: string;
  categoryId: string;
  parentForumId: string | null;
  name: string;
  description: string;
  /** Icono (nombre de Lucide o de icons/ de la comunidad); '' si no tiene. */
  icon?: string;
  position: number;
  isLocked: boolean;
  topicCount: number;
  accessible: boolean;
  /** Si el usuario puede crear temas en este foro (la API lo vuelve a comprobar al crear). */
  canCreateTopic?: boolean;
  access?: AccessMode;
  visibility?: VisibilityMode;
}

export interface Topic {
  id: string;
  forumId: string;
  authorId: string | null;
  authorName: string | null;
  title: string;
  isPinned: boolean;
  isLocked: boolean;
  prefixId?: string | null;
  prefixName?: string | null;
  prefixColor?: string | null;
  replyCount: number;
  lastPostAt: string;
  createdAt: string;
  /** Personaje con el que se abrió el tema (el del primer mensaje), si lo hay. */
  characterId?: string | null;
  characterName?: string | null;
  /** Último mensaje: quién lo escribió y con qué personaje. */
  lastPost?: {
    id: string;
    authorId: string | null;
    authorName: string | null;
    characterId: string | null;
    characterName: string | null;
  } | null;
  /** Solo en GET /topics/:id: si el usuario puede responder (la API lo vuelve a comprobar al responder). */
  canReply?: boolean;
  /** Solo en GET /topics/:id: número total de mensajes (para la paginación). */
  postCount?: number;
  /** Solo en GET /topics/:id: el primer mensaje sin leer, o null si está todo leído. */
  firstUnreadPostId?: string | null;
  /** Solo en GET /topics/:id: si quien mira sigue el tema (recibe avisos de respuestas). */
  subscribed?: boolean;
  /** Solo en GET /topics/:id: si puede mover, dividir o unir el tema. */
  canModerate?: boolean;
  /** Solo en el listado de un foro: si tiene mensajes sin leer. */
  unread?: boolean;
  /** Solo en GET/PATCH /topics/:id: si puede fijarlo y cerrarlo (administradores y moderadores). */
  canLock?: boolean;
  /** Solo en GET/PATCH /topics/:id: si puede cambiar el título (autor con el tema abierto, moderadores, administradores). */
  canEditTitle?: boolean;
  access?: AccessMode;
  visibility?: VisibilityMode;
}

export interface Post {
  id: string;
  topicId: string;
  authorId: string | null;
  authorName: string | null;
  /** Avatar del autor ('' si no tiene). */
  authorAvatarUrl: string;
  /** Vacío si el mensaje está borrado. */
  body: string;
  createdAt: string;
  editedAt: string | null;
  /** Si no es null, el mensaje está borrado: se muestra como hueco. */
  deletedAt: string | null;
  /** Si no es null, está oculto por moderación (a quien no es su autor ni lo modera le llega vacío). */
  hiddenAt?: string | null;
  /** Si abre el tema: borrarlo borra el tema entero. */
  isFirst: boolean;
  /** Si lleva scripts (por enlace): se muestra en una caja aislada. */
  hasScripts?: boolean;
  /** Personaje con el que se escribió (null: como la propia cuenta). */
  characterId?: string | null;
  characterName?: string | null;
  characterAvatarUrl?: string;
  /** Firma bajo el mensaje: la del personaje o la de la cuenta. */
  signature?: string;
  /** Lo que puede hacer con él quien mira (la API lo vuelve a comprobar). */
  canEdit?: boolean;
  canDelete?: boolean;
  /** Si modera el foro del mensaje y puede ocultarlo o volver a mostrarlo. */
  canHide?: boolean;
  /** Tiradas de dados hechas al publicarlo (no cambian al editar). */
  rolls?: PostRoll[];
}

// ---------- Dados ----------

export interface RolledDie {
  valor: number | null;
  cara: string;
  descartado: boolean;
}

export interface RolledTerm {
  expresion: string;
  signo: 1 | -1;
  /** d6, d20… el nombre de un dado propio, o «numero». */
  tipo: string;
  valores: RolledDie[];
  subtotal: number | null;
}

/** Una tirada de un mensaje. */
export interface PostRoll {
  id: string;
  notation: string;
  reason: string;
  result: { terminos: RolledTerm[]; total: number | null };
  total: number | null;
  /** «[4, 2] + 3 = 9» */
  detail: string;
  createdAt: string;
}

export interface CustomDie {
  nombre: string;
  etiqueta: string;
  caras: string[];
}

/** Ajustes de los dados (GET /dice). */
export interface DiceInfo {
  enabled: boolean;
  maxRollsPerPost: number;
  maxDicePerRoll: number;
  customDice: CustomDie[];
  canManage: boolean;
}

/** Una tirada del registro (GET /dice/log). */
export interface DiceLogEntry extends Omit<PostRoll, 'result'> {
  result: PostRoll['result'];
  postId: string | null;
  topicId: string | null;
  topicTitle: string | null;
  userId: string | null;
  userName: string | null;
  characterId: string | null;
}

// ---------- Puntos, tienda e inventarios ----------

export interface EconomySettings {
  enabled: boolean;
  currency: string;
  pointsPerTopic: number;
  pointsPerReply: number;
  dailyCap: number | null;
  minChars: number;
  publicInventories: boolean;
  forumRules: { forumId: string; pointsPerTopic: number | null; pointsPerReply: number | null }[];
  /** Quitar los puntos de un mensaje al borrarlo. */
  revokeOnDelete: boolean;
  /** Rangos: cada miembro tiene el de mayor mínimo que alcanza. */
  ranks: EconomyRank[];
  /** Con qué se miden los rangos y la clasificación. */
  rankBasis: RankBasis;
}

export interface EconomyRank {
  nombre: string;
  minimo: number;
}

/** ganados: todo lo recibido salvo lo gastado en la tienda; saldo; o mensajes publicados. */
export type RankBasis = 'ganados' | 'saldo' | 'mensajes';

/** GET /economy/ranking */
export interface Ranking {
  basis: RankBasis;
  currency: string;
  entries: {
    position: number;
    userId: string;
    userName: string;
    avatarUrl: string;
    balance: number;
    earned: number;
    posts: number;
    /** El valor en la medida de la clasificación. */
    value: number;
    rank: string | null;
  }[];
}

/** GET /economy: ajustes, el saldo de quien mira y si los gestiona. */
export interface EconomyInfo {
  settings: EconomySettings;
  balance: number;
  canManage: boolean;
}

/** Clases de casilla de la ruleta, de mejor a peor. */
export type WheelTier = 'muy_buena' | 'buena' | 'regular' | 'mala' | 'muy_mala';

export interface WheelSlot {
  itemId: string;
  tier: WheelTier;
  name: string;
  description: string;
  imageUrl: string;
}

/** GET /wheel: la ruleta del día. active: se puede jugar; enabled: el ajuste. */
export interface WheelInfo {
  active: boolean;
  enabled: boolean;
  slots: WheelSlot[];
  /** Cuándo puede volver a girar quien mira (null: ya puede). */
  nextSpinAt: string | null;
  spins: { id: string; userId: string | null; userName: string | null; itemName: string; tier: WheelTier; createdAt: string }[];
}

export interface ShopItem {
  id: string;
  name: string;
  description: string;
  imageUrl: string;
  price: number;
  stock: number | null;
  perUserLimit: number | null;
  stackable: boolean;
  forSale: boolean;
  transferable: boolean;
  consumable: boolean;
  position: number;
  createdAt: string;
  /** Cuántos tiene quien mira (GET /shop/items). */
  owned?: number;
}

export interface InventoryItem extends ShopItem {
  quantity: number;
  acquiredAt: string;
}

/** GET /inventory/:userId */
export interface InventoryView {
  user: { id: string; displayName: string; avatarUrl: string };
  balance: number;
  items: InventoryItem[];
  mine: boolean;
}

export interface LedgerEntry {
  id: string;
  userId: string | null;
  userName: string | null;
  amount: number;
  kind: 'tema' | 'respuesta' | 'compra' | 'ajuste' | 'anulacion';
  postId: string | null;
  itemId: string | null;
  note: string;
  createdByName: string | null;
  createdAt: string;
}

export interface InventoryMovement {
  id: string;
  userId: string | null;
  userName: string | null;
  itemId: string | null;
  itemName: string;
  quantity: number;
  kind: 'compra' | 'entrega' | 'retirada' | 'envio' | 'recibo' | 'uso';
  otherUserId: string | null;
  otherUserName: string | null;
  note: string;
  createdByName: string | null;
  createdAt: string;
}

/** Personaje (GET /characters). */
export interface Character {
  id: string;
  userId: string;
  ownerName: string;
  name: string;
  avatarUrl: string;
  signature: string;
  bio: string;
  createdAt: string;
  /** Número del personaje en la comunidad: la dirección corta es /pj<número>. */
  characterNumber: number;
}

/** Campo de perfil personalizado (GET /profile-fields). */
export interface ProfileField {
  id: string;
  name: string;
  kind: 'short_text' | 'long_text' | 'select' | 'number' | 'url' | 'icon_link';
  appliesTo: 'account' | 'character';
  options: string[];
  icon: string;
  showInMiniprofile: boolean;
  position: number;
  /** Sección del perfil (solo campos de la cuenta); null: la primera sección de campos. */
  sectionId: string | null;
}

export type ProfileSectionKind = 'bio' | 'signature' | 'fields' | 'stats' | 'economy' | 'communities' | 'recent' | 'characters' | 'text';
export type ProfileVisibility = 'members' | 'moderation' | 'owner' | 'groups';

/** Una sección del perfil tal como la configura el administrador (GET /profile-sections). */
export interface ProfileSection {
  id: string;
  kind: ProfileSectionKind;
  title: string;
  position: number;
  visibility: ProfileVisibility;
  groupIds: string[];
  settings: { limit?: number; show?: 'both' | 'topics' | 'posts'; placeholder?: string };
}

/** Una sección del perfil tal como la ve quien mira (dentro de GET /users/:id). */
export interface ProfileSectionView {
  id: string;
  kind: ProfileSectionKind;
  title: string;
  visibility: ProfileVisibility;
  /** No la ve cualquier miembro. */
  restricted: boolean;
  fieldIds?: string[];
  fields?: ProfileFieldValue[];
  recent?: { topics: UserTopic[]; posts: UserPost[] };
  characters?: { id: string; name: string; avatarUrl: string; characterNumber: number }[];
  text?: string;
  placeholder?: string;
}

export interface ProfileFieldValue {
  fieldId: string;
  value: string;
}

/** Miniperfiles de una página de mensajes (GET /topics/:id/posts). */
export interface Miniprofiles {
  /** rank: su rango (solo con los puntos activos y si alcanza alguno). */
  users: Record<string, { posts: number; topics: number; fields: ProfileFieldValue[]; rank?: string }>;
  characters: Record<string, { posts: number; fields: ProfileFieldValue[] }>;
}

/** Prefijo de tema (GET /prefixes). */
export interface TopicPrefix {
  id: string;
  name: string;
  color: string;
  position: number;
}

/** Código guardado en la biblioteca personal (GET /account/snippets). */
export interface Snippet {
  id: string;
  name: string;
  body: string;
  createdAt: string;
  updatedAt: string;
}

/** Encuesta de un tema (GET /topics/:id/poll). votes y voters son null mientras no se puedan ver. */
export interface Poll {
  id: string;
  topicId: string;
  question: string;
  multiple: boolean;
  closesAt: string | null;
  closed: boolean;
  voters: number | null;
  options: { id: string; label: string; position: number; votes: number | null }[];
  myVotes: string[];
  canVote: boolean;
}

/** Aviso (GET /notifications). */
export interface AppNotification {
  id: string;
  kind: 'reply' | 'mention' | 'quote' | 'private_message' | 'report' | 'moderation' | 'inventory' | 'library';
  /** Del foro (null en los de mensajes privados). */
  topicId: string | null;
  topicTitle: string | null;
  postId: string | null;
  /** De mensajes privados (null en los del foro). */
  conversationId: string | null;
  conversationSubject: string | null;
  messageId: string | null;
  /** De moderación: reporte nuevo (report) o sanción recibida (moderation). */
  reportId?: string | null;
  sanctionId?: string | null;
  /** Texto de los avisos de moderación. */
  details?: string;
  actorId: string | null;
  actorName: string | null;
  createdAt: string;
  readAt: string | null;
}

// ---------- Personalización ----------

export interface CustomizationFileSummary {
  id: string;
  path: string;
  size: number;
  version: number;
  updatedAt: string;
  updatedByName: string | null;
}

export interface CustomizationFile extends CustomizationFileSummary {
  content: string;
  /** Avisos sobre el contenido (por ejemplo, JSON no válido). No impiden guardar. */
  problems: { line?: number; message: string }[];
}

export interface CustomizationVersion {
  version: number;
  size: number;
  note: string;
  createdAt: string;
  createdByName: string | null;
}

/** Personalización que cargan las páginas del foro (GET /customization/published o /preview). */
export interface SiteCustomization {
  id: string | null;
  css: string;
  scripts: { path: string; code: string }[];
  library: string;
  /** Si las páginas del foro llevan el CSS base de Goblins (config/theme.json → cssBase). */
  baseCss: boolean;
  /** HTML de las zonas: header, footer, home, sidebar. */
  zones: Record<string, string>;
  /** Páginas propias: nombre → título. */
  pages: Record<string, string>;
  /** Variables propias de la comunidad. */
  variables: Record<string, string | number | boolean>;
  publishedAt: string | null;
}

export interface CustomizationPublication {
  id: string;
  library: string;
  /** Entorno del que salió (null si ya no existe). */
  environmentName: string | null;
  isActive: boolean;
  cssSize: number;
  jsSize: number;
  createdAt: string;
  createdByName: string | null;
}

export interface CompileProblem {
  file: string;
  line?: number;
  message: string;
}

/** Entorno de pruebas: un juego completo de archivos («Principal» y los que se creen). */
export interface CustomizationEnvironment {
  id: string;
  name: string;
  isMain: boolean;
  files: number;
  createdAt: string;
}

export interface CustomizationListing {
  /** Entorno cuyos archivos se listan. */
  environment: CustomizationEnvironment;
  files: CustomizationFileSummary[];
  /** Rutas con versión original (plantillas de página): se pueden devolver a ella. */
  originals: string[];
  usage: { files: number; chars: number };
  limits: { maxFiles: number; maxFileChars: number; maxTotalChars: number; keepVersions: number };
}

// ---------- Mensajes privados ----------

export interface ConversationParticipant {
  userId: string;
  displayName: string;
  avatarUrl: string;
}

/** Conversación (GET /conversations). unread: hay mensajes que no has leído. */
export interface Conversation {
  id: string;
  subject: string;
  createdBy: string | null;
  createdAt: string;
  lastMessageAt: string;
  unread: boolean;
  participants: ConversationParticipant[];
}

/** Conversación abierta (GET /conversations/:id). */
export interface ConversationDetail extends Conversation {
  canAddParticipants: boolean;
  messageCount: number;
}

export interface PrivateMessage {
  id: string;
  conversationId: string;
  authorId: string | null;
  authorName: string | null;
  authorAvatarUrl: string;
  signature: string;
  body: string;
  createdAt: string;
}

/** Tope de participantes por conversación (como en la API). */
export const MAX_PARTICIPANTS = 20;

/** Versión anterior de un mensaje (GET /posts/:id/revisions). */
export interface PostRevision {
  id: string;
  body: string;
  hasScripts: boolean;
  editedByName: string | null;
  createdAt: string;
}

export type DeletePostResult = { deleted: 'post'; post: Post } | { deleted: 'topic'; forumId: string };

// ---------- Grupos, reglas y acceso (administración) ----------

/** Una persona del directorio de miembros (GET /directory). groups: solo para los administradores. */
export interface DirectoryMember {
  id: string;
  displayName: string;
  avatarUrl: string;
  role: 'admin' | 'member';
  joinedAt: string;
  topics: number;
  posts: number;
  lastPostAt: string | null;
  /** id del campo de perfil → valor (solo los que se ven en el miniperfil). */
  fields: Record<string, string>;
  groups: { id: string; name: string }[] | null;
}

export interface Group {
  id: string;
  name: string;
  description: string;
  /** Icono (nombre de Lucide o de icons/ de la comunidad); '' si no tiene. */
  icon?: string;
  /** Los que cuentan ahora: añadidos sin caducar y, si es automático, quienes cumplen. */
  memberCount: number;
  /** Grupo automático: entra quien tenga al menos estos mensajes y/o días en la comunidad. */
  autoMinPosts: number | null;
  autoMinDays: number | null;
  createdAt: string;
}

export interface GroupMember {
  userId: string;
  displayName: string;
  createdAt: string;
  /** Hasta cuándo cuenta (grupo temporal); null: sin caducidad. */
  expiresAt: string | null;
}

/** Miembro de la comunidad, para elegirlo en grupos y reglas (nunca incluye el email). */
export interface CommunityMember {
  userId: string;
  displayName: string;
  role: 'admin' | 'member';
}

export interface PermissionRule {
  id: string;
  groupId: string | null;
  userId: string | null;
  categoryId: string | null;
  forumId: string | null;
  topicId: string | null;
  permission: string;
  allowed: boolean;
}

/** Permisos en el mismo orden que el servidor; communityOnly = solo valen para toda la comunidad. */
export const PERMISSIONS: { key: string; label: string; communityOnly: boolean }[] = [
  { key: 'forum.read', label: 'Leer', communityOnly: false },
  { key: 'forum.create_topic', label: 'Crear temas', communityOnly: false },
  { key: 'forum.reply', label: 'Responder', communityOnly: false },
  { key: 'forum.lock', label: 'Bloquear foros y temas', communityOnly: false },
  { key: 'forum.delete', label: 'Borrar foros y temas', communityOnly: false },
  { key: 'forum.create', label: 'Crear foros', communityOnly: false },
  { key: 'category.create', label: 'Crear categorías', communityOnly: true },
  { key: 'category.delete', label: 'Borrar categorías', communityOnly: false },
  { key: 'groups.manage', label: 'Gestionar grupos', communityOnly: true },
  { key: 'post.scripts', label: 'Scripts en mensajes (aislados)', communityOnly: false },
  { key: 'dice.roll', label: 'Tirar dados al publicar', communityOnly: false },
  { key: 'access.manage', label: 'Gestionar permisos y acceso', communityOnly: true },
  { key: 'prefixes.manage', label: 'Gestionar prefijos de tema', communityOnly: true },
  { key: 'profile_fields.manage', label: 'Configurar el perfil (secciones y campos)', communityOnly: true },
  { key: 'customization.edit', label: 'Editar la personalización (sin publicar)', communityOnly: true },
  {
    key: 'customization.publish',
    label: 'Publicar la personalización (alto riesgo: su HTML y sus scripts los ven todos)',
    communityOnly: true,
  },
  {
    key: 'extensions.manage',
    label: 'Gestionar las extensiones (instalar y activar: sus scripts aislados y su CSS los ven todos)',
    communityOnly: true,
  },
  { key: 'dice.manage', label: 'Gestionar los dados (ajustes, dados propios y registro de tiradas)', communityOnly: true },
  {
    key: 'moderation.manage',
    label: 'Gestionar la moderación (todos los reportes, sanciones, filtro de palabras e historial)',
    communityOnly: true,
  },
  {
    key: 'economy.manage',
    label: 'Gestionar los puntos, la tienda y los inventarios (ajustes, artículos, saldos y entregas)',
    communityOnly: true,
  },
];

// ---------- Extensiones ----------

export type ExtensionSettingValue = string | number | boolean;

export interface ExtensionSettingDefinition {
  clave: string;
  etiqueta: string;
  tipo: 'texto' | 'texto_largo' | 'numero' | 'si_no' | 'opcion' | 'color';
  ayuda?: string;
  defecto?: ExtensionSettingValue;
  opciones?: (string | { valor: string; etiqueta: string })[];
  min?: number;
  max?: number;
}

/** manifest.json de una extensión. */
export interface ExtensionManifest {
  id: string;
  nombre: string;
  version: string;
  descripcion: string;
  autor: string;
  icono?: string;
  permisos: string[];
  ajustes: ExtensionSettingDefinition[];
  zonas: { nombre: string; descripcion: string }[];
  paginas: { nombre: string; titulo: string; menu: boolean }[];
}

export interface InstalledExtension {
  id: string;
  key: string;
  name: string;
  version: string;
  manifest: ExtensionManifest;
  files: { path: string; size: number }[];
  settings: Record<string, ExtensionSettingValue>;
  enabled: boolean;
  /** Datos guardados: entradas de la comunidad, de miembros y caracteres. */
  data: { community: number; members: number; chars: number };
  installedAt: string;
  installedByName: string | null;
  updatedAt: string;
  updatedByName: string | null;
}

export interface ExtensionPackage {
  format: 'goblins-extension';
  version: 1;
  files: { path: string; content: string }[];
}

/** POST /extensions/check: qué es un paquete y qué cambia respecto a lo instalado. */
export interface ExtensionPackageCheck {
  manifest: ExtensionManifest;
  files: { path: string; size: number }[];
  installed: { version: string; permissions: string[]; enabled: boolean } | null;
  newPermissions: string[];
  versionChange: number | null;
}

/** Una extensión activa, tal como la cargan las páginas del foro (GET /extensions/active). */
export interface ActiveExtension {
  key: string;
  name: string;
  version: string;
  permissions: string[];
  settings: Record<string, ExtensionSettingValue>;
  scripts: { path: string; code: string }[];
  css: string;
  html: Record<string, string>;
  /** Con datos.comunidad: si quien mira puede escribirlos. */
  canWriteData: boolean;
  /** Páginas propias (/x/<id>/<nombre>). */
  pages: { nombre: string; titulo: string; menu: boolean; html: string }[];
}

export function permissionLabel(key: string): string {
  return PERMISSIONS.find((permission) => permission.key === key)?.label ?? key;
}

// ---------- Cuenta y perfil ----------

/** Mi cuenta (GET /account). El email solo lo ve su dueño. */
export interface Account {
  id: string;
  displayName: string;
  avatarUrl: string;
  bio: string;
  signature: string;
  createdAt: string;
  email: string;
}

export interface ProfileCommunity {
  id: string;
  slug: string;
  name: string;
  host: string | null;
}

/** Perfil público de un miembro (GET /users/:id), visible solo dentro de una comunidad. */
export interface PublicProfile {
  id: string;
  displayName: string;
  avatarUrl: string;
  bio: string;
  signature: string;
  role: 'admin' | 'member';
  joinedAt: string;
  /** Número de miembro en la comunidad: la dirección corta del perfil es /u<número>. */
  memberNumber: number;
  isSelf: boolean;
  stats: { topics: number; posts: number };
  communities: { created: ProfileCommunity[]; memberOf: ProfileCommunity[] };
  /** Rango en la comunidad (solo con los puntos activos y si alcanza alguno). */
  rank?: string;
  /** Secciones que quien mira puede ver, en orden (lo de las demás no llega). */
  sections: ProfileSectionView[];
}

export interface UserTopic extends Topic {
  forumName: string;
}

export interface UserPost {
  id: string;
  topicId: string;
  topicTitle: string;
  forumId: string;
  createdAt: string;
  excerpt: string;
}

/** Búsqueda (GET /search): qué se busca y cómo se ordena. */
export type SearchKind = 'mensajes' | 'temas' | 'titulos';
export type SearchOrder = 'relevancia' | 'recientes';

/**
 * Los extractos y títulos resaltados traen las coincidencias entre los caracteres \u0002 y \u0003
 * (ver lib/searchMarks.ts): hay que escapar el texto y cambiarlos por <mark>.
 */
export interface SearchPostHit {
  id: string;
  topicId: string;
  topicTitle: string;
  forumId: string;
  forumName: string;
  authorId: string | null;
  authorName: string | null;
  characterId: string | null;
  characterName: string | null;
  createdAt: string;
  excerpt: string;
}

export interface SearchTopicHit extends Topic {
  forumName: string;
  titleHighlight: string;
  matchPostId: string | null;
  excerpt: string;
}

export type SearchResult =
  | { kind: 'mensajes'; total: number; posts: SearchPostHit[]; emptyQuery: boolean }
  | { kind: 'temas' | 'titulos'; total: number; topics: SearchTopicHit[]; emptyQuery: boolean };

let csrfToken: string | undefined;

export function setCsrfToken(token: string | undefined): void {
  csrfToken = token;
}

interface ErrorBody {
  message?: unknown;
  errors?: unknown;
}

function messageFrom(body: unknown, status: number): string {
  if (body && typeof body === 'object') {
    const { message, errors } = body as ErrorBody;
    if (Array.isArray(errors) && errors.length > 0) {
      const details = errors
        .map((item) => (item && typeof item === 'object' ? (item as { message?: unknown }).message : undefined))
        .filter((text): text is string => typeof text === 'string');
      if (details.length > 0) return details.join(' · ');
    }
    if (typeof message === 'string') return message;
  }
  return `Error inesperado (HTTP ${status})`;
}

const CSRF_REJECTED = 'Token CSRF no válido';

/**
 * Si el servidor rechaza el token CSRF (la sesión cambió en otra pestaña, se volvió a entrar con
 * otra cuenta…), se pide el de la sesión actual. Devuelve si se pudo renovar.
 */
async function renewCsrfToken(): Promise<boolean> {
  try {
    const response = await fetch('/api/v1/auth/me', { headers: { accept: 'application/json' }, credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok) return false;
    const body = (await response.json()) as { csrfToken?: unknown };
    if (typeof body.csrfToken !== 'string') return false;
    csrfToken = body.csrfToken;
    return true;
  } catch {
    return false;
  }
}

export async function api<T = unknown>(
  path: string,
  options: { method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'; body?: unknown } = {},
  retried = false,
): Promise<ApiResult<T>> {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = { accept: 'application/json' };
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET' && csrfToken) headers['x-csrf-token'] = csrfToken;

  let response: Response;
  try {
    response = await fetch(`/api/v1${path}`, {
      method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      credentials: 'same-origin',
      cache: 'no-store',
    });
  } catch {
    return { ok: false, status: 0, message: 'No se pudo conectar con el servidor' };
  }

  const text = await response.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    body = undefined;
  }
  if (!response.ok) {
    const message = messageFrom(body, response.status);
    // Token caducado o de otra sesión: se renueva y se repite la petición una sola vez.
    if (response.status === 403 && message === CSRF_REJECTED && method !== 'GET' && !retried && (await renewCsrfToken())) {
      return api<T>(path, options, true);
    }
    const code = body && typeof body === 'object' && typeof (body as { code?: unknown }).code === 'string' ? (body as { code: string }).code : undefined;
    return { ok: false, status: response.status, message, ...(code ? { code } : {}) };
  }
  return { ok: true, status: response.status, data: body as T };
}

// ---------- Biblioteca comunitaria ----------

export type LibraryKind = 'tema' | 'plantillas' | 'iconos' | 'extension';
export type LibraryStatus = 'activo' | 'retirado' | 'bloqueado';

export const LIBRARY_KIND_LABELS: Record<LibraryKind, string> = { tema: 'Tema', plantillas: 'Plantillas', iconos: 'Iconos', extension: 'Extensión' };

export const LIBRARY_LICENSES = [
  'CC0 1.0',
  'CC BY 4.0',
  'CC BY-SA 4.0',
  'CC BY-NC 4.0',
  'MIT',
  'Apache-2.0',
  'GPL-3.0',
  'Otra (ver descripción)',
] as const;

export interface LibraryResource {
  id: string;
  kind: LibraryKind;
  name: string;
  summary: string;
  description: string;
  tags: string[];
  license: string;
  previewUrls: string[];
  authorUserId: string | null;
  authorName: string | null;
  originCommunityId: string | null;
  originCommunityName: string | null;
  extensionKey: string | null;
  status: LibraryStatus;
  featured: boolean;
  installCount: number;
  latestVersion: number;
  latestLabel: string | null;
  pendingVersions: number;
  openReports: number;
  createdAt: string;
  updatedAt: string;
}

export interface LibraryEntry extends LibraryResource {
  installedVersion: number | null;
  mine: boolean;
}

export interface LibraryVersionSummary {
  id: string;
  resourceId: string;
  number: number;
  label: string;
  changelog: string;
  size: number;
  fileCount: number;
  hasScripts: boolean;
  reviewStatus: 'aprobada' | 'pendiente' | 'rechazada';
  reviewNote: string;
  reviewedAt: string | null;
  publishedByName: string | null;
  createdAt: string;
}

export interface LibraryInstall {
  id: string;
  resourceId: string;
  resourceName: string;
  kind: LibraryKind;
  resourceStatus: LibraryStatus;
  versionNumber: number;
  versionLabel: string | null;
  latestVersion: number;
  latestLabel: string | null;
  environmentId: string | null;
  environmentName: string | null;
  extensionKey: string | null;
  installedByName: string | null;
  installedAt: string;
  updatedAt: string;
  hasUpdate?: boolean;
}

export interface LibraryDetail {
  resource: LibraryEntry;
  versions: LibraryVersionSummary[];
  paths: string[];
  install: LibraryInstall | null;
  canInstall: boolean;
}

export interface LibraryUpdateCheck {
  from: { number: number; label: string | null };
  to: { number: number; label: string | null };
  changes: { number: number; label: string; changelog: string; createdAt: string }[];
  modified: string[];
  newPermissions: string[];
  target: string | null;
}

export interface LibraryInstallOutcome {
  install: LibraryInstall;
  files?: { created: number; updated: number; unchanged: number; errors: { path: string; message: string }[] };
  disabledForReview?: string[];
  environmentId?: string | null;
}

/** Qué cambia entre dos versiones de un recurso de la biblioteca. */
export interface LibraryVersionDiff {
  from: { number: number; label: string } | null;
  to: { number: number; label: string };
  files: {
    path: string;
    status: 'nuevo' | 'borrado' | 'cambiado';
    before: string | null;
    after: string | null;
    added: number;
    removed: number;
  }[];
  unchanged: number;
}

export interface LibraryPendingVersion extends LibraryVersionSummary {
  resourceName: string;
  resourceKind: LibraryKind;
  authorName: string | null;
  paths: string[];
}

export interface LibraryReport {
  id: string;
  resourceId: string;
  resourceName: string;
  resourceStatus: LibraryStatus;
  reporterName: string | null;
  communityName: string | null;
  reason: string;
  status: 'abierto' | 'cerrado';
  closedAt: string | null;
  createdAt: string;
}
