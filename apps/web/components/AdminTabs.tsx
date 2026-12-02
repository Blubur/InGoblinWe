'use client';

import type { ReactNode } from 'react';
import { useAdminTools } from './CommunityShell';

/**
 * Secciones de Administración y la herramienta (permiso de comunidad) que abre cada una. La barra
 * lateral del marco de Administración (AdminShell) las enseña en este orden, tras el Escritorio.
 */
export const ADMIN_SECTIONS = [
  { href: '/admin/groups', label: 'Grupos', tool: 'groups.manage' },
  { href: '/admin/permissions', label: 'Permisos', tool: 'access.manage' },
  { href: '/moderacion', label: 'Moderación', tool: 'moderation.manage' },
  { href: '/admin/personalizacion', label: 'Personalización', tool: 'customization.edit' },
  { href: '/admin/prefijos', label: 'Prefijos', tool: 'prefixes.manage' },
  { href: '/admin/campos', label: 'Campos de perfil', tool: 'profile_fields.manage' },
  { href: '/admin/extensiones', label: 'Extensiones', tool: 'extensions.manage' },
  { href: '/admin/dados', label: 'Dados', tool: 'dice.manage' },
  { href: '/admin/economia', label: 'Puntos y tienda', tool: 'economy.manage' },
] as const;

/**
 * Una sección de Administración: el contenido si quien mira tiene su herramienta (los
 * administradores, todas). La navegación la pone el marco (AdminShell). La API lo comprueba
 * igualmente en cada operación.
 */
export function AdminSection({ tool, denied, children }: { tool: string; denied: string; children: ReactNode }) {
  const tools = useAdminTools();
  if (tools === undefined) return <p className="notice">Cargando…</p>;
  return tools.includes(tool) ? <>{children}</> : <p className="error">{denied}</p>;
}
