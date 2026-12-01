'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, type Ranking, type RankBasis } from '../../lib/api';
import { TemplatePage } from '../CommunityCustomization';
import { useEconomy, type Session } from '../CommunityShell';
import { userHref, useShortLinks } from '../../lib/shortLinks';

const PAGE = 50;

/** «monedas ganadas», «monedas» o «mensajes»: con qué se ordena la clasificación. */
function basisText(basis: RankBasis, currency: string): string {
  if (basis === 'mensajes') return 'mensajes';
  return basis === 'saldo' ? currency : `${currency} ganados`;
}

/**
 * /clasificacion: los miembros ordenados por la medida de los rangos (puntos ganados, saldo o
 * mensajes), con su rango; con templates/clasificacion.html (o el diseño de Goblins).
 */
export function RankingPage({ session }: { session: Session }) {
  const { info } = useEconomy();
  const shortLinks = useShortLinks();
  const [ranking, setRanking] = useState<Ranking | undefined>();
  const [hasMore, setHasMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const load = useCallback(async (offset: number) => {
    setBusy(true);
    const result = await api<{ ranking: Ranking }>(`/economy/ranking?limit=${PAGE}&offset=${offset}`);
    setBusy(false);
    if (!result.ok) return setError(result.message);
    const page = result.data.ranking;
    setRanking((current) => (offset === 0 || !current ? page : { ...page, entries: [...current.entries, ...page.entries] }));
    setHasMore(page.entries.length === PAGE);
  }, []);

  useEffect(() => {
    void load(0);
    document.title = 'Clasificación';
  }, [load]);

  const measure = ranking ? basisText(ranking.basis, ranking.currency) : '';
  const data = useMemo(
    () => ({
      moneda: ranking?.currency ?? '',
      medida: ranking?.basis ?? 'ganados',
      medida_texto: measure,
      clasificacion: (ranking?.entries ?? []).map((entry) => ({
        posicion: entry.position,
        nombre: entry.userName,
        url: userHref(entry.userId),
        avatar_url: entry.avatarUrl,
        rango: entry.rank ?? '',
        valor: entry.value,
        saldo: entry.balance,
        ganados: entry.earned,
        mensajes: entry.posts,
        es_yo: entry.userId === session.id,
      })),
    }),
    [ranking, measure, session.id, shortLinks],
  );

  if (error) return <p className="error">{error}</p>;
  if (!info || !ranking) return <p className="notice">Cargando…</p>;

  const moreButton = hasMore ? (
    <p>
      <button type="button" className="secondary" disabled={busy} onClick={() => void load(ranking.entries.length)}>
        {busy ? 'Cargando…' : 'Cargar más'}
      </button>
    </p>
  ) : null;

  return (
    <TemplatePage
      name="clasificacion"
      data={data}
      components={{ cargar_mas: () => moreButton }}
      fallback={
        <>
          <p className="crumbs">
            <Link href="/">Inicio</Link> › Clasificación
          </p>
          <h2 className="page-title">Clasificación</h2>
          <p className="muted">Ordenada por {measure}.</p>
          {ranking.entries.length === 0 ? (
            <p className="notice">Todavía no hay nadie en la clasificación.</p>
          ) : (
            <div className="card table-wrap">
              <table className="ranking-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Miembro</th>
                    <th>Rango</th>
                    <th>{measure}</th>
                  </tr>
                </thead>
                <tbody>
                  {ranking.entries.map((entry) => (
                    <tr key={entry.userId} className={entry.userId === session.id ? 'ranking-me' : undefined}>
                      <td>{entry.position}</td>
                      <td>
                        <Link href={userHref(entry.userId)}>{entry.userName}</Link>
                      </td>
                      <td>{entry.rank && <span className="badge rank-badge">{entry.rank}</span>}</td>
                      <td>{entry.value}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {moreButton}
        </>
      }
    />
  );
}
