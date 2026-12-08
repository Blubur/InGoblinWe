'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { api, type TopicPrefix } from '../lib/api';
import { Icon } from './Icon';
import { PrefixBadge } from './PrefixBadge';
import { Workspace, WsCard, WsEmpty, WsItem, WsList, WsListGroup, WsLoading, WsPane, WsSplit, useWs } from './admin/Workspace';

/** Prefijos de tema de la comunidad: la lista (en su orden) a la izquierda y el elegido a la derecha. */
export function PrefixesAdmin() {
  const [prefixes, setPrefixes] = useState<TopicPrefix[] | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [selected, setSelected] = useState<string | undefined>();

  async function load() {
    const result = await api<{ prefixes: TopicPrefix[] }>('/prefixes');
    if (!result.ok) return setError(result.message);
    setPrefixes(result.data.prefixes);
  }

  useEffect(() => {
    void load();
  }, []);

  const current = selected === 'new' ? undefined : (prefixes?.find((p) => p.id === selected) ?? (selected === undefined ? prefixes?.[0] : undefined));

  const help = (
    <>
      <p>Etiquetas como [Abierta], [Privada] o [Trama] que se eligen al crear un tema y sirven para filtrar los foros.</p>
      <p>El orden de la lista es el orden en que salen al elegir prefijo. Borrar uno deja sin prefijo los temas que lo llevan.</p>
    </>
  );

  return (
    <Workspace
      title="Prefijos de tema"
      help={help}
      actions={
        <button type="button" className="small" onClick={() => setSelected('new')}>
          Nuevo prefijo
        </button>
      }
    >
      {!prefixes ? (
        <WsLoading error={error} />
      ) : (
        <WsSplit
          list={
            <WsList
              title="Prefijos"
              count={prefixes.length}
              actions={
                <button type="button" className="ws-plain ws-icon-button" title="Nuevo prefijo" aria-label="Nuevo prefijo" onClick={() => setSelected('new')}>
                  <Icon name="plus" size={16} />
                </button>
              }
            >
              <WsListGroup empty="Todavía no hay prefijos.">
                {prefixes.map((prefix) => (
                  <WsItem
                    key={prefix.id}
                    active={current?.id === prefix.id}
                    onSelect={() => setSelected(prefix.id)}
                    label={<PrefixBadge name={prefix.name} color={prefix.color} />}
                  />
                ))}
              </WsListGroup>
            </WsList>
          }
        >
          {selected === 'new' ? (
            <NewPrefixPane
              position={prefixes.length}
              onCreated={async (id) => {
                await load();
                setSelected(id);
              }}
              onCancel={() => setSelected(undefined)}
            />
          ) : current ? (
            <PrefixPane
              key={current.id}
              prefix={current}
              prefixes={prefixes}
              onChanged={load}
              onDeleted={async () => {
                await load();
                setSelected(undefined);
              }}
            />
          ) : (
            <WsPane>
              <WsEmpty title="Todavía no hay prefijos">
                <p>Crea el primero con «Nuevo prefijo».</p>
              </WsEmpty>
            </WsPane>
          )}
        </WsSplit>
      )}
    </Workspace>
  );
}

