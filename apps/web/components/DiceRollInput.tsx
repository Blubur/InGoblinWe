'use client';

import { useEffect, useState } from 'react';
import { api, type DiceInfo } from '../lib/api';
import { Icon } from './Icon';

export interface RollRequest {
  notation: string;
  reason: string;
}

let cached: Promise<DiceInfo | null> | undefined;

/** Ajustes de los dados (una vez por carga de página). */
export function loadDiceInfo(refresh = false): Promise<DiceInfo | null> {
  if (!cached || refresh) cached = api<{ dice: DiceInfo }>('/dice').then((result) => (result.ok ? result.data.dice : null));
  return cached;
}

const QUICK = ['d4', 'd6', 'd8', 'd10', 'd12', 'd20', 'd100'];

/**
 * Tiradas que se harán al publicar el mensaje. Solo se eligen aquí: se tiran en el servidor al
 * publicar y no se pueden repetir ni cambiar. Si los dados están desactivados, no se muestra.
 */
export function DiceRollInput({ value, onChange, disabled }: { value: RollRequest[]; onChange: (rolls: RollRequest[]) => void; disabled?: boolean }) {
  const [info, setInfo] = useState<DiceInfo | null | undefined>();
  const [open, setOpen] = useState(value.length > 0);

  useEffect(() => {
    let cancelled = false;
    void loadDiceInfo().then((loaded) => !cancelled && setInfo(loaded));
    return () => {
      cancelled = true;
    };
  }, []);

  if (!info || !info.enabled) return null;
  const full = value.length >= info.maxRollsPerPost;
  const add = (notation: string) => {
    if (full) return;
    setOpen(true);
    onChange([...value, { notation, reason: '' }]);
  };
  const update = (index: number, patch: Partial<RollRequest>) => onChange(value.map((roll, i) => (i === index ? { ...roll, ...patch } : roll)));

  if (!open && value.length === 0) {
    return (
      <p className="dice-input-toggle">
        <button type="button" className="secondary small" disabled={disabled} onClick={() => setOpen(true)}>
          <Icon name="dices" /> Tirar dados
        </button>
      </p>
    );
  }

  return (
    <fieldset className="dice-input" disabled={disabled}>
      <legend>
        <Icon name="dices" /> Tiradas de dados
      </legend>
      <p className="muted small-text">
        Se tiran al publicar, en el servidor, y no se pueden repetir ni cambiar. Ejemplos: 1d20+5, 2d6, 4d6k3 (se queda con los 3 más
        altos){info.customDice.length > 0 ? `, 2d[${info.customDice[0]!.nombre}]` : ''}. Hasta {info.maxRollsPerPost} por mensaje y{' '}
        {info.maxDicePerRoll} dados por tirada.
      </p>
      {value.map((roll, index) => (
        <div key={index} className="dice-input-row">
          <input
            aria-label={`Tirada ${index + 1}`}
            className="dice-notation"

            maxLength={100}
            placeholder="1d20+5"
            value={roll.notation}
            onChange={(e) => update(index, { notation: e.target.value })}
          />
          <input
            aria-label={`Motivo de la tirada ${index + 1}`}
            maxLength={200}
            placeholder="Para qué (opcional): Ataque, Sigilo…"
            value={roll.reason}
            onChange={(e) => update(index, { reason: e.target.value })}
          />
          <button type="button" className="secondary small" aria-label={`Quitar la tirada ${index + 1}`} onClick={() => onChange(value.filter((_, i) => i !== index))}>
            Quitar
          </button>
        </div>
      ))}
      <div className="row-actions dice-quick">
        {QUICK.map((die) => (
          <button key={die} type="button" className="secondary small" disabled={full} onClick={() => add(`1${die}`)}>
            {die}
          </button>
        ))}
        {info.customDice.map((die) => (
          <button key={die.nombre} type="button" className="secondary small" disabled={full} title={die.caras.join(' · ')} onClick={() => add(`1d[${die.nombre}]`)}>
            {die.etiqueta}
          </button>
        ))}
        <button type="button" className="secondary small" disabled={full} onClick={() => add('')}>
          Otra tirada…
        </button>
        {value.length === 0 && (
          <button type="button" className="link-button small-text" onClick={() => setOpen(false)}>
            Cerrar
          </button>
        )}
      </div>
    </fieldset>
  );
}

/** Lo que se envía a la API: solo las tiradas escritas. */
export function rollsPayload(rolls: RollRequest[]): RollRequest[] | undefined {
  const filled = rolls.filter((roll) => roll.notation.trim() !== '').map((roll) => ({ notation: roll.notation.trim(), reason: roll.reason.trim() }));
  return filled.length > 0 ? filled : undefined;
}
