import { z } from 'zod';
import { COMMUNITY_ONLY_PERMISSIONS, PERMISSIONS } from '@goblins/database';

// Los límites coinciden con los CHECK de las migraciones 0006 y 0007.

export const idSchema = z.uuid({ message: 'Identificador no válido' });

const name = z.string().trim().min(1, 'El nombre es obligatorio').max(100, 'Máximo 100 caracteres');
const position = z.number().int('La posición debe ser un entero').min(-100_000).max(100_000);

function atLeastOne(value: object): boolean {
  return Object.values(value).some((field) => field !== undefined);
}
const NOTHING_TO_CHANGE = 'No hay nada que cambiar';

export const createCategorySchema = z.object({
  name,
  position: position.optional(),
});

export const updateCategorySchema = z
  .object({
    name: name.optional(),
    position: position.optional(),
  })
  .refine(atLeastOne, NOTHING_TO_CHANGE);

export const createForumSchema = z.object({
  categoryId: idSchema,
  /** Si se indica, se crea un subforo de ese foro (en su misma categoría). */
  parentForumId: idSchema.optional(),
  name,
  description: z.string().trim().max(500, 'Máximo 500 caracteres').optional(),
  position: position.optional(),
});

export const updateForumSchema = z
  .object({
    name: name.optional(),
    description: z.string().trim().max(500, 'Máximo 500 caracteres').optional(),
    position: position.optional(),
    isLocked: z.boolean('isLocked debe ser verdadero o falso').optional(),
  })
  .refine(atLeastOne, NOTHING_TO_CHANGE);

const topicTitle = z.string().trim().min(1, 'El título es obligatorio').max(200, 'Máximo 200 caracteres');

/** HTML del mensaje tal como llega del editor; el servidor lo limpia antes de guardarlo (post-html.ts). */
const postBody = z.string().trim().min(1, 'El mensaje es obligatorio').max(100_000, 'Máximo 100.000 caracteres');

export const createTopicSchema = z.object({
  title: topicTitle,
  body: postBody,
});

export const createPostSchema = z.object({
  body: postBody,
});

/**
 * Cambiar un tema: el título (su autor mientras esté abierto, moderadores y administradores) y
 * fijar/cerrar (moderadores con forum.lock y administradores).
 */
export const updateTopicSchema = z
  .object({
    title: topicTitle.optional(),
    isPinned: z.boolean('isPinned debe ser verdadero o falso').optional(),
    isLocked: z.boolean('isLocked debe ser verdadero o falso').optional(),
  })
  .refine(atLeastOne, NOTHING_TO_CHANGE);

/** Editar un mensaje: mismas reglas que al escribirlo. */
export const updatePostSchema = createPostSchema;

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

/** Paginación por query string (?limit=20&offset=40): llega como texto, así que se convierte. */
export const pageSchema = z.object({
  limit: z.coerce.number().int().min(1, 'limit debe ser al menos 1').max(100, 'limit admite como máximo 100').optional(),
  offset: z.coerce.number().int().min(0, 'offset no puede ser negativo').max(1_000_000).optional(),
});

// ---------- Grupos, reglas de permiso y acceso ----------

export const createGroupSchema = z.object({
  name,
  description: z.string().trim().max(500, 'Máximo 500 caracteres').optional(),
});

export const updateGroupSchema = z
  .object({
    name: name.optional(),
    description: z.string().trim().max(500, 'Máximo 500 caracteres').optional(),
  })
  .refine(atLeastOne, NOTHING_TO_CHANGE);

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
export type CreatePostInput = z.infer<typeof createPostSchema>;
export type UpdatePostInput = z.infer<typeof updatePostSchema>;
export type CreateGroupInput = z.infer<typeof createGroupSchema>;
export type UpdateGroupInput = z.infer<typeof updateGroupSchema>;
export type AccessInput = z.infer<typeof accessSchema>;
export type RuleBody = z.infer<typeof ruleSchema>;
export type PageInput = z.infer<typeof pageSchema>;
