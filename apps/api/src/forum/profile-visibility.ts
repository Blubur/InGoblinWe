import {
  listProfileFields,
  listProfileSections,
  listUserGroupIds,
  type Pool,
  type ProfileField,
  type ProfileSection,
} from '@goblins/database';
import { hasCommunityPermission, resolverFor, type Viewer } from './viewer';

/**
 * Quién ve qué del perfil (secciones configurables, migración 0045):
 * - la persona dueña del perfil y los administradores ven todas sus secciones;
 * - members: cualquier miembro; moderation: quien modera (gestiona la moderación o modera algún
 *   foro); owner: nadie más; groups: quien esté en alguno de sus grupos.
 * Un campo de la cuenta se ve donde se ve su sección (la suya o, sin sección, la primera sección
 * de campos). Si no hay ninguna sección de campos, se ve como antes (todos los miembros).
 */
export interface ProfileAudience {
  userId: string;
  isAdmin: boolean;
  isModerator: boolean;
  groupIds: Set<string>;
}

/** Lo que hace falta saber de quien mira (una vez por petición). */
export async function loadAudience(pool: Pool, viewer: Viewer): Promise<ProfileAudience> {
  if (viewer.isAdmin) return { userId: viewer.userId, isAdmin: true, isModerator: true, groupIds: new Set() };
  const [manager, resolver, groups] = await Promise.all([
    hasCommunityPermission(pool, viewer, 'moderation.manage'),
    resolverFor(pool, viewer),
    listUserGroupIds(pool, viewer.communityId, viewer.userId),
  ]);
  return {
    userId: viewer.userId,
    isAdmin: false,
    isModerator: manager || resolver.canAnywhere('forum.delete'),
    groupIds: new Set(groups),
  };
}

/** Si quien mira ve esta sección en el perfil de ownerId. */
export function canSeeSection(audience: ProfileAudience, section: Pick<ProfileSection, 'visibility' | 'groupIds'>, ownerId: string): boolean {
  if (audience.isAdmin || audience.userId === ownerId) return true;
  switch (section.visibility) {
    case 'members':
      return true;
    case 'moderation':
      return audience.isModerator;
    case 'owner':
      return false;
    case 'groups':
      return section.groupIds.some((id) => audience.groupIds.has(id));
  }
}

/** La sección donde se muestra cada campo de la cuenta (id del campo → sección), o null si no hay. */
export function fieldSections(sections: ProfileSection[], fields: ProfileField[]): Map<string, ProfileSection | null> {
  const fieldGroups = sections.filter((section) => section.kind === 'fields');
  const byId = new Map(fieldGroups.map((section) => [section.id, section]));
  const fallback = fieldGroups[0] ?? null;
  return new Map(
    fields
      .filter((field) => field.appliesTo === 'account')
      .map((field) => [field.id, (field.sectionId ? byId.get(field.sectionId) : undefined) ?? fallback]),
  );
}

/** Secciones y campos de la comunidad, para decidir la visibilidad de varios perfiles a la vez. */
export interface ProfileLayout {
  sections: ProfileSection[];
  fields: ProfileField[];
  fieldSection: Map<string, ProfileSection | null>;
}

export async function loadProfileLayout(pool: Pool, communityId: string): Promise<ProfileLayout> {
  const [sections, fields] = await Promise.all([listProfileSections(pool, communityId), listProfileFields(pool, communityId)]);
  return { sections, fields, fieldSection: fieldSections(sections, fields) };
}

/**
 * Si quien mira ve el valor de un campo de ownerId. Los de personajes (no son del perfil de la
 * cuenta) y los campos sin ninguna sección de campos se ven como antes.
 */
export function canSeeField(audience: ProfileAudience, layout: ProfileLayout, fieldId: string, ownerId: string): boolean {
  const section = layout.fieldSection.get(fieldId);
  return !section || canSeeSection(audience, section, ownerId);
}
