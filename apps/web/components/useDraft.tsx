'use client';

import { useEffect, useRef, useState } from 'react';

const PREFIX = 'goblins-borrador:';
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export interface Draft {
  /** Si al entrar se recuperó un borrador guardado. */
  restored: boolean;
  /** Borra el borrador guardado (al publicar o al descartarlo). */
  clear: () => void;
  /** Descarta el borrador recuperado y deja el campo vacío. */
  discard: () => void;
}

/**
 * Borrador automático en el navegador (localStorage), por comunidad y por formulario: se guarda
 * poco después de dejar de escribir y se recupera al volver si el campo está vacío. key null =
 * desactivado (por ejemplo, mientras no se está editando).
 */
export function useDraft(key: string | null, value: string, setValue: (value: string) => void): Draft {
  const [restored, setRestored] = useState(false);
  const loadedKey = useRef<string | null>(null);
  const storageKey = key ? `${PREFIX}${typeof window === 'undefined' ? '' : window.location.host}:${key}` : null;

  // Recuperar al activarse la clave.
  useEffect(() => {
    if (!storageKey || loadedKey.current === storageKey) return;
    loadedKey.current = storageKey;
    try {
      const saved = window.localStorage.getItem(storageKey);
      if (!saved) return;
      const { text, at } = JSON.parse(saved) as { text?: string; at?: number };
      if (!text || !at || Date.now() - at > MAX_AGE_MS) {
        window.localStorage.removeItem(storageKey);
        return;
      }
      if (text !== value) {
        setValue(text);
        setRestored(true);
      }
    } catch {
      // Sin almacenamiento (modo privado estricto…): no hay borradores, sin más.
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);

  // Guardar mientras se escribe.
  useEffect(() => {
    if (!storageKey || loadedKey.current !== storageKey) return;
    const timer = window.setTimeout(() => {
      try {
        const empty = value.replace(/<[^>]*>|&nbsp;|\s/g, '') === '';
        if (empty) window.localStorage.removeItem(storageKey);
        else window.localStorage.setItem(storageKey, JSON.stringify({ text: value, at: Date.now() }));
      } catch {
        // Lleno o no disponible: se ignora.
      }
    }, 800);
    return () => window.clearTimeout(timer);
  }, [storageKey, value]);

  function clear() {
    setRestored(false);
    if (!storageKey) return;
    try {
      window.localStorage.removeItem(storageKey);
    } catch {
      // nada
    }
  }

  return {
    restored,
    clear,
    discard() {
      clear();
      setValue('');
    },
  };
}

/** Aviso de borrador recuperado, con opción de descartarlo. */
export function DraftNotice({ draft }: { draft: Draft }) {
  if (!draft.restored) return null;
  return (
    <p className="notice draft-notice">
      Se ha recuperado un borrador que no llegaste a publicar.{' '}
      <button type="button" className="link-button" onClick={draft.discard}>
        Descartarlo
      </button>
    </p>
  );
}
