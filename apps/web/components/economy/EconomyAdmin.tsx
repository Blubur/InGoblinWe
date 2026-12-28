'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { api, type EconomySettings, type Forum, type RankBasis, type InventoryMovement, type LedgerEntry, type ShopItem, type WheelInfo, type WheelTier } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useEconomy, type Session } from '../CommunityShell';
import { useRecipients } from '../RecipientPicker';
import { Icon } from '../Icon';
import { TIER_LABELS, TIERS } from './DailyWheel';
import { Workspace, WsCard, WsEmpty, WsItem, WsList, WsListGroup, WsLoading, WsPane, WsSplit, useWs } from '../admin/Workspace';

type Tab = 'ajustes' | 'articulos' | 'ruleta' | 'saldos' | 'registro';

const KIND_LABELS: Record<string, string> = {
  tema: 'Tema',
  respuesta: 'Respuesta',
  compra: 'Compra',
  ajuste: 'Ajuste',
  anulacion: 'Mensaje borrado',
  entrega: 'Entrega',
  retirada: 'Retirada',
  envio: 'Dio',
  recibo: 'Recibió',
  uso: 'Usó',
};

/** Miembros (para elegir a quién): todos los que pueden recibir mensajes y quien mira. */
function useMembers(session: Session) {
  const { members } = useRecipients();
  return useMemo(
    () =>
      members
        ? [{ userId: session.id, displayName: `${session.displayName} (tú)` }, ...members].sort((a, b) => a.displayName.localeCompare(b.displayName))
        : undefined,
    [members, session.id, session.displayName],
  );
}

// ---------- Ajustes ----------

