import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import {
  createCommunity,
  findMembershipRole,
  findUserByEmail,
  listCommunities,
  logPlatformAction,
  setCommunityStatus,
  type CommunityRef,
  type CommunityStatus,
  type CommunitySummary,
  type Pool,
} from '@goblins/database';
import type { CreateCommunityInput } from './schemas';

export interface CreatedCommunity extends CommunityRef {
  host: string;
}

export class CommunitiesService {
  constructor(
    private readonly pool: Pool,
    /** Dominio base de la plataforma: cada comunidad vive en <slug>.<baseDomain>. */
    private readonly baseDomain: string,
  ) {}

  /**
   * Crea una comunidad con su subdominio. La cuenta administradora se comprueba
   * antes de crear nada, para no dejar una comunidad sin nadie que la administre.
   */
  async create(input: CreateCommunityInput, creator: { email: string; userId: string }): Promise<CreatedCommunity> {
    const adminEmail = input.adminEmail ?? creator.email;
    const admin = await findUserByEmail(this.pool, adminEmail);
    if (!admin || admin.status !== 'active') {
      throw new BadRequestException('No hay ninguna cuenta activa con el email del administrador');
    }

    const host = `${input.slug}.${this.baseDomain.toLowerCase()}`;
    const result = await createCommunity(this.pool, {
      slug: input.slug,
      name: input.name,
      host,
      adminUserId: admin.id,
      createdBy: creator.userId,
    });
    if (!result.ok) {
      throw new ConflictException('Ya existe una comunidad con ese identificador');
    }
    await logPlatformAction(this.pool, {
      actorUserId: creator.userId,
      action: 'community.create',
      targetType: 'community',
      targetId: result.community.id,
      detail: { slug: result.community.slug, name: result.community.name, adminEmail },
    });
    return { ...result.community, host };
  }

  list(): Promise<CommunitySummary[]> {
    return listCommunities(this.pool);
  }

  /** Comunidades que administra una cuenta. */
  listAdministeredBy(userId: string): Promise<CommunitySummary[]> {
    return listCommunities(this.pool, { adminUserId: userId });
  }

  /**
   * Cambia el estado de una comunidad. El propietario puede con cualquiera; el
   * resto, solo con las que administra. Quien no administra la comunidad recibe
   * el mismo 404 que si no existiera, para no revelar qué comunidades hay.
   */
  async setStatus(id: string, status: CommunityStatus, actor: { userId: string; isOwner: boolean }): Promise<CommunityRef> {
    if (!actor.isOwner && (await findMembershipRole(this.pool, id, actor.userId)) !== 'admin') {
      throw new NotFoundException('Comunidad no encontrada');
    }
    const community = await setCommunityStatus(this.pool, id, status);
    if (!community) throw new NotFoundException('Comunidad no encontrada');
    await logPlatformAction(this.pool, {
      actorUserId: actor.userId,
      action: 'community.status',
      targetType: 'community',
      targetId: community.id,
      detail: { slug: community.slug, status },
    });
    return community;
  }
}
