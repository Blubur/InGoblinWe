import type { Pool } from 'pg';

type Queryable = Pick<Pool, 'query'>;

const UNIQUE_VIOLATION = '23505';

export type ProfileFieldKind = 'short_text' | 'long_text' | 'select' | 'number' | 'url' | 'icon_link';
export type ProfileFieldTarget = 'account' | 'character';

export interface ProfileField {
  id: string;
  name: string;
  kind: ProfileFieldKind;
  appliesTo: ProfileFieldTarget;
  options: string[];
  icon: string;
  showInMiniprofile: boolean;
  position: number;
  /** Sección del perfil donde va (solo campos de la cuenta); null: la primera sección de campos. */
  sectionId: string | null;
}

export interface ProfileFieldInput {
  name: string;
  kind: ProfileFieldKind;
  appliesTo: ProfileFieldTarget;
  options?: string[];
  icon?: string;
  showInMiniprofile?: boolean;
  position?: number;
  sectionId?: string | null;
}

/** Valor de un campo para una cuenta o un personaje. */
export interface ProfileFieldValue {
  fieldId: string;
  value: string;
}

const COLUMNS = `id, name, kind, applies_to AS "appliesTo", options, icon, show_in_miniprofile AS "showInMiniprofile", position,
  section_id AS "sectionId"`;

export type SaveFieldResult = { ok: true; field: ProfileField } | { ok: false; reason: 'duplicate' | 'not_found' | 'bad_section' };

const FOREIGN_KEY_VIOLATION = '23503';

function isBadSection(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: string }).code === FOREIGN_KEY_VIOLATION;
}

function isUnique(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: string }).code === UNIQUE_VIOLATION;
}

export async function listProfileFields(db: Queryable, communityId: string): Promise<ProfileField[]> {
  const result = await db.query<ProfileField>(
    `SELECT ${COLUMNS} FROM profile_fields WHERE community_id = $1 ORDER BY applies_to, position, lower(name), id`,
    [communityId],
  );
  return result.rows;
}

export async function createProfileField(db: Queryable, communityId: string, input: ProfileFieldInput): Promise<SaveFieldResult> {
  try {
    const result = await db.query<ProfileField>(
      `INSERT INTO profile_fields (community_id, name, kind, applies_to, options, icon, show_in_miniprofile, position, section_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING ${COLUMNS}`,
      [
        communityId,
        input.name,
        input.kind,
        input.appliesTo,
        input.options ?? [],
        input.icon ?? '',
        input.showInMiniprofile ?? true,
        input.position ?? 0,
        input.appliesTo === 'account' ? (input.sectionId ?? null) : null,
      ],
    );
    return { ok: true, field: result.rows[0]! };
  } catch (error) {
    if (isUnique(error)) return { ok: false, reason: 'duplicate' };
    if (isBadSection(error)) return { ok: false, reason: 'bad_section' };
    throw error;
  }
}

/** Cambia nombre, opciones, icono, visibilidad y posición (el tipo y a quién se aplica no cambian). */
export async function updateProfileField(
  db: Queryable,
  communityId: string,
  id: string,
  changes: { name?: string; options?: string[]; icon?: string; showInMiniprofile?: boolean; position?: number; sectionId?: string | null },
): Promise<SaveFieldResult> {
  try {
    // La sección solo se cambia si viene (null la quita); los campos de personaje no tienen.
    const result = await db.query<ProfileField>(
      `UPDATE profile_fields
          SET name = COALESCE($3, name), options = COALESCE($4, options), icon = COALESCE($5, icon),
              show_in_miniprofile = COALESCE($6, show_in_miniprofile), position = COALESCE($7, position),
              section_id = CASE WHEN $8::boolean AND applies_to = 'account' THEN $9::uuid ELSE section_id END
        WHERE community_id = $1 AND id = $2 RETURNING ${COLUMNS}`,
      [
        communityId,
        id,
        changes.name ?? null,
        changes.options ?? null,
        changes.icon ?? null,
        changes.showInMiniprofile ?? null,
        changes.position ?? null,
        changes.sectionId !== undefined,
        changes.sectionId ?? null,
      ],
    );
    return result.rows[0] ? { ok: true, field: result.rows[0] } : { ok: false, reason: 'not_found' };
  } catch (error) {
    if (isUnique(error)) return { ok: false, reason: 'duplicate' };
    if (isBadSection(error)) return { ok: false, reason: 'bad_section' };
    throw error;
  }
}

/** Borra un campo y todos sus valores. */
export async function deleteProfileField(db: Queryable, communityId: string, id: string): Promise<boolean> {
  const result = await db.query(`DELETE FROM profile_fields WHERE community_id = $1 AND id = $2`, [communityId, id]);
  return (result.rowCount ?? 0) > 0;
}

/**
 * Guarda los valores de una cuenta o un personaje (owner): cada valor sustituye al anterior; un
 * valor vacío borra el que hubiera.
 */
export async function setProfileFieldValues(
  db: Queryable,
  communityId: string,
  owner: { userId: string } | { characterId: string },
  values: ProfileFieldValue[],
): Promise<void> {
  const userId = 'userId' in owner ? owner.userId : null;
  const characterId = 'characterId' in owner ? owner.characterId : null;
  for (const { fieldId, value } of values) {
    await db.query(
      `DELETE FROM profile_field_values
        WHERE community_id = $1 AND field_id = $2
          AND user_id IS NOT DISTINCT FROM $3::uuid AND character_id IS NOT DISTINCT FROM $4::uuid`,
      [communityId, fieldId, userId, characterId],
    );
    if (value !== '') {
      await db.query(
        `INSERT INTO profile_field_values (community_id, field_id, user_id, character_id, value) VALUES ($1, $2, $3, $4, $5)`,
        [communityId, fieldId, userId, characterId, value],
      );
    }
  }
}

/** Valores de varias cuentas y personajes a la vez (para los miniperfiles de una página). */
export async function listProfileFieldValues(
  db: Queryable,
  communityId: string,
  owners: { userIds: string[]; characterIds: string[] },
): Promise<{ userId: string | null; characterId: string | null; fieldId: string; value: string }[]> {
  if (owners.userIds.length === 0 && owners.characterIds.length === 0) return [];
  const result = await db.query<{ userId: string | null; characterId: string | null; fieldId: string; value: string }>(
    `SELECT user_id AS "userId", character_id AS "characterId", field_id AS "fieldId", value
       FROM profile_field_values
      WHERE community_id = $1 AND (user_id = ANY($2::uuid[]) OR character_id = ANY($3::uuid[]))`,
    [communityId, owners.userIds, owners.characterIds],
  );
  return result.rows;
}