function SettingsTab({ onSaved }: { onSaved: () => void }) {
  const { notify, fail } = useWs();
  const [settings, setSettings] = useState<EconomySettings | undefined>();
  const [forums, setForums] = useState<Forum[]>([]);
  const [error, setError] = useState<string | undefined>();
  const [saved, setSaved] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void Promise.all([api<{ settings: EconomySettings }>('/economy'), api<{ forums: Forum[] }>('/forums')]).then(([economy, list]) => {
      if (economy.ok) setSettings(economy.data.settings);
      else setError(economy.message);
      if (list.ok) setForums(list.data.forums);
    });
  }, []);

  if (!settings) return <WsLoading error={error} />;
  const patch = (changes: Partial<EconomySettings>) => {
    setSaved(false);
    setSettings({ ...settings, ...changes });
  };
  const number = (value: string) => Math.max(0, Math.floor(Number(value) || 0));
  const unused = forums.filter((forum) => !settings.forumRules.some((rule) => rule.forumId === forum.id));

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    const result = await api<{ settings: EconomySettings }>('/economy/settings', { method: 'PUT', body: settings });
    setBusy(false);
    if (!result.ok) return fail(result.message);
    setSettings(result.data.settings);
    setSaved(true);
    notify('Ajustes guardados');
    onSaved();
  }

  return (
    <WsPane
      title="Ajustes"
      meta={saved ? 'Todo guardado' : 'Hay cambios sin guardar'}
      actions={
        <button type="submit" form="economy-settings" className="small" disabled={busy || saved}>
          {busy ? 'Guardando…' : 'Guardar'}
        </button>
      }
    >
    <form id="economy-settings" className="ws-page" onSubmit={save}>
      <WsCard title="General">
      <div className="form">
      <label className="inline-check">
        <input type="checkbox" checked={settings.enabled} onChange={(e) => patch({ enabled: e.target.checked })} /> Puntos, tienda e
        inventarios activos
      </label>
      <div className="ws-fields">
        <label>
          Nombre de los puntos
          <input required maxLength={30} value={settings.currency} onChange={(e) => patch({ currency: e.target.value })} placeholder="monedas" />
        </label>
        <label>
          Por cada tema nuevo
          <input type="number" min={0} max={100000} value={settings.pointsPerTopic} onChange={(e) => patch({ pointsPerTopic: number(e.target.value) })} />
        </label>
        <label>
          Por cada respuesta
          <input type="number" min={0} max={100000} value={settings.pointsPerReply} onChange={(e) => patch({ pointsPerReply: number(e.target.value) })} />
        </label>
        <label>
          Máximo al día por publicar (vacío: sin límite)
          <input
            type="number"
            min={0}
            value={settings.dailyCap ?? ''}
            onChange={(e) => patch({ dailyCap: e.target.value === '' ? null : number(e.target.value) })}
          />
        </label>
        <label>
          Mínimo de caracteres para dar puntos
          <input type="number" min={0} max={10000} value={settings.minChars} onChange={(e) => patch({ minChars: number(e.target.value) })} />
        </label>
      </div>
      <label className="inline-check">
        <input type="checkbox" checked={settings.publicInventories} onChange={(e) => patch({ publicInventories: e.target.checked })} /> Los
        miembros pueden ver el saldo y el inventario de los demás (y la clasificación)
      </label>
      <label className="inline-check">
        <input type="checkbox" checked={settings.revokeOnDelete} onChange={(e) => patch({ revokeOnDelete: e.target.checked })} /> Quitar los
        puntos de un mensaje al borrarlo (sin dejar el saldo en negativo)
      </label>
      </div>
      </WsCard>

      <WsCard
        title={`Rangos (${settings.ranks.length})`}
        hint="Cada miembro tiene el rango de mayor mínimo que alcanza. Se ve en su perfil, junto a sus mensajes y en la clasificación. Sin rangos, no se muestra nada."
      >
      <div className="form">
      <label>
        Se miden por
        <select value={settings.rankBasis} onChange={(e) => patch({ rankBasis: e.target.value as RankBasis })}>
          <option value="ganados">{settings.currency} ganados (gastar en la tienda no baja de rango)</option>
          <option value="saldo">{settings.currency} que tiene ahora (saldo)</option>
          <option value="mensajes">Mensajes publicados</option>
        </select>
      </label>
      {settings.ranks.map((rank, index) => (
        <div key={index} className="word-filter-row">
          <input
            aria-label="Nombre del rango"
            required
            maxLength={40}
            value={rank.nombre}
            onChange={(e) => patch({ ranks: settings.ranks.map((item, i) => (i === index ? { ...item, nombre: e.target.value } : item)) })}
          />
          <input
            type="number"
            aria-label="Mínimo"
            min={0}
            value={rank.minimo}
            onChange={(e) => patch({ ranks: settings.ranks.map((item, i) => (i === index ? { ...item, minimo: number(e.target.value) } : item)) })}
          />
          <button type="button" className="secondary small" onClick={() => patch({ ranks: settings.ranks.filter((_, i) => i !== index) })}>
            Quitar
          </button>
        </div>
      ))}
      <div className="ws-actions">
        <button
          type="button"
          className="secondary small"
          disabled={settings.ranks.length >= 50}
          onClick={() => {
            const top = settings.ranks.reduce((max, rank) => Math.max(max, rank.minimo), -1);
            patch({ ranks: [...settings.ranks, { nombre: settings.ranks.length === 0 ? 'Novato' : 'Rango nuevo', minimo: top < 0 ? 0 : top + 100 }] });
          }}
        >
          Añadir un rango
        </button>
      </div>
      </div>
      </WsCard>

      <WsCard title="Puntos distintos en algunos foros" hint="Un campo vacío usa el valor general. 0 = ese foro no da puntos.">
      <div className="form">
      {settings.forumRules.length === 0 && <p className="ws-muted">Todos los foros dan los puntos generales.</p>}
      {settings.forumRules.map((rule, index) => {
        const forum = forums.find((item) => item.id === rule.forumId);
        const setRule = (changes: Partial<typeof rule>) =>
          patch({ forumRules: settings.forumRules.map((item, i) => (i === index ? { ...item, ...changes } : item)) });
        return (
          <div key={rule.forumId} className="economy-rule">
            <strong>{forum?.name ?? 'Foro'}</strong>
            <label>
              Tema
              <input
                type="number"
                min={0}
                placeholder={String(settings.pointsPerTopic)}
                value={rule.pointsPerTopic ?? ''}
                onChange={(e) => setRule({ pointsPerTopic: e.target.value === '' ? null : number(e.target.value) })}
              />
            </label>
            <label>
              Respuesta
              <input
                type="number"
                min={0}
                placeholder={String(settings.pointsPerReply)}
                value={rule.pointsPerReply ?? ''}
                onChange={(e) => setRule({ pointsPerReply: e.target.value === '' ? null : number(e.target.value) })}
              />
            </label>
            <button type="button" className="secondary small" onClick={() => patch({ forumRules: settings.forumRules.filter((_, i) => i !== index) })}>
              Quitar
            </button>
          </div>
        );
      })}
      {unused.length > 0 && (
        <label>
          Añadir un foro
          <select
            value=""
            onChange={(e) => e.target.value && patch({ forumRules: [...settings.forumRules, { forumId: e.target.value, pointsPerTopic: null, pointsPerReply: null }] })}
          >
            <option value="">— elige un foro —</option>
            {unused.map((forum) => (
              <option key={forum.id} value={forum.id}>
                {forum.name}
              </option>
            ))}
          </select>
        </label>
      )}
      </div>
      </WsCard>
    </form>
    </WsPane>
  );
}

