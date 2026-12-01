'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, type ShopItem } from '../../lib/api';
import { componentSlot, TemplatePage } from '../CommunityCustomization';
import { useEconomy, type Session } from '../CommunityShell';

/** Cantidad y «Comprar» de un artículo. */
function BuyForm({ item, currency, balance, onBought }: { item: ShopItem; currency: string; balance: number; onBought: (message: string) => void }) {
  const [quantity, setQuantity] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const owned = item.owned ?? 0;
  const limit = !item.stackable ? 1 : (item.perUserLimit ?? Infinity);
  const maxByLimit = Math.max(0, limit - owned);
  const maxByStock = item.stock ?? Infinity;
  const max = Math.min(99, maxByLimit, maxByStock);
  const reason =
    item.stock === 0 ? 'Agotado' : maxByLimit === 0 ? (item.stackable ? 'Ya tienes el máximo' : 'Ya lo tienes') : balance < item.price ? `No tienes ${currency} suficientes` : '';

  async function buy() {
    setBusy(true);
    setError(undefined);
    const result = await api<{ balance: number; owned: number }>(`/shop/items/${item.id}/buy`, { method: 'POST', body: { quantity } });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    setQuantity(1);
    onBought(`Has comprado ${quantity > 1 ? `${quantity} × ` : ''}${item.name}. Te quedan ${result.data.balance} ${currency}.`);
  }

  if (reason) return <p className="muted small-text shop-item-unavailable">{reason}</p>;
  return (
    <div className="shop-buy">
      {item.stackable && max > 1 && (
        <input
          type="number"
          aria-label={`Cantidad de ${item.name}`}
          min={1}
          max={max}
          value={quantity}
          onChange={(e) => setQuantity(Math.max(1, Math.min(max, Number(e.target.value) || 1)))}
        />
      )}
      <button type="button" className="small" disabled={busy || balance < item.price * quantity} onClick={() => void buy()}>
        {busy ? 'Comprando…' : `Comprar${quantity > 1 ? ` (${item.price * quantity} ${currency})` : ''}`}
      </button>
      {error && <p className="error small-text">{error}</p>}
    </div>
  );
}

/** /tienda: los artículos a la venta, con templates/tienda.html (o el diseño de Goblins). */
export function ShopPage({ session }: { session: Session }) {
  const { info, refresh } = useEconomy();
  const [items, setItems] = useState<ShopItem[] | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | undefined>();

  const load = useCallback(async () => {
    const result = await api<{ items: ShopItem[] }>('/shop/items');
    if (!result.ok) return setError(result.message);
    setItems(result.data.items.filter((item) => item.forSale));
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    document.title = 'Tienda';
  }, []);

  const currency = info?.settings.currency ?? 'puntos';
  const balance = info?.balance ?? 0;

  const onBought = useCallback(
    (message: string) => {
      setNotice(message);
      refresh();
      void load();
    },
    [load, refresh],
  );

  const data = useMemo(
    () => ({
      moneda: currency,
      saldo: balance,
      inventario_url: `/inventario/${session.id}`,
      articulos: (items ?? []).map((item) => ({
        id: item.id,
        nombre: item.name,
        descripcion: item.description,
        imagen: item.imageUrl,
        precio: item.price,
        limitado: item.stock !== null,
        existencias: item.stock ?? 0,
        tienes: item.owned ?? 0,
        apilable: item.stackable,
        gastable: item.consumable,
        transferible: item.transferable,
        comprar: componentSlot('comprar', { id: item.id }),
      })),
    }),
    [items, currency, balance, session.id],
  );

  if (error) return <p className="error">{error}</p>;
  if (!info || !items) return <p className="notice">Cargando…</p>;
  if (!info.settings.enabled) return <p className="notice">La tienda no está activa en esta comunidad.</p>;

  const aviso = notice ? <p className="success">{notice}</p> : null;
  const buyFor = (item: ShopItem | undefined) =>
    item ? <BuyForm key={`${item.id}:${item.owned}:${item.stock}`} item={item} currency={currency} balance={balance} onBought={onBought} /> : null;

  return (
    <TemplatePage
      name="tienda"
      data={data}
      components={{ aviso: () => aviso, comprar: (attrs) => buyFor(items.find((item) => item.id === attrs.id)) }}
      fallback={
        <>
          <p className="crumbs">
            <Link href="/">Inicio</Link> › Tienda
          </p>
          <h2 className="page-title">Tienda</h2>
          <p className="economy-balance">
            Tienes <strong>{balance}</strong> {currency} · <Link href={`/inventario/${session.id}`}>Mi inventario</Link>
          </p>
          {aviso}
          {items.length === 0 && <p className="notice">La tienda está vacía.</p>}
          <div className="shop-grid">
            {items.map((item) => (
              <article key={item.id} className="card shop-item">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {item.imageUrl && <img className="shop-item-image" src={item.imageUrl} alt="" />}
                <h3>{item.name}</h3>
                {item.description && <p className="muted">{item.description}</p>}
                <p className="shop-item-price">
                  <strong>{item.price}</strong> {currency}
                </p>
                <p className="muted small-text">
                  {item.stock !== null && `Quedan ${item.stock} · `}Tienes {item.owned ?? 0}
                </p>
                {buyFor(item)}
              </article>
            ))}
          </div>
        </>
      }
    />
  );
}