function PrefixForm({
  initialName,
  initialColor,
  submitLabel,
  busy,
  onSubmit,
  onCancel,
}: {
  initialName: string;
  initialColor: string;
  submitLabel: string;
  busy: boolean;
  onSubmit: (name: string, color: string) => void;
  onCancel?: () => void;
}) {
  const [name, setName] = useState(initialName);
  const [color, setColor] = useState(initialColor);
  const dirty = name !== initialName || color !== initialColor;
  return (
    <form
      className="form"
      onSubmit={(event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        onSubmit(name.trim(), color);
      }}
    >
      <div className="ws-fields">
        <label>
          Nombre
          <input required maxLength={40} value={name} onChange={(e) => setName(e.target.value)} placeholder="Abierta" />
        </label>
        <label>
          Color
          <input type="color" value={color} onChange={(e) => setColor(e.target.value)} />
        </label>
      </div>
      <p>
        Así se verá: <PrefixBadge name={name || 'Prefijo'} color={color} />
      </p>
      <div className="ws-actions">
        <button type="submit" disabled={busy || !dirty || !name.trim()}>
          {submitLabel}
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

function NewPrefixPane({ position, onCreated, onCancel }: { position: number; onCreated: (id?: string) => Promise<void>; onCancel: () => void }) {
  const { notify, fail } = useWs();
  const [busy, setBusy] = useState(false);
  return (
    <WsPane title="Nuevo prefijo">
      <WsCard>
        <PrefixForm
          initialName=""
          initialColor="#4f7f63"
          submitLabel={busy ? 'Creando…' : 'Crear prefijo'}
          busy={busy}
          onCancel={onCancel}
          onSubmit={async (name, color) => {
            setBusy(true);
            const result = await api<{ prefix?: TopicPrefix }>('/prefixes', { method: 'POST', body: { name, color, position } });
            setBusy(false);
            if (!result.ok) return fail(result.message);
            notify(`Prefijo «${name}» creado`);
            await onCreated(result.data?.prefix?.id);
          }}
        />
      </WsCard>
    </WsPane>
  );
}

function PrefixPane({
  prefix,
  prefixes,
  onChanged,
  onDeleted,
}: {
  prefix: TopicPrefix;
  prefixes: TopicPrefix[];
  onChanged: () => Promise<void>;
  onDeleted: () => Promise<void>;
}) {
  const { notify, fail } = useWs();
  const [busy, setBusy] = useState(false);
  const index = prefixes.findIndex((p) => p.id === prefix.id);

  /** Lo mueve un puesto: se renumeran todos (0, 1, 2…). */
  async function move(delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= prefixes.length) return;
    const order = [...prefixes];
    [order[index], order[target]] = [order[target]!, order[index]!];
    setBusy(true);
    for (const [position, item] of order.entries()) {
      if (item.position === position) continue;
      const result = await api(`/prefixes/${item.id}`, { method: 'PATCH', body: { position } });
      if (!result.ok) {
        setBusy(false);
        return fail(result.message);
      }
    }
    setBusy(false);
    await onChanged();
  }

  async function remove() {
    if (!window.confirm(`¿Borrar el prefijo «${prefix.name}»? Los temas que lo llevan se quedarán sin prefijo.`)) return;
    const result = await api(`/prefixes/${prefix.id}`, { method: 'DELETE' });
    if (!result.ok) return fail(result.message);
    notify(`Prefijo «${prefix.name}» borrado`);
    await onDeleted();
  }

  return (
    <WsPane
      title={<PrefixBadge name={prefix.name} color={prefix.color} />}
      meta={`puesto ${index + 1} de ${prefixes.length}`}
      actions={
        <>
          <button type="button" className="secondary small" disabled={busy || index <= 0} onClick={() => void move(-1)}>
            Subir
          </button>
          <button type="button" className="secondary small" disabled={busy || index >= prefixes.length - 1} onClick={() => void move(1)}>
            Bajar
          </button>
        </>
      }
    >
      <WsCard title="Datos">
        <PrefixForm
          initialName={prefix.name}
          initialColor={prefix.color}
          submitLabel="Guardar"
          busy={busy}
          onSubmit={async (name, color) => {
            setBusy(true);
            const result = await api(`/prefixes/${prefix.id}`, { method: 'PATCH', body: { name, color } });
            setBusy(false);
            if (!result.ok) return fail(result.message);
            notify('Cambios guardados');
            await onChanged();
          }}
        />
      </WsCard>
      <WsCard title="Borrar el prefijo" className="danger-zone" hint="Los temas que lo llevan se quedarán sin prefijo.">
        <button type="button" className="danger small" onClick={() => void remove()}>
          Borrar «{prefix.name}»
        </button>
      </WsCard>
    </WsPane>
  );
}
