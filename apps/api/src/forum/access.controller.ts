import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Put, Req } from '@nestjs/common';
import type { AuthRequest } from '../auth/auth';
import { parse } from '../common/parse';
import { AccessService } from './access.service';
import { accessSchema, addGroupMemberSchema, createGroupSchema, idSchema, ruleSchema, updateGroupSchema } from './schemas';
import { requireViewer } from './forum.controller';

/**
 * Grupos, reglas de permiso y acceso. Igual que el foro: solo dentro de una comunidad y con
 * sesión de miembro; qué puede hacer cada persona lo decide AccessService con sus permisos.
 */
@Controller()
export class AccessController {
  constructor(@Inject(AccessService) private readonly access: AccessService) {}

  /** Herramientas de Administración de quien pregunta (groups.manage, customization.edit…). */
  @Get('my-tools')
  async myTools(@Req() req: AuthRequest) {
    return { tools: await this.access.myTools(requireViewer(req)) };
  }

  /** Miembros de la comunidad (nombre y rol) para elegir a quién añadir a un grupo o dar una regla. */
  @Get('members')
  async listCommunityMembers(@Req() req: AuthRequest) {
    return { members: await this.access.listCommunityMembers(requireViewer(req)) };
  }

  // ---------- Grupos ----------

  @Get('groups')
  async listGroups(@Req() req: AuthRequest) {
    return { groups: await this.access.listGroups(requireViewer(req)) };
  }

  @Post('groups')
  async createGroup(@Req() req: AuthRequest, @Body() body: unknown) {
    const viewer = requireViewer(req);
    return { group: await this.access.createGroup(viewer, parse(createGroupSchema, body)) };
  }

  @Patch('groups/:id')
  async updateGroup(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const viewer = requireViewer(req);
    return { group: await this.access.updateGroup(viewer, parse(idSchema, id), parse(updateGroupSchema, body)) };
  }

  @Delete('groups/:id')
  @HttpCode(204)
  async deleteGroup(@Req() req: AuthRequest, @Param('id') id: string): Promise<void> {
    const viewer = requireViewer(req);
    await this.access.deleteGroup(viewer, parse(idSchema, id));
  }

  @Get('groups/:id/members')
  async listMembers(@Req() req: AuthRequest, @Param('id') id: string) {
    const viewer = requireViewer(req);
    return { members: await this.access.listMembers(viewer, parse(idSchema, id)) };
  }

  @Put('groups/:id/members/:userId')
  @HttpCode(204)
  async addMember(@Req() req: AuthRequest, @Param('id') id: string, @Param('userId') userId: string, @Body() body: unknown): Promise<void> {
    const viewer = requireViewer(req);
    const { expiresAt } = parse(addGroupMemberSchema, body ?? undefined);
    await this.access.addMember(viewer, parse(idSchema, id), parse(idSchema, userId), expiresAt ? new Date(expiresAt) : null);
  }

  @Delete('groups/:id/members/:userId')
  @HttpCode(204)
  async removeMember(@Req() req: AuthRequest, @Param('id') id: string, @Param('userId') userId: string): Promise<void> {
    const viewer = requireViewer(req);
    await this.access.removeMember(viewer, parse(idSchema, id), parse(idSchema, userId));
  }

  // ---------- Reglas de permiso ----------

  @Get('permission-rules')
  async listRules(@Req() req: AuthRequest) {
    return { rules: await this.access.listRules(requireViewer(req)) };
  }

  @Put('permission-rules')
  async setRule(@Req() req: AuthRequest, @Body() body: unknown) {
    const viewer = requireViewer(req);
    return { rule: await this.access.setRule(viewer, parse(ruleSchema, body)) };
  }

  @Delete('permission-rules/:id')
  @HttpCode(204)
  async deleteRule(@Req() req: AuthRequest, @Param('id') id: string): Promise<void> {
    const viewer = requireViewer(req);
    await this.access.deleteRule(viewer, parse(idSchema, id));
  }

  // ---------- Acceso: público/privado y visible/secreto ----------

  @Patch('categories/:id/access')
  @HttpCode(204)
  async setCategoryAccess(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown): Promise<void> {
    const viewer = requireViewer(req);
    await this.access.setAccess(viewer, { kind: 'category', id: parse(idSchema, id) }, parse(accessSchema, body));
  }

  @Patch('forums/:id/access')
  @HttpCode(204)
  async setForumAccess(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown): Promise<void> {
    const viewer = requireViewer(req);
    await this.access.setAccess(viewer, { kind: 'forum', id: parse(idSchema, id) }, parse(accessSchema, body));
  }

  @Patch('topics/:id/access')
  @HttpCode(204)
  async setTopicAccess(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown): Promise<void> {
    const viewer = requireViewer(req);
    await this.access.setAccess(viewer, { kind: 'topic', id: parse(idSchema, id) }, parse(accessSchema, body));
  }
}
