'use client';

// TinyMCE alojado por nosotros (licencia GPL, sin cuenta ni clave de pago). Este archivo solo se
// carga en el navegador (ver PostEditor: next/dynamic con ssr: false).
import 'tinymce/tinymce';
import 'tinymce/models/dom/model';
import 'tinymce/themes/silver';
import 'tinymce/icons/default';
import 'tinymce/skins/ui/oxide/skin.js';
import 'tinymce/skins/ui/oxide/content.js';
import 'tinymce/skins/content/default/content.js';
import 'tinymce/plugins/advlist';
import 'tinymce/plugins/autolink';
import 'tinymce/plugins/autoresize';
import 'tinymce/plugins/charmap';
import 'tinymce/plugins/image';
import 'tinymce/plugins/link';
import 'tinymce/plugins/lists';
import 'tinymce/plugins/searchreplace';
import 'tinymce/plugins/table';
import 'tinymce/plugins/visualblocks';
import 'tinymce/plugins/wordcount';
import 'tinymce-i18n/langs7/es.js';
import { Editor } from '@tinymce/tinymce-react';
import { api } from '../lib/api';

interface MentionName {
  name: string;
  kind: 'account' | 'character';
  owner?: string;
}

// Nombres para @menciones: se piden una vez por página y se comparten entre editores.
let mentionNames: Promise<MentionName[]> | undefined;
function loadMentionNames(): Promise<MentionName[]> {
  mentionNames ??= api<{ names: MentionName[] }>('/mention-names').then((result) => {
    if (result.ok) return result.data.names;
    mentionNames = undefined; // Se reintenta la próxima vez.
    return [];
  });
  return mentionNames;
}

/** Hasta 10 nombres que contienen lo escrito tras @ (primero los que empiezan así). */
function matchNames(names: MentionName[], pattern: string): MentionName[] {
  const q = pattern.trim().toLowerCase();
  const scored = names
    .map((n) => ({ n, at: n.name.toLowerCase().indexOf(q) }))
    .filter((x) => x.at >= 0)
    .sort((a, b) => (a.at === 0 ? 0 : 1) - (b.at === 0 ? 0 : 1) || a.n.name.localeCompare(b.n.name, 'es'));
  return scored.slice(0, 10).map((x) => x.n);
}

/**
 * Modo visual. Al escribir @ salen las cuentas y personajes de la comunidad que coinciden; al
 * elegir uno se escribe @Nombre completo (así la API reconoce la mención). mentions=false lo
 * desactiva (en los mensajes privados las menciones no avisan).
 *
 * No limpia nada: deja pasar todo el HTML (también style con grid/flex y los
 * <script src>) para que la pestaña HTML y la visual no se peleen. La limpieza de verdad la hace la
 * API al guardar.
 */
export default function TinyEditor({
  value,
  onChange,
  disabled,
  mentions = true,
}: {
  value: string;
  onChange: (html: string) => void;
  disabled?: boolean;
  mentions?: boolean;
}) {
  return (
    <Editor
      licenseKey="gpl"
      value={value}
      disabled={disabled}
      onEditorChange={(html: string) => onChange(html)}
      init={{
        skin_url: 'default',
        content_css: 'default',
        language: 'es',
        menubar: false,
        promotion: false,
        min_height: 220,
        max_height: 640,
        autoresize_bottom_margin: 16,
        plugins: 'advlist autolink autoresize charmap image link lists searchreplace table visualblocks wordcount',
        toolbar:
          'undo redo | blocks | bold italic underline strikethrough | forecolor backcolor | ' +
          'alignleft aligncenter alignright alignjustify | bullist numlist outdent indent | ' +
          'link image table blockquote | charmap searchreplace visualblocks | removeformat',
        block_formats: 'Párrafo=p; Título 2=h2; Título 3=h3; Título 4=h4; Código=pre',
        // Todo el HTML pasa: la lista blanca está en el servidor.
        valid_elements: '*[*]',
        extended_valid_elements: 'script[src|async|defer],link[href|rel|media]',
        valid_children: '+body[script|link],+div[script|link],+p[script|link]',
        // Las imágenes van por enlace (alojadas fuera): nada de subir ni pegar imágenes en base64.
        image_uploadtab: false,
        paste_data_images: false,
        automatic_uploads: false,
        image_advtab: true,
        link_default_target: '_blank',
        link_assume_external_targets: 'https',
        convert_urls: false,
        relative_urls: false,
        browser_spellcheck: true,
        contextmenu: false,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        setup: (editor: any) => {
          if (!mentions) return;
          editor.ui.registry.addAutocompleter('menciones', {
            trigger: '@',
            minChars: 1,
            columns: 1,
            fetch: async (pattern: string) =>
              matchNames(await loadMentionNames(), pattern).map((n) => ({
                type: 'autocompleteitem',
                value: n.name,
                text: n.kind === 'character' ? `${n.name} · personaje de ${n.owner}` : n.name,
              })),
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            onAction: (autocompleteApi: any, range: Range, value: string) => {
              editor.selection.setRng(range);
              editor.insertContent(`@${editor.dom.encode(value)}&nbsp;`);
              autocompleteApi.hide();
            },
          });
        },
        // Dentro del editor, los bloques de código y las citas se ven como en el mensaje publicado.
        content_style:
          "pre{padding:12px 14px;border:1px solid #b6d6bb;border-radius:10px;background:#f6f3ec;font:13px/1.5 ui-monospace,'Cascadia Code',Consolas,Menlo,monospace;white-space:pre-wrap}" +
          "code{font-family:ui-monospace,'Cascadia Code',Consolas,Menlo,monospace;background:#efeadd;padding:1px 4px;border-radius:5px}" +
          'blockquote{margin:8px 0;padding:6px 14px;border-left:4px solid #b6d6bb;background:#dff0e0}' +
          '.cita-autor{font-weight:700;font-size:.85em;color:#5b7566;margin:0 0 4px}',
      }}
    />
  );
}
