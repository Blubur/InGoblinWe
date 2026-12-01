'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { api, type InventoryItem, type InventoryView } from '../../lib/api';
import { componentSlot, TemplatePage } from '../CommunityCustomization';
import { useEconomy } from '../CommunityShell';
import { useRecipients } from '../RecipientPicker';
import { userHref, useShortLinks } from '../../lib/shortLinks';

/** Usar (los gastables) y dar a otro miembro (los transferibles), en el inventario propio. */
function ItemActions({ item, onDone }: { item: InventoryItem; onDone: (message: string) => void }) {
  const { members } = useRecipients();
  const [giving, setGiving] = useState(false);
  const [to, setTo] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  async function use() {
    if (!window.confirm(`¿Usar ${item.name}? Se gasta uno.`)) return;
    setBusy(true);
    setError(undefined);
    const result = await api('/inventory/use', { method: 'POST', body: { itemId: item.id } });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    onDone(`Has usado ${item.name}.`);
  }

  async function give(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    const result = await api('/inventory/transfer', { method: 'POST', body: { itemId: item.id, toUserId: to, quantity, note } });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    const name = members?.find((member) => member.userId === to)?.displayName ?? 'esa persona';
    setGiving(false);
    onDone(`Has dado ${quantity > 1 ? `${quantity} × ` : ''}${item.name} a ${name}.`);
  }

  if (!item.consumable && !item.transferable) return null;
  return (
    <div className="inventory-actions">
      <div className="row-actions">
        {item.consumable && (
          <button type="button" className="small" disabled={busy} onClick={() => void use()}>
            Usar
          </button>
        )}
        {item.transferable && !giving && (
          <button type="button" className="secondary small" disabled={busy} onClick={() => setGiving(true)}>
            Dar…
          </button>
        )}
      </div>
      {giving && (
        <form className="form inventory-give" onSubmit={give}>
          <label>
            A quién
            <select required value={to} onChange={(e) => setTo(e.target.value)}>
              <option value="">— elige —</option>
              {(members ?? []).map((member) => (
                <option key={member.userId} value={member.userId}>
                  {member.displayName}
                </option>
              ))}
            </select>
          </label>
          {item.quantity > 1 && (
            <label>
              Cuántos
              <input type="number" min={1} max={item.quantity} value={quantity} onChange={(e) => setQuantity(Math.max(1, Math.min(item.quantity, Number(e.target.value) || 1)))} />
            </label>
          )}
          <label>
            Nota (opcional)
            <input maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <p className="row-actions">
            <button type="submit" className="small" disabled={busy || !to}>
              Dar
            </button>
            <button type="button" className="secondary small" onClick={() => setGiving(false)}>
              Cancelar
            </button>
          </p>
        </form>
      )}
      {error && <p className="error small-text">{error}</p>}
    </div>
  );
}

/** /inventario/<id>: saldo y artículos de alguien, con templates/inventario.html. */
export function InventoryPage({ userId }: { userId: string }) {
  const { info, refresh } = useEconomy();
  const shortLinks = useShortLinks();
  const [view, setView] = useState<InventoryView | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | undefined>();

  const load = useCallback(async () => {
    const result = await api<InventoryView>(`/inventory/${userId}`);
    if (!result.ok) return setError(result.message);
    setError(undefined);
    setView(result.data);
  }, [userId]);

  useEffect(() => {
    setView(undefined);
    setNotice(undefined);
    void load();
  }, [load]);

  useEffect(() => {
    if (view) document.title = view.mine ? 'Mi inventario' : `Inventario de ${view.user.displayName}`;
  }, [view]);

  const currency = info?.settings.currency ?? 'puntos';
  const onDone = useCallback(
    (message: string) => {
      setNotice(message);
      refresh();
      void load();
    },
    [load, refresh],
  );

  const data = useMemo(
    () =>
      view
        ? {
            persona: { id: view.user.id, nombre: view.user.displayName, avatar_url: view.user.avatarUrl, url: userHref(view.user.id) },
            es_mio: view.mine,
            moneda: currency,
            saldo: view.balance,
            tienda_url: '/tienda',
            articulos: view.items.map((item) => ({
              id: item.id,
              nombre: item.name,
              descripcion: item.description,
              imagen: item.imageUrl,
              cantidad: item.quantity,
              gastable: item.consumable,
              transferible: item.transferable,
              acciones: view.mine ? componentSlot('acciones', { id: item.id }) : null,
            })),
          }
        : {},
    [view, currency, shortLinks],
  );

  if (error) return <p className="error">{error}</p>;
  if (!view) return <p className="notice">Cargando…</p>;

  const aviso = notice ? <p className="success">{notice}</p> : null;
  const actionsFor = (item: InventoryItem | undefined) =>
    item && view.mine ? <ItemActions key={`${item.id}:${item.quantity}`} item={item} onDone={onDone} /> : null;

  return (
    <TemplatePage
      name="inventario"
      data={data}
      components={{ aviso: () => aviso, acciones: (attrs) => actionsFor(view.items.find((item) => item.id === attrs.id)) }}
      fallback={
        <>
          <p className="crumbs">
            <Link href="/">Inicio</Link> › Inventario
          </p>
          <h2 className="page-title">
            {view.mine ? (
              'Mi inventario'
            ) : (
              <>
                Inventario de <Link href={userHref(view.user.id)}>{view.user.displayName}</Link>
              </>
            )}
          </h2>
          <p className="economy-balance">
            <strong>{view.balance}</strong> {currency}
            {view.mine && (
              <>
                {' · '}
                <Link href="/tienda">Ir a la tienda</Link>
              </>
            )}
          </p>
          {aviso}
          {view.items.length === 0 && <p className="notice">{view.mine ? 'Todavía no tienes nada.' : 'No tiene nada.'}</p>}
          <div className="shop-grid">
            {view.items.map((item) => (
              <article key={item.id} className="card shop-item">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {item.imageUrl && <img className="shop-item-image" src={item.imageUrl} alt="" />}
                <h3>
                  {item.name} {item.quantity > 1 && <span className="badge neutral">× {item.quantity}</span>}
                </h3>
                {item.description && <p className="muted">{item.description}</p>}
                {actionsFor(item)}
              </article>
            ))}
          </div>
        </>
      }
    />
  );
}
