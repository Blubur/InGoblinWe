'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type WheelInfo, type WheelSlot, type WheelTier } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { userHref } from '../../lib/shortLinks';

/** Nombre de cada clase: [una casilla, varias]. */
export const TIER_LABELS: Record<WheelTier, [one: string, many: string]> = {
  muy_buena: ['Muy buena', 'Muy buenas'],
  buena: ['Buena', 'Buenas'],
  regular: ['Regular', 'Regulares'],
  mala: ['Mala', 'Malas'],
  muy_mala: ['Muy mala', 'Muy malas'],
};
export const TIERS = Object.keys(TIER_LABELS) as WheelTier[];

const SPIN_MS = 4200;

/** «hoy a las 22:41» o «mañana a las 22:41». */
function whenText(iso: string): string {
  const date = new Date(iso);
  const time = date.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
  return `${date.toDateString() === new Date().toDateString() ? 'hoy' : 'mañana'} a las ${time}`;
}

/** Un sector de total, centrado arriba, entre los radios 72 y 186. */
function sectorPath(total: number): string {
  const half = Math.PI / total;
  const at = (radius: number, angle: number) => `${(200 + radius * Math.sin(angle)).toFixed(2)} ${(200 - radius * Math.cos(angle)).toFixed(2)}`;
  // Con dos casillas, cada una es media rueda.
  return `M${at(72, -half)}L${at(186, -half)}A186 186 0 0 1 ${at(186, half)}L${at(72, half)}A72 72 0 0 0 ${at(72, -half)}Z`;
}

function WheelDrawing({ slots, angle, moving, winner }: { slots: WheelSlot[]; angle: number; moving: boolean; winner: number | null }) {
  const step = 360 / slots.length;
  const path = sectorPath(slots.length);
  return (
    <div className="wheel-drawing">
      <svg
        className={winner === null ? 'wheel-disc' : 'wheel-disc settled'}
        viewBox="0 0 400 400"
        aria-hidden="true"
        style={{ transform: `rotate(${angle}deg)`, transition: moving ? `transform ${SPIN_MS}ms cubic-bezier(0.12, 0.7, 0.1, 1)` : 'none' }}
      >
        <circle className="wheel-rim" cx="200" cy="200" r="197" />
        {slots.map((slot, index) => (
          <g key={index} className={`wheel-slot wheel-${slot.tier}${index === winner ? ' winner' : ''}`} transform={`rotate(${index * step} 200 200)`}>
            <path d={path} />
            <text x="200" y={slots.length > 36 ? 40 : 56} textAnchor="middle" fontSize={Math.max(9, Math.min(30, 500 / slots.length))}>
              {index + 1}
            </text>
          </g>
        ))}
      </svg>
      <svg className="wheel-pointer" viewBox="0 0 400 400" aria-hidden="true">
        {winner !== null && <path className="wheel-frame" d={path} />}
        <path className="wheel-needle" d="M183 -6h34l-17 38z" />
      </svg>
      <span className={winner === null ? 'wheel-center' : 'wheel-center number'} aria-hidden="true">
        {moving ? 'Girando' : winner !== null && winner + 1}
      </span>
    </div>
  );
}

/**
 * Ruleta del día: un botón redondo en la esquina (con un punto si hay giro disponible) que abre la
 * rueda. El resultado viene del servidor, que ya ha metido el artículo en el inventario; aquí solo
 * se dibuja. Sin ruleta activa no se muestra nada.
 */
