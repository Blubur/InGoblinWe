import { z } from 'zod';
import { COMMUNITY_ONLY_PERMISSIONS, PERMISSIONS, PROFILE_SECTION_KINDS, PROFILE_VISIBILITIES } from '@goblins/database';
import { avatarUrl } from '../account/schemas';

// Los límites coinciden con los CHECK de las migraciones 0006 y 0007.

export const idSchema = z.uuid({ message: 'Identificador no válido' });

/** Lista de ids separados por comas («a,b,c»), como mucho 200. */
const idList = z
  .string()
  .optional()
  .transform((value) => (value ? [...new Set(value.split(',').filter(Boolean))] : []))
  .pipe(z.array(idSchema).max(200, 'Como mucho 200 ids'));

/** GET /short-ids?usuarios=…&personajes=… */
export const shortIdsQuery = z.object({ usuarios: idList, personajes: idList });

/** Un miembro por su id o por su número en la comunidad («23», de la dirección /u23). */
export const memberRefSchema = z.union([idSchema, z.string().regex(/^[1-9][0-9]{0,8}$/)], { message: 'Miembro no válido' });

const name = z.string().trim().min(1, 'El nombre es obligatorio').max(100, 'Máximo 100 caracteres');
const position = z.number().int('La posición debe ser un entero').min(-100_000).max(100_000);

function atLeastOne(value: object): boolean {
  return Object.values(value).some((field) => field !== undefined);
}
const NOTHING_TO_CHANGE = 'No hay nada que cambiar';

/**
 * Icono de una categoría, foro o grupo: nombre de Lucide (o su alias en español) o de un icono
 * propio de icons/. Vacío lo quita. No se comprueba que exista: uno propio puede subirse después.
 */
const icon = z
  .string()
  .trim()
  .toLowerCase()
  .max(64, 'El nombre del icono admite como máximo 64 caracteres')
  .regex(/^[a-z0-9_-]*$/, 'El icono es un nombre: letras sin tildes, números, - y _');

export const createCategorySchema = z.object({
  name,
  position: position.optional(),
  icon: icon.optional(),
});

export const updateCategorySchema = z
  .object({
    name: name.optional(),
    position: position.optional(),
    icon: icon.optional(),
  })
  .refine(atLeastOne, NOTHING_TO_CHANGE);

export const createForumSchema = z.object({
  categoryId: idSchema,
  /** Si se indica, se crea un subforo de ese foro (en su misma categoría). */
  parentForumId: idSchema.optional(),
  name,
  description: z.string().trim().max(500, 'Máximo 500 caracteres').optional(),
  position: position.optional(),
  icon: icon.optional(),
});

export const updateForumSchema = z
  .object({
    name: name.optional(),
    description: z.string().trim().max(500, 'Máximo 500 caracteres').optional(),
    position: position.optional(),
    isLocked: z.boolean('isLocked debe ser verdadero o falso').optional(),
    icon: icon.optional(),
  })
  .refine(atLeastOne, NOTHING_TO_CHANGE);

const topicTitle = z.string().trim().min(1, 'El título es obligatorio').max(200, 'Máximo 200 caracteres');

/** HTML del mensaje tal como llega del editor; el servidor lo limpia antes de guardarlo (post-html.ts). */
const postBody = z.string().trim().min(1, 'El mensaje es obligatorio').max(100_000, 'Máximo 100.000 caracteres');

const prefixColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'El color debe ser #rrggbb');

/** Encuesta al crear un tema: de 2 a 20 opciones, respuesta única o múltiple, cierre opcional en el futuro. */
export const pollSchema = z.object({
  question: z.string().trim().min(1, 'La pregunta es obligatoria').max(300, 'Máximo 300 caracteres'),
  options: z
    .array(z.string().trim().min(1, 'Las opciones no pueden estar vacías').max(200, 'Máximo 200 caracteres por opción'))
    .min(2, 'Pon al menos dos opciones')
    .max(20, 'Como mucho 20 opciones'),
  multiple: z.boolean().default(false),
  closesAt: z.coerce
    .date({ message: 'La fecha de cierre no es válida' })
    .refine((date) => date.getTime() > Date.now(), 'La fecha de cierre debe ser futura')
    .nullable()
    .optional(),
});

