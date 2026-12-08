import type { Pool } from 'pg';

type Queryable = Pick<Pool, 'query'>;

/**
 * Secciones del perfil de una comunidad (migración 0045): las decide su administrador. La
 * persona dueña del perfil y los administradores ven siempre todas; el resto, según visibility.
 */
export const PROFILE_SECTION_KINDS = ['bio', 'signature', 'fields', 'stats', 'economy', 'communities', 'recent', 'characters', 'text'] as const;
export type ProfileSectionKind = (typeof PROFILE_SECTION_KINDS)[number];

/** Tipos que pueden repetirse (los demás, como mucho una vez por comunidad). */
export const REPEATABLE_SECTION_KINDS: readonly ProfileSectionKind[] = ['fields', 'text'];

export const PROFILE_VISIBILITIES = ['members', 'moderation', 'owner', 'groups'] as const;
export type ProfileVisibility = (typeof PROFILE_VISIBILITIES)[number];

export interface ProfileSectionSettings {
  /** recent: cuántos temas y mensajes (1-20). */
  limit?: number;
  /** recent: qué se muestra. */
  show?: 'both' | 'topics' | 'posts';
  /** text: texto de ayuda para quien la rellena. */
  placeholder?: string;
}

export interface ProfileSection {
  id: string;
  kind: ProfileSectionKind;
  title: string;
  position: number;
  visibility: ProfileVisibility;
  /** Solo con visibility = groups: los grupos que la ven. */
  groupIds: string[];
  settings: ProfileSectionSettings;
}

export interface ProfileSectionInput {
  kind: ProfileSectionKind;
  title: string;
  visibility?: ProfileVisibility;
  groupIds?: string[];
  settings?: ProfileSectionSettings;
  position?: number;
}

export type ProfileSectionChanges = Partial<Pick<ProfileSection, 'title' | 'visibility' | 'groupIds' | 'settings' | 'position'>>;

export type SaveSectionResult = { ok: true; section: ProfileSection } | { ok: false; reason: 'duplicate' | 'not_found' };

const COLUMNS = `id, kind, title, position, visibility, group_ids AS "groupIds", settings`;

function isUnique(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: string }).code === '23505';
}

export async function listProfileSections(db: Queryable, communityId: string): Promise<ProfileSection[]> {
  const result = await db.query<ProfileSection>(
    `SELECT ${COLUMNS} FROM profile_sections WHERE community_id = $1 ORDER BY position, created_at, id`,
    [communityId],
  );
  return result.rows;
}

export async function findProfileSection(db: Queryable, communityId: string, id: string): Promise<ProfileSection | null> {
  const result = await db.query<ProfileSection>(`SELECT ${COLUMNS} FROM profile_sections WHERE community_id = $1 AND id = $2`, [
    communityId,
    id,
  ]);
  return result.rows[0] ?? null;
}

/** Crea una sección (al final si no se da posición). duplicate: ese tipo ya existe y no se repite. */
export async function createProfileSection(db: Queryable, communityId: string, input: ProfileSectionInput): Promise<SaveSectionResult> {
  try {
    const result = await db.query<ProfileSection>(
      `INSERT INTO profile_sections (community_id, kind, title, visibility, group_ids, settings, position)
       VALUES ($1, $2, $3, $4, $5, $6,
               COALESCE($7, (SELECT COALESCE(max(position) + 1, 0) FROM profile_sections WHERE community_id = $1)))
       RETURNING ${COLUMNS}`,
      [
        communityId,
        input.kind,
        input.title,
        input.visibility ?? 'members',
        input.visibility === 'groups' ? (input.groupIds ?? []) : [],
        input.settings ?? {},
        input.position ?? null,
      ],
    );
    return { ok: true, section: result.rows[0]! };
  } catch (error) {
    if (isUnique(error)) return { ok: false, reason: 'duplicate' };
    throw error;
  }
}

