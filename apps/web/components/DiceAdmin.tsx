'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { api, type CustomDie, type DiceInfo, type DiceLogEntry } from '../lib/api';
import { formatDate } from '../lib/format';
import { loadDiceInfo } from './DiceRollInput';
import { Workspace, WsCard, WsLoading, WsPage } from './admin/Workspace';

const LOG_PAGE = 50;

/** Un dado propio mientras se edita: las caras, una por línea. */
interface DieDraft {
  nombre: string;
  etiqueta: string;
  caras: string;
}

const toDraft = (die: CustomDie): DieDraft => ({ nombre: die.nombre, etiqueta: die.etiqueta, caras: die.caras.join('\n') });

/**
 * Administración › Dados: si están activos, los límites, los dados propios de la comunidad y el
 * registro de todas las tiradas (que no se pueden cambiar ni borrar). Quién puede tirar y en qué
 * foros se decide con el permiso «Tirar dados al publicar» (Permisos).
 */
export function DiceAdmin() {
  const [info, setInfo] = useState<DiceInfo | undefined>();
  const [enabled, setEnabled] = useState(true);
  const [maxRolls, setMaxRolls] = useState(5);
  const [maxDice, setMaxDice] = useState(20);
  const [dice, setDice] = useState<DieDraft[]>([]);
  const [error, setError] = useState<string | undefined>();
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  const [log, setLog] = useState<DiceLogEntry[] | undefined>();
  const [hasMore, setHasMore] = useState(false);
  const [filter, setFilter] = useState<{ id: string; name: string } | undefined>();
  const [tab, setTab] = useState<'ajustes' | 'registro'>('ajustes');

  function apply(next: DiceInfo) {
    setInfo(next);
    setEnabled(next.enabled);
    setMaxRolls(next.maxRollsPerPost);
    setMaxDice(next.maxDicePerRoll);
    setDice(next.customDice.map(toDraft));
  }

  useEffect(() => {
    void api<{ dice: DiceInfo }>('/dice').then((result) => (result.ok ? apply(result.data.dice) : setError(result.message)));
  }, []);

  async function loadLog(offset: number) {
    const query = new URLSearchParams({ limit: String(LOG_PAGE), offset: String(offset) });
    if (filter) query.set('usuario', filter.id);
    const result = await api<{ rolls: DiceLogEntry[] }>(`/dice/log?${query.toString()}`);
    if (!result.ok) return setError(result.message);
    setLog((current) => (offset === 0 ? result.data.rolls : [...(current ?? []), ...result.data.rolls]));
    setHasMore(result.data.rolls.length === LOG_PAGE);
  }

  useEffect(() => {
    void loadLog(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    setSaved(false);
    const customDice = dice.map((die) => ({
      nombre: die.nombre.trim().toLowerCase(),
      etiqueta: die.etiqueta.trim(),
      caras: die.caras
        .split('\n')
        .map((face) => face.trim())
        .filter(Boolean),
    }));
    const result = await api<{ dice: DiceInfo }>('/dice', {
      method: 'PUT',
      body: { enabled, maxRollsPerPost: maxRolls, maxDicePerRoll: maxDice, customDice },
    });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    apply(result.data.dice);
    void loadDiceInfo(true);
    setSaved(true);
  }

  const patchDie = (index: number, patch: Partial<DieDraft>) => {
    setSaved(false);
    setDice((current) => current.map((die, i) => (i === index ? { ...die, ...patch } : die)));
  };

  const help = (
    <>
      <p>
        Al escribir un tema o una respuesta se pueden pedir tiradas (1d20+5, 2d6, 4d6k3…). Se tiran en el servidor al publicar, quedan en el
        mensaje y en el registro, y no se pueden repetir, cambiar ni borrar.
      </p>
      <p>
        Quién puede tirar y en qué foros se decide en Permisos, con «Tirar dados al publicar» (los miembros pueden por defecto).
      </p>
      <p>
        Los dados propios tienen las caras que quieras: «destino» con Éxito, Fallo y Crítico, o «fate» con -1, 0 y +1. Se tiran con
        1d[nombre]. Si todas sus caras son números, se suman.
      </p>
    </>
  );

  return (
    <Workspace
      title="Dados"
      help={help}
      tabs={[
        { key: 'ajustes', label: 'Ajustes y dados propios' },
        { key: 'registro', label: 'Registro de tiradas' },
      ]}
      tab={tab}
      onTab={setTab}
      extra={info && <span className={enabled ? 'ws-chip' : 'ws-chip alert'}>{enabled ? 'Activos' : 'Desactivados'}</span>}
      actions={
        tab === 'ajustes' && info ? (
          <>
            {saved && <span className="ws-muted">Guardado</span>}
            <button type="submit" form="dice-form" className="small" disabled={busy}>
              {busy ? 'Guardando…' : 'Guardar'}
            </button>
          </>
        ) : undefined
      }
    >
      {tab === 'ajustes' ? (
        !info ? (
          <WsLoading error={error} />
        ) : (
          <WsPage>
            {error && <p className="error">{error}</p>}
            <form id="dice-form" className="ws-page" onSubmit={save}>
              <WsCard title="Ajustes">
                <div className="form">
                  <label className="inline-check">
                    <input type="checkbox" checked={enabled} onChange={(e) => (setSaved(false), setEnabled(e.target.checked))} /> Dados activos en
                    esta comunidad
                  </label>
                  <div className="ws-fields">
                    <label>
                      Tiradas por mensaje
                      <input type="number" min={1} max={20} value={maxRolls} onChange={(e) => (setSaved(false), setMaxRolls(Number(e.target.value)))} />
                    </label>
                    <label>
                      Dados por tirada
                      <input type="number" min={1} max={100} value={maxDice} onChange={(e) => (setSaved(false), setMaxDice(Number(e.target.value)))} />
                    </label>
                  </div>
                </div>
              </WsCard>

              <WsCard
                title={`Dados propios (${dice.length})`}
                hint="Además de los normales (d4, d6, d20, d100…). Se tiran con 1d[nombre]."
                actions={
                  <button
                    type="button"
                    className="secondary small"
                    disabled={dice.length >= 30}
                    onClick={() => (setSaved(false), setDice((current) => [...current, { nombre: '', etiqueta: '', caras: '' }]))}
                  >
                    Añadir un dado
                  </button>
                }
              >
                {dice.length === 0 && <p className="ws-muted">No hay dados propios.</p>}
                <div className="ws-grid">
                  {dice.map((die, index) => (
                    <div key={index} className="card dice-custom form">
                      <div className="ws-fields">
                        <label>
                          Nombre (para la tirada)
                          <input
                            required
                            maxLength={20}
                            pattern="[a-z0-9_]{1,20}"
                            title="Minúsculas, números y _"
                            value={die.nombre}
                            onChange={(e) => patchDie(index, { nombre: e.target.value })}
                            placeholder="destino"
                          />
                        </label>
                        <label>
                          Etiqueta (para el botón)
                          <input required maxLength={40} value={die.etiqueta} onChange={(e) => patchDie(index, { etiqueta: e.target.value })} placeholder="Destino" />
                        </label>
                      </div>
                      <label>
                        Caras (una por línea, de 2 a 100)
                        <textarea rows={4} value={die.caras} onChange={(e) => patchDie(index, { caras: e.target.value })} placeholder={'Éxito\nFallo\nCrítico'} />
                      </label>
                      <p className="muted small-text">
                        Se tira con <code>1d[{die.nombre || 'nombre'}]</code>
                        {' · '}
                        <button type="button" className="link-button small-text" onClick={() => (setSaved(false), setDice((current) => current.filter((_, i) => i !== index)))}>
                          Quitar este dado
                        </button>
                      </p>
                    </div>
                  ))}
                </div>
              </WsCard>
            </form>
          </WsPage>
        )
      ) : (
        <WsPage wide>
          <WsCard
            title={filter ? `Tiradas de ${filter.name}` : 'Todas las tiradas'}
            hint="No se pueden cambiar ni borrar. Pulsa en un nombre para ver solo sus tiradas."
            actions={
              filter && (
                <button type="button" className="secondary small" onClick={() => setFilter(undefined)}>
                  Ver todas
                </button>
              )
            }
          >
            {!log && <p className="ws-muted">Cargando…</p>}
            {log?.length === 0 && <p className="ws-muted">Todavía no hay tiradas.</p>}
            {log && log.length > 0 && (
              <div className="ws-table">
                <table className="dice-log">
                  <thead>
                    <tr>
                      <th>Fecha</th>
                      <th>Quién</th>
                      <th>Dónde</th>
                      <th>Tirada</th>
                      <th>Resultado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {log.map((roll) => (
                      <tr key={roll.id}>
                        <td>{formatDate(roll.createdAt)}</td>
                        <td>
                          {roll.userId ? (
                            <button type="button" className="link-button" title="Ver solo sus tiradas" onClick={() => setFilter({ id: roll.userId!, name: roll.userName ?? 'esta persona' })}>
                              {roll.userName ?? 'Usuario eliminado'}
                            </button>
                          ) : (
                            'Usuario eliminado'
                          )}
                        </td>
                        <td>
                          {roll.topicId && roll.postId ? (
                            <Link href={`/topics/${roll.topicId}#post-${roll.postId}`}>{roll.topicTitle ?? 'Tema'}</Link>
                          ) : (
                            <span className="muted">mensaje borrado</span>
                          )}
                        </td>
                        <td>
                          {roll.reason && <strong>{roll.reason} </strong>}
                          <code>{roll.notation}</code>
                        </td>
                        <td>{roll.detail}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {hasMore && (
              <div className="ws-actions">
                <button type="button" className="secondary small" onClick={() => void loadLog(log?.length ?? 0)}>
                  Ver más
                </button>
              </div>
            )}
          </WsCard>
        </WsPage>
      )}
    </Workspace>
  );
}