/** Tiradas de dados al publicar: la notación (2d6+3…) y para qué. Se tiran en el servidor. */
export const rollsSchema = z
  .array(
    z.object({
      notation: z.string().trim().min(1, 'Escribe la tirada').max(100, 'Máximo 100 caracteres'),
      reason: z.string().trim().max(200, 'Máximo 200 caracteres').default(''),
    }),
  )
  .max(20, 'Como mucho 20 tiradas');

export const createTopicSchema = z.object({
  title: topicTitle,
  body: postBody,
  prefixId: idSchema.optional(),
  poll: pollSchema.optional(),
  /** Escribir como uno de tus personajes. */
  characterId: idSchema.optional(),
  rolls: rollsSchema.optional(),
});

export const voteSchema = z.object({
  optionIds: z.array(idSchema).min(1, 'Elige al menos una opción').max(20),
});

export const createPrefixSchema = z.object({
  name: z.string().trim().min(1, 'El nombre es obligatorio').max(40, 'Máximo 40 caracteres'),
  color: prefixColor.optional(),
  position: position.optional(),
});

export const updatePrefixSchema = z
  .object({
    name: z.string().trim().min(1, 'El nombre es obligatorio').max(40, 'Máximo 40 caracteres').optional(),
    color: prefixColor.optional(),
    position: position.optional(),
  })
  .refine(atLeastOne, NOTHING_TO_CHANGE);

/** Listado de temas: paginación y, opcional, filtrar por prefijo. */
export const topicListSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).max(1_000_000).optional(),
  prefijo: idSchema.optional(),
});

export const createPostSchema = z.object({
  body: postBody,
  characterId: idSchema.optional(),
  rolls: rollsSchema.optional(),
});

/**
 * Cambiar un tema: el título (su autor mientras esté abierto, moderadores y administradores) y
 * fijar/cerrar (moderadores con forum.lock y administradores).
 */
export const updateTopicSchema = z
  .object({
    title: topicTitle.optional(),
    /** null quita el prefijo. */
    prefixId: idSchema.nullable().optional(),
    isPinned: z.boolean('isPinned debe ser verdadero o falso').optional(),
    isLocked: z.boolean('isLocked debe ser verdadero o falso').optional(),
  })
  .refine(atLeastOne, NOTHING_TO_CHANGE);

/** Editar un mensaje: mismas reglas que al escribirlo. */
export const updatePostSchema = z.object({
  body: postBody,
  /** Cambiar el personaje (null: como la propia cuenta). Solo el autor. */
  characterId: idSchema.nullable().optional(),
});

const characterName = z.string().trim().min(1, 'El nombre es obligatorio').max(64, 'Máximo 64 caracteres');

export const createCharacterSchema = z.object({
  name: characterName,
  avatarUrl: avatarUrl.optional(),
  signature: z.string().trim().max(300, 'Máximo 300 caracteres').optional(),
  bio: z.string().trim().max(2000, 'Máximo 2.000 caracteres').optional(),
});

export const updateCharacterSchema = z
  .object({
    name: characterName.optional(),
    avatarUrl: avatarUrl.optional(),
    signature: z.string().trim().max(300, 'Máximo 300 caracteres').optional(),
    bio: z.string().trim().max(2000, 'Máximo 2.000 caracteres').optional(),
  })
  .refine(atLeastOne, NOTHING_TO_CHANGE);

/** Marcar leído hasta un mensaje. */
export const markReadSchema = z.object({ postId: idSchema });

export const subscriptionSchema = z.object({ subscribed: z.boolean('subscribed debe ser verdadero o falso') });

export const moveTopicSchema = z.object({ forumId: idSchema });

export const splitTopicSchema = z.object({
  postIds: z.array(idSchema).min(1, 'Elige al menos un mensaje').max(500, 'Como mucho 500 mensajes a la vez'),
  title: topicTitle,
  forumId: idSchema.optional(),
});

export const mergeTopicSchema = z.object({ targetTopicId: idSchema });

const fieldName = z.string().trim().min(1, 'El nombre es obligatorio').max(60, 'Máximo 60 caracteres');
const fieldOptions = z
  .array(z.string().trim().min(1, 'Las opciones no pueden estar vacías').max(100, 'Máximo 100 caracteres por opción'))
  .max(50, 'Como mucho 50 opciones');

