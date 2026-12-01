'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { api, type CustomDie, type DiceInfo, type DiceLogEntry } from '../lib/api';
import { formatDate } from '../lib/format';
import { loadDiceInfo } from './DiceRollInput';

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

  return (
    <>
      <h2 className="page-title">Dados</h2>
      <p className="muted">
        Al escribir un tema o una respuesta se pueden pedir tiradas (1d20+5, 2d6, 4d6k3…). Se tiran en el servidor al publicar, quedan en
        el mensaje y en el registro, y no se pueden repetir, cambiar ni borrar. Quién puede tirar y en qué foros se decide en Permisos, con
        «Tirar dados al publicar» (los miembros pueden por defecto).
      </p>
      {error && <p className="error">{error}</p>}
      {!info && !error && <p className="notice">Cargando…</p>}

      {info && (
        <form className="card form" onSubmit={save}>
          <label className="inline-check">
            <input type="checkbox" checked={enabled} onChange={(e) => (setSaved(false), setEnabled(e.target.checked))} /> Dados activos en
            esta comunidad
          </label>
          <div className="dice-limits">
            <label>
              Tiradas por mensaje
              <input type="number" min={1} max={20} value={maxRolls} onChange={(e) => (setSaved(false), setMaxRolls(Number(e.target.value)))} />
            </label>
            <label>
              Dados por tirada
              <input type="number" min={1} max={100} value={maxDice} onChange={(e) => (setSaved(false), setMaxDice(Number(e.target.value)))} />
            </label>
          </div>

          <h3>Dados propios</h3>
          <p className="muted small-text">
            Además de los normales (d4, d6, d20, d100…), dados con las caras que quieras: «destino» con Éxito, Fallo y Crítico, o «fate» con
            -1, 0 y +1. Se tiran con 1d[nombre]. Si todas sus caras son números, se suman.
          </p>
          {dice.length === 0 && <p className="notice">No hay dados propios.</p>}
          {dice.map((die, index) => (
            <div key={index} className="card dice-custom">
              <div className="dice-limits">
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
          <p>
            <button
              type="button"
              className="secondary small"
              disabled={dice.length >= 30}
              onClick={() => (setSaved(false), setDice((current) => [...current, { nombre: '', etiqueta: '', caras: '' }]))}
            >
              Añadir un dado propio
            </button>
          </p>
          <p>
            <button type="submit" disabled={busy}>
              {busy ? 'Guardando…' : 'Guardar'}
            </button>
            {saved && <span className="muted"> Guardado.</span>}
          </p>
        </form>
      )}

      <h3>Registro de tiradas</h3>
      {filter && (
        <p className="notice">
          Solo las de {filter.name}.{' '}
          <button type="button" className="link-button" onClick={() => setFilter(undefined)}>
            Ver todas
          </button>
        </p>
      )}
      {log?.length === 0 && <p className="notice">Todavía no hay tiradas.</p>}
      {log && log.length > 0 && (
        <div className="card table-wrap">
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
        <p>
          <button type="button" className="secondary" onClick={() => void loadLog(log?.length ?? 0)}>
            Ver más
          </button>
        </p>
      )}
    </>
  );
}
