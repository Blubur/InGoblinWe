import type { Pool } from 'pg';
import { withTransaction } from './transaction';

type Queryable = Pick<Pool, 'query'>;

export interface PollOption {
  id: string;
  label: string;
  position: number;
  /** Votos de la opción (solo si quien mira puede ver los resultados). */
  votes: number | null;
}

export interface Poll {
  id: string;
  topicId: string;
  question: string;
  multiple: boolean;
  closesAt: Date | null;
  createdAt: Date;
  /** Si ha llegado la fecha de cierre. */
  closed: boolean;
  /** Personas que han votado (solo con resultados visibles). */
  voters: number | null;
  options: PollOption[];
  /** Opciones que ha votado quien mira. */
  myVotes: string[];
}

export interface NewPoll {
  question: string;
  options: string[];
  multiple: boolean;
  closesAt: Date | null;
}

/** Crea la encuesta de un tema (dentro de la transacción que crea el tema). */
export async function insertPoll(db: Queryable, communityId: string, topicId: string, poll: NewPoll): Promise<void> {
  const created = await db.query<{ id: string }>(
    `INSERT INTO polls (community_id, topic_id, question, multiple, closes_at)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [communityId, topicId, poll.question, poll.multiple, poll.closesAt],
  );
  const pollId = created.rows[0]!.id;
  await db.query(
    `INSERT INTO poll_options (community_id, poll_id, label, position)
     SELECT $1, $2, label, ord::int - 1 FROM unnest($3::text[]) WITH ORDINALITY AS x(label, ord)`,
    [communityId, pollId, poll.options],
  );
}

/**
 * La encuesta de un tema, o null. Los votos de cada opción solo se rellenan si showResults es
 * true o si quien mira ya ha votado o la encuesta está cerrada.
 */
export async function findPoll(
  db: Pick<Pool, 'query'>,
  communityId: string,
  topicId: string,
  userId: string,
  showResults = false,
): Promise<Poll | null> {
  const found = await db.query<{ id: string; question: string; multiple: boolean; closesAt: Date | null; createdAt: Date; closed: boolean }>(
    `SELECT id, question, multiple, closes_at AS "closesAt", created_at AS "createdAt",
            (closes_at IS NOT NULL AND closes_at <= now()) AS closed
       FROM polls WHERE community_id = $1 AND topic_id = $2`,
    [communityId, topicId],
  );
  const poll = found.rows[0];
  if (!poll) return null;
  const [options, mine, voters] = await Promise.all([
    db.query<{ id: string; label: string; position: number; votes: number }>(
      `SELECT o.id, o.label, o.position,
              (SELECT count(*)::int FROM poll_votes v WHERE v.poll_id = o.poll_id AND v.option_id = o.id) AS votes
         FROM poll_options o WHERE o.community_id = $1 AND o.poll_id = $2 ORDER BY o.position`,
      [communityId, poll.id],
    ),
    db.query<{ optionId: string }>(`SELECT option_id AS "optionId" FROM poll_votes WHERE poll_id = $1 AND user_id = $2`, [
      poll.id,
      userId,
    ]),
    db.query<{ count: number }>(`SELECT count(DISTINCT user_id)::int AS count FROM poll_votes WHERE poll_id = $1`, [poll.id]),
  ]);
  const myVotes = mine.rows.map((row) => row.optionId);
  const visible = showResults || poll.closed || myVotes.length > 0;
  return {
    id: poll.id,
    topicId,
    question: poll.question,
    multiple: poll.multiple,
    closesAt: poll.closesAt,
    createdAt: poll.createdAt,
    closed: poll.closed,
    voters: visible ? voters.rows[0]?.count ?? 0 : null,
    options: options.rows.map((option) => ({ ...option, votes: visible ? option.votes : null })),
    myVotes,
  };
}

export type VoteResult = { ok: true } | { ok: false; reason: 'no_poll' | 'closed' | 'already_voted' | 'invalid_options' };

/** Vota una vez. Con respuesta única, una sola opción; las opciones deben ser de esa encuesta. */
export async function votePoll(
  pool: Pool,
  communityId: string,
  topicId: string,
  userId: string,
  optionIds: string[],
): Promise<VoteResult> {
  return withTransaction(pool, async (client): Promise<VoteResult> => {
    const found = await client.query<{ id: string; multiple: boolean; closed: boolean }>(
      `SELECT id, multiple, (closes_at IS NOT NULL AND closes_at <= now()) AS closed
         FROM polls WHERE community_id = $1 AND topic_id = $2 FOR UPDATE`,
      [communityId, topicId],
    );
    const poll = found.rows[0];
    if (!poll) return { ok: false, reason: 'no_poll' };
    if (poll.closed) return { ok: false, reason: 'closed' };
    const ids = [...new Set(optionIds)];
    if (ids.length === 0 || (!poll.multiple && ids.length > 1)) return { ok: false, reason: 'invalid_options' };
    const valid = await client.query(`SELECT 1 FROM poll_options WHERE poll_id = $1 AND id = ANY($2::uuid[])`, [poll.id, ids]);
    if (valid.rowCount !== ids.length) return { ok: false, reason: 'invalid_options' };
    const voted = await client.query(`SELECT 1 FROM poll_votes WHERE poll_id = $1 AND user_id = $2 LIMIT 1`, [poll.id, userId]);
    if (voted.rowCount) return { ok: false, reason: 'already_voted' };
    await client.query(
      `INSERT INTO poll_votes (community_id, poll_id, option_id, user_id)
       SELECT $1, $2, option_id, $3 FROM unnest($4::uuid[]) AS x(option_id)`,
      [communityId, poll.id, userId, ids],
    );
    return { ok: true };
  });
}
