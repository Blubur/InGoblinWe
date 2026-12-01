'use client';

import { useEffect, useRef } from 'react';
import { basicSetup, EditorView } from 'codemirror';
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { sass } from '@codemirror/lang-sass';

/** Lenguaje de CodeMirror según la extensión del archivo. */
export function languageFor(path: string) {
  const extension = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  switch (extension) {
    case 'css':
      return [css()];
    case 'scss':
      return [sass({ indented: false })];
    case 'js':
      return [javascript()];
    case 'json':
      return [json()];
    case 'md':
      return [markdown()];
    case 'html':
    case 'svg':
      return [html({ autoCloseTags: true, matchClosingTags: true })];
    default:
      return [];
  }
}

/**
 * Editor de un archivo de personalización (CodeMirror 6): colores según el lenguaje, números de
 * línea, autocompletado, plegado, buscar y reemplazar (Ctrl+F / Ctrl+H) y Ctrl+S para guardar.
 * Se monta uno por archivo (key = id), y solo en el navegador (next/dynamic con ssr: false).
 */
export default function CodeFileEditor({
  path,
  value,
  onChange,
  onSave,
  insert,
}: {
  path: string;
  value: string;
  onChange: (content: string) => void;
  onSave: () => void;
  /** Texto que insertar donde está el cursor (cambia id para insertar otra vez). */
  insert?: { text: string; id: number };
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const latest = useRef({ onChange, onSave });
  latest.current = { onChange, onSave };

  useEffect(() => {
    if (!host.current) return;
    const editor = new EditorView({
      doc: value,
      parent: host.current,
      extensions: [
        basicSetup,
        ...languageFor(path),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) latest.current.onChange(update.state.doc.toString());
        }),
      ],
    });
    view.current = editor;
    // Ctrl+S / Cmd+S guarda en vez de abrir el «Guardar página» del navegador.
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        latest.current.onSave();
      }
    };
    const node = host.current;
    node.addEventListener('keydown', onKey);
    editor.focus();
    return () => {
      node.removeEventListener('keydown', onKey);
      editor.destroy();
      view.current = null;
    };
    // Se crea una vez por archivo; los cambios de fuera se aplican abajo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Si el contenido cambia desde fuera (restaurar una versión), se sustituye el documento.
  useEffect(() => {
    const editor = view.current;
    if (editor && editor.state.doc.toString() !== value) {
      editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: value } });
    }
  }, [value]);

  // Insertar (por ejemplo, una variable del panel «Variables») en la posición del cursor.
  useEffect(() => {
    const editor = view.current;
    if (!editor || !insert) return;
    editor.dispatch(editor.state.replaceSelection(insert.text));
    editor.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [insert?.id]);

  return <div ref={host} className="code-editor file-editor" />;
}
