'use client';

import type { ReactNode } from 'react';
import { useAdminTools } from './CommunityShell';
import { Workspace, WsEmpty, WsLoading, WsPage } from './admin/Workspace';

/**
 * Secciones de Administración y la herramienta (permiso de comunidad) que abre cada una. La barra
 * lateral del marco de Administración (AdminShell) las enseña en este orden, tras el Escritorio.
 */
export interface AdminSectionDef {
  href: string;
  label: string;
  tool: string;
  /** Otra herramienta que también la abre. */
  alsoTool?: string;
}

export const ADMIN_SECTIONS: readonly AdminSectionDef[] = [
  { href: '/admin/groups', label: 'Grupos', tool: 'groups.manage' },
  { href: '/admin/permissions', label: 'Permisos', tool: 'access.manage' },
  { href: '/moderacion', label: 'Moderación', tool: 'moderation.manage' },
  { href: '/admin/personalizacion', label: 'Personalización', tool: 'customization.edit' },
  { href: '/admin/prefijos', label: 'Prefijos', tool: 'prefixes.manage' },
  { href: '/admin/campos', label: 'Campos de perfil', tool: 'profile_fields.manage' },
  { href: '/admin/extensiones', label: 'Extensiones', tool: 'extensions.manage' },
  { href: '/admin/biblioteca', label: 'Biblioteca', tool: 'customization.edit', alsoTool: 'extensions.manage' },
  { href: '/admin/dados', label: 'Dados', tool: 'dice.manage' },
  { href: '/admin/economia', label: 'Puntos y tienda', tool: 'economy.manage' },
];

/**
 * Una sección de Administración: el contenido si quien mira tiene su herramienta (los
 * administradores, todas). La navegación la pone el marco (AdminShell). La API lo comprueba
 * igualmente en cada operación.
 */
export function AdminSection({ tool, denied, children }: { tool: string | readonly string[]; denied: string; children: ReactNode }) {
  const tools = useAdminTools();
  // Cargando o sin permiso: el mismo marco que las secciones (con el menú), para poder ir a otra.
  if (tools === undefined) {
    return (
      <Workspace title="Administración">
        <WsLoading />
      </Workspace>
    );
  }
  const wanted = typeof tool === 'string' ? [tool] : tool;
  if (wanted.some((t) => tools.includes(t))) return <>{children}</>;
  return (
    <Workspace title="Administración">
      <WsPage>
        <WsEmpty title="Sin permiso">
          <p>{denied}</p>
        </WsEmpty>
      </WsPage>
    </Workspace>
  );
}