export const createProfileFieldSchema = z
  .object({
    name: fieldName,
    kind: z.enum(['short_text', 'long_text', 'select', 'number', 'url', 'icon_link'], 'Tipo de campo desconocido'),
    appliesTo: z.enum(['account', 'character'], 'appliesTo debe ser account o character'),
    options: fieldOptions.optional(),
    icon: z.string().max(40).optional(),
    showInMiniprofile: z.boolean().optional(),
    position: position.optional(),
    /** Sección del perfil (solo campos de la cuenta); null o sin dar: la primera sección de campos. */
    sectionId: idSchema.nullable().optional(),
  })
  .refine((field) => field.kind !== 'select' || (field.options?.length ?? 0) >= 1, {
    message: 'Una lista necesita al menos una opción',
    path: ['options'],
  });

export const updateProfileFieldSchema = z
  .object({
    name: fieldName.optional(),
    options: fieldOptions.optional(),
    icon: z.string().max(40).optional(),
    showInMiniprofile: z.boolean().optional(),
    position: position.optional(),
    sectionId: idSchema.nullable().optional(),
  })
  .refine(atLeastOne, NOTHING_TO_CHANGE);

// ---------- Secciones del perfil (las decide el administrador) ----------

const sectionTitle = z.string().trim().min(1, 'El título es obligatorio').max(80, 'Máximo 80 caracteres');
const sectionVisibility = z.enum(PROFILE_VISIBILITIES, 'Visibilidad desconocida (members, moderation, owner o groups)');
const sectionGroups = z.array(idSchema).max(50, 'Como mucho 50 grupos');
const sectionSettings = z.object({
  limit: z.number().int('El número debe ser entero').min(1, 'Al menos 1').max(20, 'Como mucho 20').optional(),
  show: z.enum(['both', 'topics', 'posts'], 'show debe ser both, topics o posts').optional(),
  placeholder: z.string().trim().max(200, 'Máximo 200 caracteres').optional(),
});

/** Con visibilidad «grupos» hace falta al menos un grupo. */
const groupsNeeded = (section: { visibility?: string; groupIds?: string[] }) =>
  section.visibility !== 'groups' || section.groupIds === undefined || section.groupIds.length > 0;
const GROUPS_NEEDED = { message: 'Elige al menos un grupo', path: ['groupIds'] };

export const createProfileSectionSchema = z
  .object({
    kind: z.enum(PROFILE_SECTION_KINDS, 'Tipo de sección desconocido'),
    title: sectionTitle,
    visibility: sectionVisibility.optional(),
    groupIds: sectionGroups.optional(),
    settings: sectionSettings.optional(),
  })
  .refine((section) => section.visibility !== 'groups' || (section.groupIds?.length ?? 0) > 0, GROUPS_NEEDED);

export const updateProfileSectionSchema = z
  .object({
    title: sectionTitle.optional(),
    visibility: sectionVisibility.optional(),
    groupIds: sectionGroups.optional(),
    settings: sectionSettings.optional(),
  })
  .refine(atLeastOne, NOTHING_TO_CHANGE)
  .refine(groupsNeeded, GROUPS_NEEDED);

/** Orden de las secciones: sus ids de arriba abajo. */
export const profileSectionOrderSchema = z.object({ ids: z.array(idSchema).max(100) });

/** Lo que escribe cada miembro en una sección de texto libre (HTML; vacío = borrar). */
export const profileSectionTextSchema = z.object({ body: z.string().max(20_000, 'Como mucho 20.000 caracteres') });

/** Valores de campos: { idDelCampo: valor } (vacío = borrar). */
export const fieldValuesSchema = z.object({
  values: z.record(idSchema, z.string().max(10_000, 'Valor demasiado largo')),
});

/** Paginación por query string (?limit=20&offset=40): llega como texto, así que se convierte. */
export const pageSchema = z.object({
  limit: z.coerce.number().int().min(1, 'limit debe ser al menos 1').max(100, 'limit admite como máximo 100').optional(),
  offset: z.coerce.number().int().min(0, 'offset no puede ser negativo').max(1_000_000).optional(),
});

// ---------- Grupos, reglas de permiso y acceso ----------

/** Condiciones de un grupo automático: null las quita (deja de ser automático). */
const autoMinPosts = z
  .number({ message: 'Los mensajes mínimos deben ser un número' })
  .int('Los mensajes mínimos deben ser un número entero')
  .min(0, 'Los mensajes mínimos no pueden ser negativos')
  .max(1_000_000, 'Como mucho 1.000.000 de mensajes')
  .nullable();
const autoMinDays = z
  .number({ message: 'Los días mínimos deben ser un número' })
  .int('Los días mínimos deben ser un número entero')
  .min(0, 'Los días mínimos no pueden ser negativos')
  .max(36_500, 'Como mucho 36.500 días')
  .nullable();

