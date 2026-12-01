'use client';

import type { PostRoll } from '../lib/api';
import { Icon } from './Icon';

/**
 * Tiradas de dados de un mensaje (hechas en el servidor al publicarlo). Se ven dentro del cuerpo
 * del mensaje; con CSS se pueden cambiar o esconder (.dice-rolls) y pintar las propias desde la
 * plantilla con mensaje.tiradas.
 */
export function DiceRolls({ rolls }: { rolls: PostRoll[] | undefined }) {
  if (!rolls || rolls.length === 0) return null;
  return (
    <ul className="dice-rolls" aria-label="Tiradas de dados">
      {rolls.map((roll) => (
        <li key={roll.id} className="dice-roll">
          <span className="dice-roll-head">
            <Icon name="dices" />
            {roll.reason ? <strong>{roll.reason}</strong> : null}
            <code>{roll.notation}</code>
          </span>
          <span className="dice-roll-values">
            {roll.result.terminos.map((term, index) => (
              <span key={index} className={`dice-term dice-term-${term.tipo === 'numero' ? 'numero' : 'dados'}`}>
                {index > 0 || term.signo < 0 ? <span className="dice-sign">{term.signo < 0 ? '−' : '+'}</span> : null}
                {term.tipo === 'numero' ? (
                  <span className="dice-constant">{term.valores[0]?.cara}</span>
                ) : (
                  term.valores.map((die, i) => (
                    <span key={i} className={die.descartado ? 'dice-die discarded' : 'dice-die'} title={die.descartado ? 'Descartado' : term.tipo}>
                      {die.cara}
                    </span>
                  ))
                )}
              </span>
            ))}
          </span>
          {roll.total !== null && (
            <span className="dice-total" aria-label={`Total: ${roll.total}`}>
              = <strong>{roll.total}</strong>
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}