/** Cambia título, visibilidad, grupos, ajustes o posición. Fuera de groups, los grupos se vacían. */
export async function updateProfileSection(
  db: Queryable,
  communityId: string,
  id: string,
  changes: ProfileSectionChanges,
): Promise<ProfileSection | null> {
  const result = await db.query<ProfileSection>(
    `UPDATE profile_sections
        SET title = COALESCE($3, title),
            visibility = COALESCE($4, visibility),
            group_ids = CASE WHEN COALESCE($4, visibility) = 'groups' THEN COALESCE($5, group_ids) ELSE '{}' END,
            settings = COALESCE($6, settings),
            position = COALESCE($7, position)
      WHERE community_id = $1 AND id = $2 RETURNING ${COLUMNS}`,
    [
      communityId,
      id,
      changes.title ?? null,
      changes.visibility ?? null,
      changes.groupIds ?? null,
      changes.settings ?? null,
      changes.position ?? null,
    ],
  );
  return result.rows[0] ?? null;
}

/** Borra una sección (sus textos se borran; sus campos pasan a la primera sección de campos). */
export async function deleteProfileSection(db: Queryable, communityId: string, id: string): Promise<boolean> {
  const result = await db.query(`DELETE FROM profile_sections WHERE community_id = $1 AND id = $2`, [communityId, id]);
  return (result.rowCount ?? 0) > 0;
}

/** Pone las secciones en el orden de ids (las que no estén, detrás, en su orden). */
export async function reorderProfileSections(db: Queryable, communityId: string, ids: string[]): Promise<ProfileSection[]> {
  await db.query(
    `WITH wanted AS (SELECT id, ord FROM unnest($2::uuid[]) WITH ORDINALITY AS t(id, ord)),
          ranked AS (
            SELECT s.id, row_number() OVER (ORDER BY w.ord NULLS LAST, s.position, s.created_at, s.id) - 1 AS pos
              FROM profile_sections s LEFT JOIN wanted w ON w.id = s.id
             WHERE s.community_id = $1)
     UPDATE profile_sections s SET position = ranked.pos FROM ranked WHERE s.id = ranked.id AND s.position <> ranked.pos`,
    [communityId, ids],
  );
  return listProfileSections(db, communityId);
}

/** Lo que una persona ha escrito en las secciones de texto libre: id de sección → HTML. */
export async function listProfileSectionTexts(db: Queryable, communityId: string, userId: string): Promise<Map<string, string>> {
  const result = await db.query<{ sectionId: string; body: string }>(
    `SELECT section_id AS "sectionId", body FROM profile_section_texts WHERE community_id = $1 AND user_id = $2`,
    [communityId, userId],
  );
  return new Map(result.rows.map((row) => [row.sectionId, row.body]));
}

/** Guarda el texto de una persona en una sección (vacío: lo borra). */
export async function setProfileSectionText(db: Queryable, communityId: string, sectionId: string, userId: string, body: string): Promise<void> {
  if (body === '') {
    await db.query(`DELETE FROM profile_section_texts WHERE community_id = $1 AND section_id = $2 AND user_id = $3`, [
      communityId,
      sectionId,
      userId,
    ]);
    return;
  }
  await db.query(
    `INSERT INTO profile_section_texts (community_id, section_id, user_id, body) VALUES ($1, $2, $3, $4)
     ON CONFLICT (section_id, user_id) DO UPDATE SET body = EXCLUDED.body, updated_at = now()`,
    [communityId, sectionId, userId, body],
  );
}

/** Los grupos de la comunidad en los que está una persona ahora (añadida sin caducar o automática). */
export async function listUserGroupIds(db: Queryable, communityId: string, userId: string): Promise<string[]> {
  const result = await db.query<{ id: string }>(
    `SELECT id FROM groups WHERE community_id = $1 AND goblins_in_group($1, id, $2)`,
    [communityId, userId],
  );
  return result.rows.map((row) => row.id);
}
