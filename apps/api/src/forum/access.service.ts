import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  addGroupMember,
  createGroup,
  deleteGroup,
  deleteRule,
  listGroupMembers,
  listCommunityMembers,
  listGroups,
  listRules,
  removeGroupMember,
  setAccess,
  setRule,
  updateGroup,
  ADMIN_TOOL_PERMISSIONS,
  type CommunityMember,
  type Group,
  type GroupMember,
  type PermissionRule,
  type Pool,
} from '@goblins/database';
import type { AccessInput, CreateGroupInput, RuleBody, UpdateGroupInput } from './schemas';
import { requirePermission, resolverFor, type Permission, type Viewer } from './viewer';

/**
 * Administración de grupos, reglas de permiso y del acceso (público/privado, visible/secreto).
 * Cada operación pide un permiso de comunidad: groups.manage para grupos y access.manage para
 * reglas y acceso. Los administradores de la comunidad los tienen siempre.
 */
export class AccessService {
  constructor(private readonly pool: Pool) {}

  private async need(viewer: Viewer, permission: Permission, message: string): Promise<void> {
    const resolver = await resolverFor(this.pool, viewer);
    requirePermission(resolver.can(permission), message);
  }

  /**
   * Herramientas de Administración que tiene quien pregunta (para que la web enseñe solo esas
   * secciones). Los administradores, todas.
   */
  async myTools(viewer: Viewer): Promise<string[]> {
    if (viewer.isAdmin) return [...ADMIN_TOOL_PERMISSIONS];
    const resolver = await resolverFor(this.pool, viewer);
    return ADMIN_TOOL_PERMISSIONS.filter((permission) => resolver.can(permission));
  }

  /**
   * Quién puede elegirse al montar grupos o reglas. Basta con uno de los dos permisos de gestión;
   * solo se devuelven identificador, nombre y rol (nunca el email).
   */
  async listCommunityMembers(viewer: Viewer): Promise<CommunityMember[]> {
    const resolver = await resolverFor(this.pool, viewer);
    requirePermission(
      resolver.can('groups.manage') || resolver.can('access.manage'),
      'No tienes permiso para ver los miembros de la comunidad',
    );
    return listCommunityMembers(this.pool, viewer.communityId);
  }

  // ---------- Grupos ----------

  async listGroups(viewer: Viewer): Promise<Group[]> {
    await this.need(viewer, 'groups.manage', 'No tienes permiso para gestionar grupos');
    return listGroups(this.pool, viewer.communityId);
  }

  async createGroup(viewer: Viewer, input: CreateGroupInput): Promise<Group> {
    await this.need(viewer, 'groups.manage', 'No tienes permiso para gestionar grupos');
    const result = await createGroup(this.pool, viewer.communityId, input);
    if (!result.ok) throw new ConflictException('Ya existe un grupo con ese nombre');
    return result.group;
  }

  async updateGroup(viewer: Viewer, groupId: string, changes: UpdateGroupInput): Promise<Group> {
    await this.need(viewer, 'groups.manage', 'No tienes permiso para gestionar grupos');
    const result = await updateGroup(this.pool, viewer.communityId, groupId, changes);
    if (result.ok) return result.group;
    if (result.reason === 'name_taken') throw new ConflictException('Ya existe un grupo con ese nombre');
    throw new NotFoundException('El grupo no existe');
  }

  async deleteGroup(viewer: Viewer, groupId: string): Promise<void> {
    await this.need(viewer, 'groups.manage', 'No tienes permiso para gestionar grupos');
    if (!(await deleteGroup(this.pool, viewer.communityId, groupId))) throw new NotFoundException('El grupo no existe');
  }

  async listMembers(viewer: Viewer, groupId: string): Promise<GroupMember[]> {
    await this.need(viewer, 'groups.manage', 'No tienes permiso para gestionar grupos');
    const members = await listGroupMembers(this.pool, viewer.communityId, groupId);
    if (!members) throw new NotFoundException('El grupo no existe');
    return members;
  }

  /** Añade a alguien a un grupo; con expiresAt, solo hasta esa fecha (grupo temporal). */
  async addMember(viewer: Viewer, groupId: string, userId: string, expiresAt: Date | null = null): Promise<void> {
    await this.need(viewer, 'groups.manage', 'No tienes permiso para gestionar grupos');
    const result = await addGroupMember(this.pool, viewer.communityId, groupId, userId, expiresAt);
    if (result === 'invalid_reference') {
      throw new NotFoundException('El grupo no existe o la persona no es miembro de la comunidad');
    }
  }

  async removeMember(viewer: Viewer, groupId: string, userId: string): Promise<void> {
    await this.need(viewer, 'groups.manage', 'No tienes permiso para gestionar grupos');
    if (!(await removeGroupMember(this.pool, viewer.communityId, groupId, userId))) {
      throw new NotFoundException('Esa persona no está en el grupo');
    }
  }

  // ---------- Reglas y acceso ----------

  async listRules(viewer: Viewer): Promise<PermissionRule[]> {
    await this.need(viewer, 'access.manage', 'No tienes permiso para gestionar permisos');
    return listRules(this.pool, viewer.communityId);
  }

  async setRule(viewer: Viewer, input: RuleBody): Promise<PermissionRule> {
    await this.need(viewer, 'access.manage', 'No tienes permiso para gestionar permisos');
    const result = await setRule(this.pool, viewer.communityId, input);
    if (!result.ok) {
      throw new NotFoundException('El grupo, la persona, la categoría, el foro o el tema no existe en esta comunidad');
    }
    return result.rule;
  }

  async deleteRule(viewer: Viewer, ruleId: string): Promise<void> {
    await this.need(viewer, 'access.manage', 'No tienes permiso para gestionar permisos');
    if (!(await deleteRule(this.pool, viewer.communityId, ruleId))) throw new NotFoundException('La regla no existe');
  }

  async setAccess(
    viewer: Viewer,
    target: { kind: 'category' | 'forum' | 'topic'; id: string },
    values: AccessInput,
  ): Promise<void> {
    await this.need(viewer, 'access.manage', 'No tienes permiso para gestionar el acceso');
    if (!(await setAccess(this.pool, viewer.communityId, target, values))) {
      throw new NotFoundException('No existe en esta comunidad');
    }
  }
}
