import { bbcodeToHtml } from '../lib/bbcode';
import type { ProfileField } from '../lib/api';
import { Icon, type IconName } from './Icon';

/** Valor de un campo personalizado según su tipo. compact: versión corta para el miniperfil. */
export function FieldValue({ field, value, compact }: { field: ProfileField; value: string; compact?: boolean }) {
  switch (field.kind) {
    case 'url':
      return (
        <a href={value} target="_blank" rel="nofollow ugc noopener noreferrer">
          {compact ? new URL(value).hostname : value}
        </a>
      );
    case 'icon_link':
      return (
        <a href={value} target="_blank" rel="nofollow ugc noopener noreferrer" className="field-icon" title={field.name} aria-label={field.name}>
          <Icon name={(field.icon || 'link') as IconName} size={18} />
        </a>
      );
    case 'long_text':
      return (
        // El BBCode se convierte en HTML seguro (texto escapado; solo etiquetas conocidas).
        <div
          className={compact ? 'field-long compact' : 'field-long'}
          dangerouslySetInnerHTML={{ __html: bbcodeToHtml(value) }}
        />
      );
    default:
      return <span>{value}</span>;
  }
}

/** Lista de campos con valor: etiqueta y valor; los «enlace con icono» van juntos en una fila. */
export function FieldList({
  fields,
  values,
  compact,
}: {
  fields: ProfileField[];
  values: { fieldId: string; value: string }[];
  compact?: boolean;
}) {
  const byId = new Map(values.map((value) => [value.fieldId, value.value]));
  const shown = fields.filter((field) => byId.has(field.id) && (!compact || field.showInMiniprofile));
  const icons = shown.filter((field) => field.kind === 'icon_link');
  const rows = shown.filter((field) => field.kind !== 'icon_link');
  if (shown.length === 0) return null;
  return (
    <div className={compact ? 'field-list compact' : 'field-list'}>
      {rows.map((field) => (
        <div key={field.id} className={field.kind === 'long_text' ? 'field-row long' : 'field-row'}>
          <span className="field-name">{field.name}</span>
          <FieldValue field={field} value={byId.get(field.id)!} compact={compact} />
        </div>
      ))}
      {icons.length > 0 && (
        <div className="field-icons">
          {icons.map((field) => (
            <FieldValue key={field.id} field={field} value={byId.get(field.id)!} compact={compact} />
          ))}
        </div>
      )}
    </div>
  );
}
