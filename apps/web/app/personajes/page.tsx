'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { Avatar } from '../../components/Avatar';
import { forgetMyCharacters } from '../../components/CharacterPicker';
import { CommunityShell } from '../../components/CommunityShell';
import { api, type Character } from '../../lib/api';
import { characterHref, useShortLinks } from '../../lib/shortLinks';

export default function CharactersPage() {
  return (
    <CommunityShell>
      {() => (
        <>
          <p className="crumbs">
            <Link href="/">Inicio</Link>
            {' › Mis personajes'}
          </p>
          <MyCharacters />
        </>
      )}
    </CommunityShell>
  );
}

const EMPTY = { name: '', avatarUrl: '', signature: '', bio: '' };

function MyCharacters() {
  useShortLinks();
  const [characters, setCharacters] = useState<Character[] | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [editing, setEditing] = useState<string | 'new' | undefined>();
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(false);

  async function load() {
    const result = await api<{ characters: Character[] }>('/characters');
    if (!result.ok) return setError(result.message);
    setCharacters(result.data.characters);
  }

  useEffect(() => {
    void load();
  }, []);

  function start(character?: Character) {
    setError(undefined);
    setEditing(character?.id ?? 'new');
    setForm(character ? { name: character.name, avatarUrl: character.avatarUrl, signature: character.signature, bio: character.bio } : EMPTY);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    const result =
      editing === 'new'
        ? await api('/characters', { method: 'POST', body: form })
        : await api(`/characters/${editing}`, { method: 'PATCH', body: form });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    forgetMyCharacters();
    setEditing(undefined);
    await load();
  }

  async function remove(character: Character) {
    if (!window.confirm(`¿Borrar a ${character.name}? Sus mensajes pasarán a mostrarse con tu cuenta.`)) return;
    const result = await api(`/characters/${character.id}`, { method: 'DELETE' });
    if (!result.ok) return setError(result.message);
    forgetMyCharacters();
    await load();
  }

  const preview = form.avatarUrl.trim().startsWith('https://') ? form.avatarUrl.trim() : '';

  return (
    <>
      <h2 className="page-title">Mis personajes</h2>
      <p className="muted">
        Tus personajes en esta comunidad. Al escribir un mensaje eliges si lo haces como tú o como uno de ellos; el mensaje
        muestra el personaje y, más pequeño, tu cuenta. Mencionar @NombreDelPersonaje te avisa a ti.
      </p>
      {error && <p className="error">{error}</p>}
      <div className="card">
        {!characters && !error && <p className="notice">Cargando…</p>}
        {characters?.length === 0 && <p className="notice">Todavía no tienes personajes.</p>}
        {characters && characters.length > 0 && (
          <ul className="notice-list">
            {characters.map((character) => (
              <li key={character.id} className="notice-item">
                <Avatar name={character.name} url={character.avatarUrl} size="sm" />
                <Link href={characterHref(character.id)}>{character.name}</Link>
                <span className="row-actions" style={{ marginLeft: 'auto' }}>
                  <button type="button" className="secondary small" onClick={() => start(character)}>
                    Editar
                  </button>
                  <button type="button" className="secondary small" onClick={() => void remove(character)}>
                    Borrar
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {editing ? (
        <>
          <h2>{editing === 'new' ? 'Nuevo personaje' : 'Editar personaje'}</h2>
          <form className="card form" onSubmit={save}>
            <label>
              Nombre
              <input required maxLength={64} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </label>
            <div className="avatar-field">
              <Avatar name={form.name} url={preview} size="lg" />
              <label>
                URL del avatar
                <input
                  type="url"
                  maxLength={500}
                  placeholder="https://… (vacío = inicial)"
                  value={form.avatarUrl}
                  onChange={(e) => setForm({ ...form, avatarUrl: e.target.value })}
                />
              </label>
            </div>
            <label>
              Firma ({form.signature.length}/300)
              <textarea rows={2} maxLength={300} value={form.signature} onChange={(e) => setForm({ ...form, signature: e.target.value })} />
            </label>
            <label>
              Descripción ({form.bio.length}/2000)
              <textarea rows={5} maxLength={2000} value={form.bio} onChange={(e) => setForm({ ...form, bio: e.target.value })} />
            </label>
            <div className="row-actions">
              <button type="submit" disabled={busy}>
                {busy ? 'Guardando…' : 'Guardar'}
              </button>
              <button type="button" className="secondary" onClick={() => setEditing(undefined)}>
                Cancelar
              </button>
            </div>
          </form>
        </>
      ) : (
        <p>
          <button type="button" onClick={() => start()}>
            Crear un personaje
          </button>
        </p>
      )}
    </>
  );
}