export function DailyWheel({ userId }: { userId: string }) {
  const pathname = usePathname();
  const dialog = useRef<HTMLDialogElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const [info, setInfo] = useState<WheelInfo | undefined>();
  const [angle, setAngle] = useState(0);
  const [busy, setBusy] = useState(false);
  const [moving, setMoving] = useState(false);
  const [result, setResult] = useState<{ index: number; slot: WheelSlot } | null>(null);
  const [error, setError] = useState<string | undefined>();

  const load = useCallback(async () => {
    const response = await api<{ wheel: WheelInfo }>('/wheel');
    if (response.ok) setInfo(response.data.wheel);
  }, []);

  useEffect(() => {
    void load();
    return () => window.clearTimeout(timer.current);
  }, [load]);

  // Al pasar las 24 horas el botón vuelve a avisar, sin recargar.
  const next = info?.nextSpinAt ?? null;
  useEffect(() => {
    if (!next) return;
    const wait = window.setTimeout(() => {
      setResult(null);
      void load();
    }, Math.max(1000, new Date(next).getTime() - Date.now() + 1000));
    return () => window.clearTimeout(wait);
  }, [next, load]);

  // Al ir a otra página (por ejemplo, al inventario) se cierra.
  useEffect(() => dialog.current?.close(), [pathname]);

  if (!info?.active) return null;
  const available = info.nextSpinAt === null;

  function open() {
    setError(undefined);
    dialog.current?.showModal();
    if (!busy && !moving) void load();
  }

  async function spin() {
    if (!info || busy || moving) return;
    setBusy(true);
    setError(undefined);
    const response = await api<{ index: number; slot: WheelSlot; nextSpinAt: string }>('/wheel/spin', { method: 'POST' });
    setBusy(false);
    if (!response.ok) {
      setError(response.message);
      return void load();
    }
    const { index, slot, nextSpinAt } = response.data;
    const settle = () => {
      setMoving(false);
      setResult({ index, slot });
      setInfo((current) => current && { ...current, nextSpinAt });
      void load();
    };
    const target = -(index * 360) / info.slots.length;
    const turn = angle + 1800 + ((((target - angle) % 360) + 360) % 360);
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setAngle(turn);
      return settle();
    }
    setMoving(true);
    setAngle(turn);
    timer.current = window.setTimeout(settle, SPIN_MS + 100);
  }

  return (
    <>
      <button
        type="button"
        className="wheel-launcher"
        aria-haspopup="dialog"
        aria-label={available ? 'Ruleta del día: tienes un giro' : 'Ruleta del día'}
        title={available ? 'Ruleta del día: tienes un giro' : 'Ruleta del día'}
        onClick={open}
      >
        <svg viewBox="0 0 40 40" aria-hidden="true">
          <circle cx="20" cy="20" r="17" />
          <path d="M20 3v34M3 20h34M8 8l24 24M32 8L8 32" />
          <circle className="hub" cx="20" cy="20" r="6" />
        </svg>
        {available && <span className="wheel-dot" />}
      </button>

      <dialog
        ref={dialog}
        className="wheel-dialog"
        aria-labelledby="wheel-title"
        onClick={(event) => event.target === dialog.current && dialog.current?.close()}
      >
        <div className="wheel-body">
          <header className="wheel-head">
            <h2 id="wheel-title">Ruleta del día</h2>
            <button type="button" className="secondary small" onClick={() => dialog.current?.close()}>
              Cerrar
            </button>
          </header>

          <div className="wheel-main">
            <WheelDrawing slots={info.slots} angle={angle} moving={moving} winner={result && !moving ? result.index : null} />
            <div className="wheel-panel" aria-live="polite">
              {result && !moving ? (
                <>
                  <p className={`wheel-tier wheel-text-${result.slot.tier}`}>{TIER_LABELS[result.slot.tier][0]}</p>
                  <h3>{result.slot.name}</h3>
                  {result.slot.description && <p>{result.slot.description}</p>}
                  <p>
                    Ya está en <Link href={`/inventario/${userId}`}>tu inventario</Link>.
                  </p>
                </>
              ) : (
                <>
                  <h3>{available || moving ? 'Tu giro de hoy' : 'Ya has girado'}</h3>
                  {available || moving ? (
                    <p>Lo que salga va directo a tu inventario, sea bueno o malo.</p>
                  ) : (
                    <p>
                      Lo que te tocó está en <Link href={`/inventario/${userId}`}>tu inventario</Link>.
                    </p>
                  )}
                  {(available || moving) && (
                    <button type="button" className="wheel-spin" disabled={busy || moving} onClick={() => void spin()}>
                      {busy || moving ? 'Girando…' : 'Girar'}
                    </button>
                  )}
                </>
              )}
              {error && <p className="error">{error}</p>}
              <p className="wheel-note">{info.nextSpinAt && !moving ? `Podrás volver a girar ${whenText(info.nextSpinAt)}.` : 'Un giro cada 24 horas.'}</p>
            </div>
          </div>

          <section>
            <h3>Últimos giros</h3>
            {info.spins.length === 0 ? (
              <p className="wheel-note">Todavía no ha girado nadie.</p>
            ) : (
              <ul className="wheel-log">
                {info.spins.map((spin) => (
                  <li key={spin.id}>
                    <span>{spin.userId ? <Link href={userHref(spin.userId)}>{spin.userName}</Link> : 'Usuario eliminado'}</span>
                    <strong>{spin.itemName}</strong>
                    <span className={`wheel-text-${spin.tier}`}>{TIER_LABELS[spin.tier][0]}</span>
                    <time dateTime={spin.createdAt}>{formatDate(spin.createdAt)}</time>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <details className="wheel-prizes">
            <summary>Lo que puede tocar</summary>
            {TIERS.filter((tier) => info.slots.some((slot) => slot.tier === tier)).map((tier) => (
              <section key={tier}>
                <h4>
                  <span className={`wheel-swatch wheel-${tier}`} aria-hidden="true" /> {TIER_LABELS[tier][1]}
                </h4>
                <ul>
                  {info.slots.map((slot, index) =>
                    slot.tier === tier ? (
                      <li key={index}>
                        <span>{index + 1}</span>
                        <div>
                          <strong>{slot.name}</strong>
                          {slot.description && <p>{slot.description}</p>}
                        </div>
                      </li>
                    ) : null,
                  )}
                </ul>
              </section>
            ))}
          </details>
        </div>
      </dialog>
    </>
  );
}
