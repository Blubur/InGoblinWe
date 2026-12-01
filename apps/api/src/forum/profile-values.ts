import { BadRequestException } from '@nestjs/common';
import type { ProfileField, ProfileFieldTarget, ProfileFieldValue } from '@goblins/database';

/** Iconos de Lucide que puede elegir el administrador para los campos «enlace con icono». */
export const FIELD_ICONS = [
  'link',
  'globe',
  'book-open',
  'scroll-text',
  'music',
  'image',
  'map',
  'swords',
  'shield',
  'star',
  'heart',
  'feather',
  'dices',
  'message-circle',
  'user',
] as const;

function isHttpsUrl(value: string): boolean {
  if (/\s/.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname !== '' && url.username === '' && url.password === '';
  } catch {
    return false;
  }
}

const NUMBER = /^-?\d{1,12}(?:[.,]\d{1,4})?$/;

/**
 * Comprueba y normaliza los valores enviados ({ idDelCampo: valor }) para una cuenta o un
 * personaje. Un valor vacío significa «borrar». Los campos desconocidos o de otro tipo de dueño
 * dan 400.
 */
export function validateFieldValues(
  fields: ProfileField[],
  target: ProfileFieldTarget,
  input: Record<string, string>,
): ProfileFieldValue[] {
  const byId = new Map(fields.filter((field) => field.appliesTo === target).map((field) => [field.id, field]));
  const values: ProfileFieldValue[] = [];
  for (const [fieldId, raw] of Object.entries(input)) {
    const field = byId.get(fieldId);
    if (!field) throw new BadRequestException('Uno de los campos no existe');
    const value = field.kind === 'long_text' ? raw.replace(/\r\n/g, '\n').trim() : raw.replace(/\s+/g, ' ').trim();
    if (value !== '') {
      const problem = checkValue(field, value);
      if (problem) throw new BadRequestException(`${field.name}: ${problem}`);
    }
    values.push({ fieldId, value: field.kind === 'number' ? value.replace(',', '.') : value });
  }
  return values;
}

function checkValue(field: ProfileField, value: string): string | null {
  switch (field.kind) {
    case 'short_text':
      return value.length > 200 ? 'máximo 200 caracteres' : null;
    case 'long_text':
      return value.length > 5000 ? 'máximo 5.000 caracteres' : null;
    case 'select':
      return field.options.includes(value) ? null : 'elige una de las opciones';
    case 'number':
      return NUMBER.test(value) ? null : 'debe ser un número';
    case 'url':
    case 'icon_link':
      return value.length <= 500 && isHttpsUrl(value) ? null : 'debe ser un enlace https://';
    default:
      return 'tipo de campo desconocido';
  }
}
