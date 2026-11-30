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

/**
 * Modo visual. No limpia nada: deja pasar todo el HTML (también style con grid/flex y los
 * <script src>) para que la pestaña HTML y la visual no se peleen. La limpieza de verdad la hace la
 * API al guardar.
 */
export default function TinyEditor({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (html: string) => void;
  disabled?: boolean;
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
