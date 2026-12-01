'use client';

import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';
import { SandboxedHtml } from './PostBody';
import { SnippetsPanel } from './SnippetsPanel';

// Los dos editores tocan window: se cargan solo en el navegador.
const TinyEditor = dynamic(() => import('./TinyEditor'), {
  ssr: false,
  loading: () => <p className="notice">Cargando el editor…</p>,
});
const HtmlCodeEditor = dynamic(() => import('./HtmlCodeEditor'), {
  ssr: false,
  loading: () => <p className="notice">Cargando el editor de código…</p>,
});

type Mode = 'visual' | 'html';

/**
 * Editor de mensajes con dos pestañas sobre el mismo HTML:
 * - Visual: TinyMCE (botones de formato, enlaces, imágenes por enlace, tablas…).
 * - HTML: código con colores y autocompletado, y al lado la vista previa en directo.
 * Lo que no se admite (etiquetas peligrosas, scripts sin permiso…) lo quita la API al guardar.
 */
export function PostEditor({
  value,
  onChange,
  disabled,
  mentions = true,
}: {
  value: string;
  onChange: (html: string) => void;
  disabled?: boolean;
  /** Autocompletar @menciones en el modo visual (no en los privados, donde no avisan). */
  mentions?: boolean;
}) {
  const [mode, setMode] = useState<Mode>('visual');
  const [showSnippets, setShowSnippets] = useState(false);
  const [preview, setPreview] = useState(value);

  // La vista previa se refresca poco después de dejar de escribir, no en cada tecla.
  useEffect(() => {
    if (mode !== 'html') return;
    const timer = window.setTimeout(() => setPreview(value), 300);
    return () => window.clearTimeout(timer);
  }, [value, mode]);

  return (
    <div className="post-editor">
      <div className="editor-tabs" role="tablist" aria-label="Modo del editor">
        {(['visual', 'html'] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={mode === tab}
            className={mode === tab ? 'tab active' : 'tab'}
            onClick={() => {
              setPreview(value);
              setMode(tab);
            }}
          >
            {tab === 'visual' ? 'Visual' : 'HTML'}
          </button>
        ))}
        <button
          type="button"
          className={showSnippets ? 'tab active' : 'tab'}
          aria-expanded={showSnippets}
          onClick={() => setShowSnippets(!showSnippets)}
        >
          Mis códigos
        </button>
      </div>
      {showSnippets && <SnippetsPanel value={value} onInsert={(html) => onChange(value + html)} />}
      {mode === 'visual' ? (
        <TinyEditor value={value} onChange={onChange} disabled={disabled} mentions={mentions} />
      ) : (
        <div className="html-split">
          <HtmlCodeEditor value={value} onChange={onChange} />
          <div className="html-preview">
            <small className="muted">Vista previa (los scripts no se ejecutan aquí)</small>
            <SandboxedHtml html={preview} />
          </div>
        </div>
      )}
    </div>
  );
}