export const createGroupSchema = z.object({
  name,
  description: z.string().trim().max(500, 'Máximo 500 caracteres').optional(),
  icon: icon.optional(),
  autoMinPosts: autoMinPosts.optional(),
  autoMinDays: autoMinDays.optional(),
});

export const updateGroupSchema = z
  .object({
    name: name.optional(),
    description: z.string().trim().max(500, 'Máximo 500 caracteres').optional(),
    icon: icon.optional(),
    autoMinPosts: autoMinPosts.optional(),
    autoMinDays: autoMinDays.optional(),
  })
  .refine(atLeastOne, NOTHING_TO_CHANGE);

/** Añadir a un grupo: expiresAt (fecha ISO futura) lo hace temporal; null o nada, sin caducidad. */
export const addGroupMemberSchema = z
  .object({
    expiresAt: z.iso
      .datetime({ offset: true, message: 'La fecha de caducidad no es válida' })
      .nullable()
      .optional()
      .refine((value) => !value || new Date(value).getTime() > Date.now(), 'La fecha de caducidad tiene que ser futura'),
  })
  .optional()
  .default({});

/** Un secreto tiene que ser privado: lo público lo puede entrar cualquier miembro. */
export const accessSchema = z
  .object({
    access: z.enum(['public', 'private'], 'access debe ser public o private'),
    visibility: z.enum(['visible', 'secret'], 'visibility debe ser visible o secret'),
  })
  .refine((value) => value.visibility === 'visible' || value.access === 'private', {
    message: 'Lo secreto tiene que ser privado',
    path: ['visibility'],
  });

export const ruleSchema = z
  .object({
    groupId: idSchema.optional(),
    userId: idSchema.optional(),
    categoryId: idSchema.optional(),
    forumId: idSchema.optional(),
    topicId: idSchema.optional(),
    permission: z.enum(PERMISSIONS, 'Permiso desconocido'),
    allowed: z.boolean('allowed debe ser verdadero o falso'),
  })
  .refine((rule) => (rule.groupId !== undefined) !== (rule.userId !== undefined), {
    message: 'Indica un grupo o un usuario, no ambos',
    path: ['groupId'],
  })
  .refine((rule) => [rule.categoryId, rule.forumId, rule.topicId].filter((id) => id !== undefined).length <= 1, {
    message: 'Indica como mucho una categoría, un foro o un tema',
    path: ['categoryId'],
  })
  .refine(
    (rule) =>
      !(COMMUNITY_ONLY_PERMISSIONS as ReadonlySet<string>).has(rule.permission) ||
      (rule.categoryId === undefined && rule.forumId === undefined && rule.topicId === undefined),
    { message: 'Este permiso solo se concede para toda la comunidad', path: ['permission'] },
  );

export type CreateCategoryInput = z.infer<typeof createCategorySchema>;
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;
export type CreateForumInput = z.infer<typeof createForumSchema>;
export type UpdateForumInput = z.infer<typeof updateForumSchema>;
export type CreateTopicInput = z.infer<typeof createTopicSchema>;
export type UpdateTopicInput = z.infer<typeof updateTopicSchema>;
export type PollInput = z.infer<typeof pollSchema>;
export type CreatePostInput = z.infer<typeof createPostSchema>;
export type UpdatePostInput = z.infer<typeof updatePostSchema>;
export type CreateGroupInput = z.infer<typeof createGroupSchema>;
export type UpdateGroupInput = z.infer<typeof updateGroupSchema>;
export type AccessInput = z.infer<typeof accessSchema>;
export type RuleBody = z.infer<typeof ruleSchema>;
export type PageInput = z.infer<typeof pageSchema>;

// ---------- Mensajes privados ----------
// Límites como en la migración 0018: asunto de 1 a 200 caracteres, de 2 a 20 participantes.

const participantIds = z
  .array(idSchema)
  .min(1, 'Elige al menos a una persona')
  .max(19, 'Como mucho 19 personas además de ti');

export const createConversationSchema = z.object({
  subject: z.string().trim().min(1, 'El asunto es obligatorio').max(200, 'Máximo 200 caracteres'),
  participantIds,
  body: postBody,
});

export const privateMessageSchema = z.object({ body: postBody });

export const addParticipantsSchema = z.object({ userIds: participantIds });

export type CreateConversationInput = z.infer<typeof createConversationSchema>;
