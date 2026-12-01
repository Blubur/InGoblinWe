'use client';

import { useEffect, useRef } from 'react';
import { basicSetup, EditorView } from 'codemirror';
import { MergeView } from '@codemirror/merge';
import { languageFor } from './CodeFileEditor';

/**
 * Comparación lado a lado (solo lectura): a la izquierda una versión guardada, a la derecha lo
 * que hay ahora en el editor. Las líneas cambiadas se resaltan.
 */
export default function VersionDiff({ path, before, after }: { path: string; before: string; after: string }) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!host.current) return;
    const readOnly = [basicSetup, ...languageFor(path), EditorView.editable.of(false), EditorView.lineWrapping];
    const merge = new MergeView({
      a: { doc: before, extensions: readOnly },
      b: { doc: after, extensions: readOnly },
      parent: host.current,
      collapseUnchanged: { margin: 3, minSize: 6 },
    });
    return () => merge.destroy();
  }, [path, before, after]);

  return <div ref={host} className="code-editor version-diff" />;
}
