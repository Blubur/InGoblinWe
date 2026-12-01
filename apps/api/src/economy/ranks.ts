import { getEconomySettings, listMemberStandings, rankFor, standingValue, type Pool } from '@goblins/database';

/**
 * Rango de unos miembros (documento unificado 16.1: integración con perfiles y rangos). Solo si
 * los puntos están activos y la comunidad ha definido rangos; si no, el mapa sale vacío. Quien
 * no llega al primer rango no aparece.
 */
export async function ranksFor(pool: Pool, communityId: string, userIds: string[]): Promise<Map<string, string>> {
  const ranks = new Map<string, string>();
  const unique = [...new Set(userIds)];
  if (unique.length === 0) return ranks;
  const settings = await getEconomySettings(pool, communityId);
  if (!settings.enabled || settings.ranks.length === 0) return ranks;
  const standings = await listMemberStandings(pool, communityId, { userIds: unique, orderBy: settings.rankBasis, limit: unique.length });
  for (const standing of standings) {
    const rank = rankFor(settings.ranks, standingValue(standing, settings.rankBasis));
    if (rank) ranks.set(standing.userId, rank);
  }
  return ranks;
}
