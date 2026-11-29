import type { Pool } from 'pg';
import { withTransaction } from './transaction';

type Queryable = Pick<Pool, 'query'>;

function pgCode(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null ? (error as { code?: string }).code : undefined;
}
const FOREIGN_KEY_VIOLATION = '23503';
const UNIQUE_VIOLATION = '23505';

export interface Group {
  id: string;
  communityId: string;
  name: string;
  description: string;
  memberCount: number;
  createdAt: Date;
}

const GROUP_COLUMNS = `g.id, g.community_id AS "communityId", g.name, g.description, g.created_at AS "createdAt",
  (SELECT count(*)::int FROM group_members m WHERE m.community_id = g.community_id AND m.group_id = g.id) AS "memberCount"`;

export type CreateGroupResult = { ok: true; group: Group } | { ok: false; reason: 'name_taken' };

export async function createGroup(
  db: Queryable,
  communityId: string,
  input: { name: string; description?: string },
): Promise<CreateGroupResult> {
  try {
    const result = await db.query<Group>(
      `WITH inserted AS (
         INSERT INTO groups (community_id, name, description) VALUES ($1, $2, $3) RETURNING *
       ) SELECT ${GROUP_COLUMNS} FROM inserted g`,
      [communityId, input.name, input.description ?? ''],
    );
    return { ok: true, group: result.rows[0]! };
  } catch (error) {
    if (pgCode(error) === UNIQUE_VIOLATION) return { ok: false, reason: 'name_taken' };
    throw error;
  }
}

export async function listGroups(db: Queryable, communityId: string): Promise<Group[]> {
  const result = await db.query<Group>(
    `SELECT ${GROUP_COLUMNS} FROM groups g WHERE g.community_id = $1 ORDER BY lower(g.name), g.id`,
    [communityId],
  );
  return result.rows;
}

export type UpdateGroupResult = { ok: true; group: Group } | { ok: false; reason: 'not_found' | 'name_taken' };

export async function updateGroup(
  db: Queryable,
  communityId: string,
  groupId: string,
  changes: { name?: string; description?: string },
): Promise<UpdateGroupResult> {
  try {
    const result = await db.query<Group>(
      `WITH updated AS (
         UPDATE groups SET name = COALESCE($3, name), description = COALESCE($4, description)
          WHERE community_id = $1 AND id = $2 RETURNING *
       ) SELECT ${GROUP_COLUMNS} FROM updated g`,
      [communityId, groupId, changes.name ?? null, changes.description ?? null],
    );
    const group = result.rows[0];
    return group ? { ok: true, group } : { ok: false, reason: 'not_found' };
  } catch (error) {
    if (pgCode(error) === UNIQUE_VIOLATION) return { ok: false, reason: 'name_taken' };
    throw error;
  }
}

/** Borra el grupo; sus miembros y sus reglas desaparecen con él. */
export async function deleteGroup(db: Queryable, communityId: string, groupId: string): Promise<boolean> {
  const result = await db.query(`DELETE FROM groups WHERE community_id = $1 AND id = $2`, [communityId, groupId]);
  return (result.rowCount ?? 0) > 0;
}

export interface GroupMember {
  userId: string;
  displayName: string;
  createdAt: Date;
}

export async function listGroupMembers(
  db: Queryable,
  communityId: string,
  groupId: string,
): Promise<GroupMember[] | null> {
  const group = await db.query(`SELECT 1 FROM groups WHERE community_id = $1 AND id = $2`, [communityId, groupId]);
  if (group.rowCount === 0) return null;
  const result = await db.query<GroupMember>(
    `SELECT m.user_id AS "userId", u.display_name AS "displayName", m.created_at AS "createdAt"
       FROM group_members m JOIN users u ON u.id = m.user_id
      WHERE m.community_id = $1 AND m.group_id = $2
      ORDER BY lower(u.display_name), m.user_id`,
    [communityId, groupId],
  );
  return result.rows;
}

export type AddGroupMemberResult = 'added' | 'already_member' | 'invalid_reference';

/** El usuario debe ser miembro de la comunidad y el grupo de esa comunidad. */
export async function addGroupMember(
  db: Queryable,
  communityId: string,
  groupId: string,
  userId: string,
): Promise<AddGroupMemberResult> {
  try {
    const result = await db.query(
      `INSERT INTO group_members (community_id, group_id, user_id) VALUES ($1, $2, $3)
       ON CONFLICT DO NOTHING`,
      [communityId, groupId, userId],
    );
    return (result.rowCount ?? 0) > 0 ? 'added' : 'already_member';
  } catch (error) {
    if (pgCode(error) === FOREIGN_KEY_VIOLATION) return 'invalid_reference';
    throw error;
  }
}

export async function removeGroupMember(
  db: Queryable,
  communityId: string,
  groupId: string,
  userId: string,
): Promise<boolean> {
  const result = await db.query(
    `DELETE FROM group_members WHERE community_id = $1 AND group_id = $2 AND user_id = $3`,
    [communityId, groupId, userId],
  );
  return (result.rowCount ?? 0) > 0;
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

export interface RuleInput {
  groupId?: string;
  userId?: string;
  categoryId?: string;
  forumId?: string;
  topicId?: string;
  permission: string;
  allowed: boolean;
}

const RULE_COLUMNS = `id, group_id AS "groupId", user_id AS "userId", category_id AS "categoryId",
  forum_id AS "forumId", topic_id AS "topicId", permission, allowed`;

export type SetRuleResult = { ok: true; rule: PermissionRule } | { ok: false; reason: 'invalid_reference' };

/**
 * Fija una regla. Si ya había una para el mismo sujeto, ámbito y permiso, la sustituye.
 * Las referencias (grupo, usuario, categoría, foro, tema) deben ser de la comunidad.
 */
export async function setRule(db: Pool, communityId: string, input: RuleInput): Promise<SetRuleResult> {
  const values = [
    communityId,
    input.groupId ?? null,
    input.userId ?? null,
    input.categoryId ?? null,
    input.forumId ?? null,
    input.topicId ?? null,
    input.permission,
  ];
  try {
    return await withTransaction(db, async (client): Promise<SetRuleResult> => {
      await client.query(
        `DELETE FROM permission_rules
          WHERE community_id = $1
            AND group_id IS NOT DISTINCT FROM $2 AND user_id IS NOT DISTINCT FROM $3
            AND category_id IS NOT DISTINCT FROM $4 AND forum_id IS NOT DISTINCT FROM $5
            AND topic_id IS NOT DISTINCT FROM $6 AND permission = $7`,
        values,
      );
      const result = await client.query<PermissionRule>(
        `INSERT INTO permission_rules (community_id, group_id, user_id, category_id, forum_id, topic_id, permission, allowed)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING ${RULE_COLUMNS}`,
        [...values, input.allowed],
      );
      return { ok: true, rule: result.rows[0]! };
    });
  } catch (error) {
    if (pgCode(error) === FOREIGN_KEY_VIOLATION) return { ok: false, reason: 'invalid_reference' };
    throw error;
  }
}

export async function deleteRule(db: Queryable, communityId: string, ruleId: string): Promise<boolean> {
  const result = await db.query(`DELETE FROM permission_rules WHERE community_id = $1 AND id = $2`, [
    communityId,
    ruleId,
  ]);
  return (result.rowCount ?? 0) > 0;
}

export async function listRules(db: Queryable, communityId: string): Promise<PermissionRule[]> {
  const result = await db.query<PermissionRule>(
    `SELECT ${RULE_COLUMNS} FROM permission_rules WHERE community_id = $1 ORDER BY created_at, id`,
    [communityId],
  );
  return result.rows;
}