// ---------- Artículos ----------

type ItemDraft = Omit<ShopItem, 'id' | 'createdAt' | 'owned'>;

const EMPTY_ITEM: ItemDraft = {
  name: '',
  description: '',
  imageUrl: '',
  price: 10,
  stock: null,
  perUserLimit: null,
  stackable: true,
  forSale: true,
  transferable: true,
  consumable: false,
  position: 0,
};

function ItemForm({ initial, currency, onSubmit, onCancel }: { initial: ItemDraft; currency: string; onSubmit: (draft: ItemDraft) => Promise<string | undefined>; onCancel?: () => void }) {
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const patch = (changes: Partial<ItemDraft>) => setDraft((current) => ({ ...current, ...changes }));
  const optional = (value: string) => (value === '' ? null : Math.max(0, Math.floor(Number(value) || 0)));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(await onSubmit(draft));
    setBusy(false);
  }

  return (
    <form className="form" onSubmit={submit}>
      <div className="ws-fields">
        <label>
          Nombre
          <input required maxLength={80} value={draft.name} onChange={(e) => patch({ name: e.target.value })} placeholder="Poción de vida" />
        </label>
        <label>
          Precio ({currency})
          <input type="number" min={0} required value={draft.price} onChange={(e) => patch({ price: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} />
        </label>
        <label>
          Existencias (vacío: sin límite)
          <input type="number" min={0} value={draft.stock ?? ''} onChange={(e) => patch({ stock: optional(e.target.value) })} />
        </label>
        <label>
          Máximo por persona (vacío: sin límite)
          <input
            type="number"
            min={1}
            disabled={!draft.stackable}
            value={draft.stackable ? (draft.perUserLimit ?? '') : 1}
            onChange={(e) => patch({ perUserLimit: e.target.value === '' ? null : Math.max(1, Math.floor(Number(e.target.value) || 1)) })}
          />
        </label>
        <label>
          Orden
          <input type="number" min={0} value={draft.position} onChange={(e) => patch({ position: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} />
        </label>
      </div>
      <label>
        Descripción
        <textarea rows={2} maxLength={1000} value={draft.description} onChange={(e) => patch({ description: e.target.value })} />
      </label>
      <label>
        Imagen (enlace https://, opcional)
        <input type="url" maxLength={500} value={draft.imageUrl} onChange={(e) => patch({ imageUrl: e.target.value })} placeholder="https://…" />
      </label>
      <div className="row-actions">
        <label className="inline-check">
          <input type="checkbox" checked={draft.forSale} onChange={(e) => patch({ forSale: e.target.checked })} /> A la venta
        </label>
        <label className="inline-check">
          <input type="checkbox" checked={draft.stackable} onChange={(e) => patch({ stackable: e.target.checked })} /> Apilable (se puede tener
          más de uno)
        </label>
        <label className="inline-check">
          <input type="checkbox" checked={draft.transferable} onChange={(e) => patch({ transferable: e.target.checked })} /> Se puede dar a
          otros
        </label>
        <label className="inline-check">
          <input type="checkbox" checked={draft.consumable} onChange={(e) => patch({ consumable: e.target.checked })} /> Se puede usar (se
          gasta)
        </label>
      </div>
      {error && <p className="error">{error}</p>}
      <div className="ws-actions">
        <button type="submit" disabled={busy}>
          {busy ? 'Guardando…' : 'Guardar artículo'}
        </button>
        {onCancel && (
          <button type="button" className="secondary" onClick={onCancel}>
            Cancelar
          </button>
        )}
      </div>
    </form>
  );
}

function itemSummary(item: ShopItem): string {
  return [
    item.stock === null ? 'sin límite de existencias' : `quedan ${item.stock}`,
    item.stackable ? (item.perUserLimit ? `hasta ${item.perUserLimit} por persona` : 'apilable') : 'único',
    item.transferable ? 'se puede dar' : '',
    item.consumable ? 'se usa' : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

function ItemsTab({ currency }: { currency: string }) {
  const { notify, fail } = useWs();
  const [items, setItems] = useState<ShopItem[] | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [selected, setSelected] = useState<string | undefined>();
  const [filter, setFilter] = useState('');

  const load = useCallback(async () => {
    const result = await api<{ items: ShopItem[] }>('/shop/items');
    if (!result.ok) return setError(result.message);
    setItems(result.data.items);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function save(id: string | undefined, draft: ItemDraft): Promise<string | undefined> {
    const body = { ...draft, perUserLimit: draft.stackable ? draft.perUserLimit : null };
    const result = await api<{ item?: ShopItem }>(id ? `/shop/items/${id}` : '/shop/items', { method: id ? 'PATCH' : 'POST', body });
    if (!result.ok) return result.message;
    notify(id ? 'Artículo guardado' : `«${draft.name}» añadido a la tienda`);
    await load();
    if (!id) setSelected(result.data?.item?.id);
    return undefined;
  }

  async function remove(item: ShopItem) {
    if (!window.confirm(`¿Borrar «${item.name}»?`)) return;
    const result = await api(`/shop/items/${item.id}`, { method: 'DELETE' });
    if (!result.ok) return fail(result.message);
    notify(`«${item.name}» borrado`);
    setSelected(undefined);
    await load();
  }

  if (!items) return <WsLoading error={error} />;
  const needle = filter.trim().toLocaleLowerCase('es');
  const visible = items.filter((item) => !needle || item.name.toLocaleLowerCase('es').includes(needle));
  const current = selected === 'new' ? undefined : (items.find((item) => item.id === selected) ?? items[0]);

  return (
    <WsSplit
      list={
        <WsList
          title="Artículos"
          count={items.length}
          filter={filter}
          onFilter={items.length > 8 ? setFilter : undefined}
          filterPlaceholder="Buscar un artículo…"
          actions={
            <button type="button" className="ws-plain ws-icon-button" title="Artículo nuevo" aria-label="Artículo nuevo" onClick={() => setSelected('new')}>
              <Icon name="plus" size={16} />
            </button>
          }
        >
          <WsListGroup empty={items.length === 0 ? 'Todavía no hay artículos.' : 'Ninguno coincide.'}>
            {visible.map((item) => (
              <WsItem
                key={item.id}
                active={selected !== 'new' && current?.id === item.id}
                onSelect={() => setSelected(item.id)}
                label={item.name}
                meta={`${item.price} ${currency}${item.forSale ? '' : ' · no se vende'}`}
              />
            ))}
          </WsListGroup>
        </WsList>
      }
    >
      {selected === 'new' || !current ? (
        <WsPane title="Artículo nuevo">
          {items.length === 0 && selected !== 'new' && <p className="ws-muted">Todavía no hay artículos: crea el primero.</p>}
          <WsCard>
            <ItemForm
              initial={{ ...EMPTY_ITEM, position: items.length }}
              currency={currency}
              onSubmit={(draft) => save(undefined, draft)}
              onCancel={items.length > 0 ? () => setSelected(undefined) : undefined}
            />
          </WsCard>
        </WsPane>
      ) : (
        <WsPane
          key={current.id}
          title={current.name}
          meta={`${current.price} ${currency} · ${itemSummary(current)}`}
          actions={
            <button type="button" className="danger small" onClick={() => void remove(current)}>
              Borrar
            </button>
          }
        >
          <WsCard>
            <ItemForm initial={current} currency={currency} onSubmit={(draft) => save(current.id, draft)} />
          </WsCard>
        </WsPane>
      )}
    </WsSplit>
  );
}

// ---------- Ruleta ----------

interface WheelDraft {
  enabled: boolean;
  slots: { itemId: string; tier: WheelTier }[];
}

const toDraft = (wheel: WheelInfo): WheelDraft => ({ enabled: wheel.enabled, slots: wheel.slots.map(({ itemId, tier }) => ({ itemId, tier })) });

/** La ruleta del día: si está activa y qué artículo y clase lleva cada casilla. */
function WheelTab({ economyEnabled }: { economyEnabled: boolean }) {
  const { notify, fail } = useWs();
  const [items, setItems] = useState<ShopItem[]>([]);
  const [draft, setDraft] = useState<WheelDraft | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [saved, setSaved] = useState(true);
  const [busy, setBusy] = useState(false);

  const loadItems = useCallback(async () => {
    const result = await api<{ items: ShopItem[] }>('/shop/items');
    if (result.ok) setItems(result.data.items);
  }, []);

  useEffect(() => {
    void loadItems();
    void api<{ wheel: WheelInfo }>('/wheel').then((result) => (result.ok ? setDraft(toDraft(result.data.wheel)) : setError(result.message)));
  }, [loadItems]);

  if (!draft) return <WsLoading error={error} />;
  const patch = (changes: Partial<WheelDraft>) => {
    setSaved(false);
    setDraft({ ...draft, ...changes });
  };
  const setSlot = (index: number, changes: Partial<WheelDraft['slots'][number]>) =>
    patch({ slots: draft.slots.map((slot, i) => (i === index ? { ...slot, ...changes } : slot)) });
  const usable = items.filter((item) => item.stackable);
  const total = draft.slots.length;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    const result = await api<{ wheel: WheelInfo }>('/wheel', { method: 'PUT', body: draft });
    setBusy(false);
    if (!result.ok) return fail(result.message);
    setDraft(toDraft(result.data.wheel));
    setSaved(true);
    notify('Ruleta guardada');
  }

  async function fillExample() {
    setBusy(true);
    const result = await api<{ wheel: WheelInfo }>('/wheel/example', { method: 'POST' });
    setBusy(false);
    if (!result.ok) return fail(result.message);
    await loadItems();
    setDraft(toDraft(result.data.wheel));
    setSaved(true);
    notify('Los 24 objetos están en Artículos y en la ruleta. Actívala cuando quieras.');
  }

  return (
    <WsPane
      title="Ruleta del día"
      meta={saved ? 'Todo guardado' : 'Hay cambios sin guardar'}
      actions={
        <button type="submit" form="wheel-form" className="small" disabled={busy || saved}>
          {busy ? 'Guardando…' : 'Guardar'}
        </button>
      }
    >
      <form id="wheel-form" className="ws-page" onSubmit={save}>
        <WsCard title="General" hint="Cada miembro gira una vez cada 24 horas y el objeto va directo a su inventario. Para quitárselo cuando lo use: Saldos y entregas, con cantidad −1.">
          <label className="inline-check">
            <input type="checkbox" checked={draft.enabled} onChange={(e) => patch({ enabled: e.target.checked })} /> Ruleta activa
          </label>
          {!economyEnabled && <p className="error">No se verá hasta que actives los puntos, la tienda y los inventarios en Ajustes.</p>}
        </WsCard>
        <WsCard title={`Casillas (${total})`} hint="Todas tienen la misma probabilidad: para que algo salga más, ponlo en varias. Los objetos se crean y se cambian en Artículos.">
          {total === 0 ? (
            <p className="ws-muted">Todavía no hay casillas. Añádelas de una en una o empieza con los 24 objetos de ejemplo, que luego puedes cambiar.</p>
          ) : (
            <>
              <p className="ws-muted">
                {TIERS.map((tier) => `${TIER_LABELS[tier][1]}: ${draft.slots.filter((slot) => slot.tier === tier).length}`).join(' · ')}
              </p>
              <div className="ws-table wheel-slots">
                <table>
                  <thead>
                    <tr>
                      <th>N.º</th>
                      <th>Objeto</th>
                      <th>Clase</th>
                      <th aria-label="Quitar" />
                    </tr>
                  </thead>
                  <tbody>
                    {draft.slots.map((slot, index) => (
                      <tr key={index}>
                        <td>{index + 1}</td>
                        <td>
                          <select aria-label={`Objeto de la casilla ${index + 1}`} value={slot.itemId} onChange={(e) => setSlot(index, { itemId: e.target.value })}>
                            {usable.map((item) => (
                              <option key={item.id} value={item.id}>
                                {item.name}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td>
                          <select aria-label={`Clase de la casilla ${index + 1}`} value={slot.tier} onChange={(e) => setSlot(index, { tier: e.target.value as WheelTier })}>
                            {TIERS.map((tier) => (
                              <option key={tier} value={tier}>
                                {TIER_LABELS[tier][0]}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td>
                          <button type="button" className="secondary small" aria-label={`Quitar la casilla ${index + 1}`} onClick={() => patch({ slots: draft.slots.filter((_, i) => i !== index) })}>
                            Quitar
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          <div className="ws-actions">
            <button
              type="button"
              className="secondary small"
              disabled={usable.length === 0 || total >= 60}
              onClick={() => patch({ slots: [...draft.slots, { itemId: usable[0]!.id, tier: 'regular' }] })}
            >
              Añadir una casilla
            </button>
            {total === 0 && saved && (
              <button type="button" className="small" disabled={busy} onClick={() => void fillExample()}>
                Poner los 24 objetos de ejemplo
              </button>
            )}
          </div>
        </WsCard>
      </form>
    </WsPane>
  );
}

// ---------- Saldos y entregas ----------

function BalancesTab({ session, currency, onChanged }: { session: Session; currency: string; onChanged: () => void }) {
  const members = useMembers(session);
  const [items, setItems] = useState<ShopItem[]>([]);
  const [userId, setUserId] = useState('');
  const [amount, setAmount] = useState(0);
  const [note, setNote] = useState('');
  const [itemId, setItemId] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [itemNote, setItemNote] = useState('');
  const [filter, setFilter] = useState('');
  const { notify, fail } = useWs();

  useEffect(() => {
    void api<{ items: ShopItem[] }>('/shop/items').then((result) => result.ok && setItems(result.data.items));
  }, []);

  const name = members?.find((member) => member.userId === userId)?.displayName ?? '';

  async function adjust(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = await api<{ balance: number }>('/economy/adjust', { method: 'POST', body: { userId, amount, note } });
    if (!result.ok) return fail(result.message);
    notify(`Hecho: ${name} tiene ahora ${result.data.balance} ${currency}.`);
    setAmount(0);
    setNote('');
    onChanged();
  }

  async function grant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = await api<{ quantity: number }>('/inventory/grant', { method: 'POST', body: { userId, itemId, quantity, note: itemNote } });
    if (!result.ok) return fail(result.message);
    const item = items.find((entry) => entry.id === itemId)?.name ?? 'el artículo';
    notify(`Hecho: ${name} tiene ahora ${result.data.quantity} × ${item}.`);
    setQuantity(1);
    setItemNote('');
  }

  const needle = filter.trim().toLocaleLowerCase('es');
  const visible = (members ?? []).filter((member) => !needle || member.displayName.toLocaleLowerCase('es').includes(needle));

  return (
    <WsSplit
      list={
        <WsList title="Miembros" count={members?.length} filter={filter} onFilter={setFilter} filterPlaceholder="Buscar a alguien…" narrowLabel={name || 'Elige a un miembro'}>
          {!members ? (
            <p className="ws-empty">Cargando…</p>
          ) : (
            <WsListGroup empty="Nadie coincide.">
              {visible.map((member) => (
                <WsItem key={member.userId} active={member.userId === userId} onSelect={() => setUserId(member.userId)} label={member.displayName} />
              ))}
            </WsListGroup>
          )}
        </WsList>
      }
    >
      {!userId ? (
        <WsPane>
          <WsEmpty title="Elige a un miembro">
            <p>Para sumarle o quitarle {currency}, o entregarle o retirarle artículos. Todo queda en el registro.</p>
          </WsEmpty>
        </WsPane>
      ) : (
        <WsPane
          title={name}
          actions={
            <a className="ws-with-icon" href={`/inventario/${userId}`}>
              Ver su inventario <Icon name="external-link" size={13} />
            </a>
          }
        >
          <div className="ws-grid">
            <WsCard title={`Sumar o quitar ${currency}`}>
              <form className="form" onSubmit={adjust}>
                <div className="ws-fields">
                  <label>
                    Cantidad (negativa para quitar)
                    <input type="number" required value={amount} onChange={(e) => setAmount(Math.trunc(Number(e.target.value) || 0))} />
                  </label>
                  <label>
                    Motivo
                    <input maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Premio del concurso" />
                  </label>
                </div>
                <div className="ws-actions">
                  <button type="submit" className="small" disabled={amount === 0}>
                    Aplicar
                  </button>
                </div>
              </form>
            </WsCard>
            <WsCard title="Entregar o retirar un artículo" hint="No cobra ni toca las existencias de la tienda.">
              <form className="form" onSubmit={grant}>
                <div className="ws-fields">
                  <label>
                    Artículo
                    <select required value={itemId} onChange={(e) => setItemId(e.target.value)}>
                      <option value="">— elige —</option>
                      {items.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Cantidad (negativa para retirar)
                    <input type="number" required value={quantity} onChange={(e) => setQuantity(Math.trunc(Number(e.target.value) || 0))} />
                  </label>
                  <label>
                    Motivo
                    <input maxLength={300} value={itemNote} onChange={(e) => setItemNote(e.target.value)} />
                  </label>
                </div>
                <div className="ws-actions">
                  <button type="submit" className="small" disabled={quantity === 0 || !itemId}>
                    Aplicar
                  </button>
                </div>
              </form>
            </WsCard>
          </div>
        </WsPane>
      )}
    </WsSplit>
  );
}

// ---------- Registro ----------

function LogTab({ session, currency }: { session: Session; currency: string }) {
  const members = useMembers(session);
  const [userId, setUserId] = useState('');
  const [which, setWhich] = useState<'puntos' | 'inventario'>('puntos');
  const [ledger, setLedger] = useState<LedgerEntry[] | undefined>();
  const [movements, setMovements] = useState<InventoryMovement[] | undefined>();
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    const query = new URLSearchParams({ limit: '100' });
    if (userId) query.set('usuario', userId);
    setError(undefined);
    if (which === 'puntos') {
      void api<{ entries: LedgerEntry[] }>(`/economy/ledger?${query.toString()}`).then((result) => (result.ok ? setLedger(result.data.entries) : setError(result.message)));
    } else {
      void api<{ movements: InventoryMovement[] }>(`/inventory/movements?${query.toString()}`).then((result) =>
        result.ok ? setMovements(result.data.movements) : setError(result.message),
      );
    }
  }, [userId, which]);

  return (
    <WsPane
      title={which === 'puntos' ? `Movimientos de ${currency}` : 'Movimientos de inventario'}
      meta="los 100 últimos"
      actions={
        <>
        <select value={which} onChange={(e) => setWhich(e.target.value as 'puntos' | 'inventario')} aria-label="Qué registro">
          <option value="puntos">Movimientos de {currency}</option>
          <option value="inventario">Movimientos de inventario</option>
        </select>
        <select value={userId} onChange={(e) => setUserId(e.target.value)} aria-label="De quién">
          <option value="">De todos</option>
          {(members ?? []).map((member) => (
            <option key={member.userId} value={member.userId}>
              {member.displayName}
            </option>
          ))}
        </select>
        </>
      }
    >
      {error && <p className="error">{error}</p>}
      <WsCard>
      <div className="ws-table">
        {which === 'puntos' ? (
          <table>
            <thead>
              <tr>
                <th>Fecha</th>
                <th>Quién</th>
                <th>Qué</th>
                <th>Cantidad</th>
                <th>Nota</th>
              </tr>
            </thead>
            <tbody>
              {(ledger ?? []).map((entry) => (
                <tr key={entry.id}>
                  <td>{formatDate(entry.createdAt)}</td>
                  <td>{entry.userName ?? 'Usuario eliminado'}</td>
                  <td>{KIND_LABELS[entry.kind] ?? entry.kind}</td>
                  <td className={entry.amount < 0 ? 'economy-negative' : 'economy-positive'}>
                    {entry.amount > 0 ? '+' : ''}
                    {entry.amount}
                  </td>
                  <td>
                    {entry.note}
                    {entry.createdByName && entry.kind === 'ajuste' ? <span className="muted"> · por {entry.createdByName}</span> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Fecha</th>
                <th>Quién</th>
                <th>Qué</th>
                <th>Artículo</th>
                <th>Nota</th>
              </tr>
            </thead>
            <tbody>
              {(movements ?? []).map((movement) => (
                <tr key={movement.id}>
                  <td>{formatDate(movement.createdAt)}</td>
                  <td>{movement.userName ?? 'Usuario eliminado'}</td>
                  <td>
                    {KIND_LABELS[movement.kind] ?? movement.kind}
                    {movement.otherUserName ? ` ${movement.kind === 'envio' ? 'a' : 'de'} ${movement.otherUserName}` : ''}
                  </td>
                  <td>
                    {movement.quantity > 0 ? '+' : ''}
                    {movement.quantity} × {movement.itemName}
                  </td>
                  <td>
                    {movement.note}
                    {movement.createdByName && (movement.kind === 'entrega' || movement.kind === 'retirada') ? (
                      <span className="muted"> · por {movement.createdByName}</span>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      </WsCard>
    </WsPane>
  );
}

/**
 * Administración › Puntos y tienda: ajustes (puntos por tema y respuesta, por foro, límites), los
 * artículos de la tienda, ajustes de saldo y entregas, y el registro de todo.
 */
export function EconomyAdmin({ session }: { session: Session }) {
  const { info, refresh } = useEconomy();
  const [tab, setTab] = useState<Tab>('ajustes');
  const currency = info?.settings.currency ?? 'puntos';
  const help = (
    <>
      <p>
        Los miembros ganan {currency} al publicar y los gastan en la tienda; lo comprado va a su inventario, donde pueden usarlo o darlo. Todo
        queda registrado y se comprueba en el servidor.
      </p>
      <p>
        <strong>Ajustes</strong>: cuánto da cada tema y respuesta (en general o por foro), límites y rangos. <strong>Artículos</strong>: lo que
        hay en la tienda. <strong>Ruleta</strong>: qué puede tocar en el giro diario. <strong>Saldos y entregas</strong>: sumar o quitar {currency} y entregar artículos a mano. <strong>Registro</strong>:
        todos los movimientos.
      </p>
    </>
  );
  return (
    <Workspace
      title="Puntos y tienda"
      help={help}
      tabs={[
        { key: 'ajustes', label: 'Ajustes' },
        { key: 'articulos', label: 'Artículos' },
        { key: 'ruleta', label: 'Ruleta' },
        { key: 'saldos', label: 'Saldos y entregas' },
        { key: 'registro', label: 'Registro' },
      ]}
      tab={tab}
      onTab={setTab}
      extra={
        info && (
          <span className={info.settings.enabled ? 'ws-chip' : 'ws-chip alert'} title={info.settings.enabled ? undefined : 'Actívalos en Ajustes cuando la tienda esté lista'}>
            {info.settings.enabled ? 'Activos' : 'Desactivados'}
          </span>
        )
      }
    >
      {tab === 'ajustes' && <SettingsTab onSaved={refresh} />}
      {tab === 'articulos' && <ItemsTab currency={currency} />}
      {tab === 'ruleta' && <WheelTab economyEnabled={Boolean(info?.settings.enabled)} />}
      {tab === 'saldos' && <BalancesTab session={session} currency={currency} onChanged={refresh} />}
      {tab === 'registro' && <LogTab session={session} currency={currency} />}
    </Workspace>
  );
}
