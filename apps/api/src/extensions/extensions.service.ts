import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  clearExtensionData,
  countExtensionData,
  deleteExtensionData,
  EXTENSION_DATA_LIMITS,
  getExtensionData,
  listExtensionData,
  listMembersExtensionData,
  setExtensionData,
  type ExtensionDataEntry,
  type MemberDataEntry,
  deleteCommunityExtension,
  EXTENSION_LIMITS,
  findCommunityExtension,
  installCommunityExtension,
  listCommunityExtensions,
  listEnabledExtensions,
  replaceCommunityExtension,
  updateCommunityExtension,
  type CommunityExtension,
  type ExtensionFile,
  type ExtensionSettings,
  type Pool,
} from '@goblins/database';
import { hasCommunityPermission, requireCanParticipate, type Viewer } from '../forum/viewer';
import { LIMITS, RateLimiter } from '../common/rate-limit';
import {
  applySettings,
  compareVersions,
  EXTENSION_PERMISSIONS,
  manifestSchema,
  mergeSettings,
  newPermissions,
  parsePackage,
  type ExtensionManifest,
  type ExtensionPermission,
  type ParsedExtension,
} from './manifest';

/** Una extensión tal como la ve el panel. */
export interface ExtensionView {
  id: string;
  key: string;
  name: string;
  version: string;
  manifest: ExtensionManifest;
  /** Rutas y tamaños de sus archivos. */
  files: { path: string; size: number }[];
  settings: ExtensionSettings;
  enabled: boolean;
  /** Datos guardados: entradas de la comunidad, de miembros y caracteres. */
  data: { community: number; members: number; chars: number };
  installedAt: Date;
  installedByName: string | null;
  updatedAt: Date;
  updatedByName: string | null;
}

/** Lo que cargan las páginas del foro de cada extensión activa (sin nada que no pueda usar). */
export interface ActiveExtension {
  key: string;
  name: string;
  version: string;
  permissions: ExtensionPermission[];
  settings: ExtensionSettings;
  scripts: { path: string; code: string }[];
  /** CSS de styles/ (solo con pagina.estilos). */
  css: string;
  /** html/<nombre>.html → contenido. */
  html: Record<string, string>;
  /** Con datos.comunidad: si quien mira puede escribirlos. */
  canWriteData: boolean;
  /** Páginas propias (/x/<id>/<nombre>): título, si van en el menú y su contenido inicial. */
  pages: { nombre: string; titulo: string; menu: boolean; html: string }[];
}

/** Resultado de revisar un paquete antes de instalarlo. */
export interface PackageCheck {
  manifest: ExtensionManifest;
  files: { path: string; size: number }[];
  /** Si ya hay una instalada con ese id: su versión y sus permisos. */
  installed: { version: string; permissions: string[]; enabled: boolean } | null;
  /** Permisos nuevos respecto a la instalada (al actualizar con permisos nuevos, se desactiva). */
  newPermissions: string[];
  /** -1 (más antigua), 0 (la misma) o 1 (más nueva) respecto a la instalada. */
  versionChange: number | null;
}

function manifestOf(extension: CommunityExtension): ExtensionManifest {
  // Se guardó ya validado; si un cambio de esquema lo dejara inválido, se lee lo que se pueda.
  const parsed = manifestSchema.safeParse(extension.manifest);
  if (parsed.success) return parsed.data;
  return {
    id: extension.key,
    nombre: extension.name,
    version: extension.version,
    descripcion: '',
    autor: '',
    permisos: [],
    ajustes: [],
    zonas: [],
    paginas: [],
  };
}

const NO_DATA = { community: 0, members: 0, chars: 0 };

function view(extension: CommunityExtension, data = NO_DATA): ExtensionView {
  return {
    id: extension.id,
    key: extension.key,
    name: extension.name,
    version: extension.version,
    manifest: manifestOf(extension),
    files: extension.files.map((file) => ({ path: file.path, size: file.content.length })),
    settings: extension.settings,
    enabled: extension.enabled,
    data,
    installedAt: extension.installedAt,
    installedByName: extension.installedByName,
    updatedAt: extension.updatedAt,
    updatedByName: extension.updatedByName,
  };
}

function packageProblems(problems: string[]): never {
  throw new BadRequestException({ statusCode: 400, message: `El paquete no es válido: ${problems.join(' · ')}`, problems });
}

/**
 * Extensiones de la comunidad (documento unificado 14): instalar desde un paquete, actualizar
 * (conservando los ajustes), activar, desactivar, configurar, exportar y desinstalar. Gestionarlas
 * pide extensions.manage (o ser administrador); las activas las carga cualquier miembro.
 * Solo corren en el navegador, aisladas: nunca hay código de servidor de una comunidad.
 */
export class ExtensionsService {
  constructor(
    private readonly pool: Pool,
    private readonly limiter: RateLimiter = new RateLimiter(null),
  ) {}

  private async requireManager(viewer: Viewer): Promise<void> {
    if (!(await hasCommunityPermission(this.pool, viewer, 'extensions.manage'))) {
      throw new ForbiddenException('No tienes permiso para gestionar las extensiones');
    }
  }

  private async requireExtension(viewer: Viewer, key: string): Promise<CommunityExtension> {
    const extension = await findCommunityExtension(this.pool, viewer.communityId, key);
    if (!extension) throw new NotFoundException('Esa extensión no está instalada');
    return extension;
  }

  /** Catálogo de permisos que puede pedir una extensión (para el panel). */
  permissionCatalog(): Record<string, string> {
    return { ...EXTENSION_PERMISSIONS };
  }

  async list(viewer: Viewer): Promise<{ extensions: ExtensionView[]; limits: typeof EXTENSION_LIMITS; permissions: Record<string, string> }> {
    await this.requireManager(viewer);
    const [extensions, data] = await Promise.all([
      listCommunityExtensions(this.pool, viewer.communityId),
      countExtensionData(this.pool, viewer.communityId),
    ]);
    return {
      extensions: extensions.map((extension) => view(extension, data.get(extension.key))),
      limits: EXTENSION_LIMITS,
      permissions: this.permissionCatalog(),
    };
  }

  private parse(input: unknown): ParsedExtension {
    const result = parsePackage(input);
    if (!result.ok) packageProblems(result.problems);
    return result.extension;
  }

  /** Revisa un paquete sin instalarlo: qué es, qué pide y qué cambia respecto a lo instalado. */
  async check(viewer: Viewer, input: unknown): Promise<PackageCheck> {
    await this.requireManager(viewer);
    const { manifest, files } = this.parse(input);
    const current = await findCommunityExtension(this.pool, viewer.communityId, manifest.id);
    const previous = current ? manifestOf(current) : null;
    return {
      manifest,
      files: files.map((file) => ({ path: file.path, size: file.content.length })),
      installed: current && previous ? { version: current.version, permissions: previous.permisos, enabled: current.enabled } : null,
      newPermissions: previous ? newPermissions(previous.permisos, manifest.permisos) : manifest.permisos,
      versionChange: current ? compareVersions(manifest.version, current.version) : null,
    };
  }

  /**
   * Instala un paquete (queda desactivada). Con update, sustituye la instalada con el mismo id:
   * conserva los ajustes que sigan valiendo y su estado, salvo que pida permisos nuevos (entonces
   * se desactiva hasta que alguien la revise y la active).
   */
  async install(
    viewer: Viewer,
    input: unknown,
    update: boolean,
  ): Promise<{ extension: ExtensionView; updated: boolean; disabledForReview: string[] }> {
    await this.requireManager(viewer);
    const { manifest, files } = this.parse(input);
    const current = await findCommunityExtension(this.pool, viewer.communityId, manifest.id);
    const base = {
      key: manifest.id,
      name: manifest.nombre,
      version: manifest.version,
      manifest: manifest as unknown as Record<string, unknown>,
      files,
      userId: viewer.userId,
    };
    if (current) {
      if (!update) {
        throw new ConflictException(`Ya está instalada «${current.name}» (${current.version}). Actualízala para sustituirla.`);
      }
      const added = newPermissions(manifestOf(current).permisos, manifest.permisos);
      const replaced = await replaceCommunityExtension(this.pool, viewer.communityId, {
        ...base,
        settings: mergeSettings(manifest.ajustes, current.settings),
        enabled: current.enabled && added.length === 0,
      });
      if (!replaced) throw new NotFoundException('Esa extensión ya no está instalada');
      return { extension: view(replaced), updated: true, disabledForReview: current.enabled ? added : [] };
    }
    const result = await installCommunityExtension(this.pool, viewer.communityId, {
      ...base,
      settings: mergeSettings(manifest.ajustes),
      enabled: false,
    });
    if (!result.ok) {
      if (result.reason === 'duplicate') throw new ConflictException('Ya hay una extensión con ese id');
      throw new BadRequestException(`Como mucho ${EXTENSION_LIMITS.maxExtensions} extensiones por comunidad`);
    }
    return { extension: view(result.extension), updated: false, disabledForReview: [] };
  }

  /**
   * Guarda los archivos editados en el panel (el paquete completo) de una extensión instalada. El
   * id del manifiesto no puede cambiar. Como al actualizar: se conservan los ajustes que sigan
   * valiendo, y si ahora pide permisos nuevos se desactiva hasta que alguien la revise.
   */
  async saveFiles(viewer: Viewer, key: string, input: unknown): Promise<{ extension: ExtensionView; disabledForReview: string[] }> {
    await this.requireManager(viewer);
    const current = await this.requireExtension(viewer, key);
    const { manifest, files } = this.parse(input);
    if (manifest.id !== key) {
      packageProblems([`manifest.json id: debe seguir siendo «${key}» (para otro id, exporta e instala como extensión nueva)`]);
    }
    const added = newPermissions(manifestOf(current).permisos, manifest.permisos);
    const replaced = await replaceCommunityExtension(this.pool, viewer.communityId, {
      key,
      name: manifest.nombre,
      version: manifest.version,
      manifest: manifest as unknown as Record<string, unknown>,
      files,
      userId: viewer.userId,
      settings: mergeSettings(manifest.ajustes, current.settings),
      enabled: current.enabled && added.length === 0,
    });
    if (!replaced) throw new NotFoundException('Esa extensión no está instalada');
    return { extension: view(replaced), disabledForReview: current.enabled ? added : [] };
  }

  /** Activar o desactivar y cambiar ajustes (cada valor validado contra el manifiesto). */
  async update(viewer: Viewer, key: string, changes: { enabled?: boolean; settings?: Record<string, unknown> }): Promise<ExtensionView> {
    await this.requireManager(viewer);
    const current = await this.requireExtension(viewer, key);
    let settings: ExtensionSettings | undefined;
    if (changes.settings) {
      const result = applySettings(manifestOf(current).ajustes, current.settings, changes.settings);
      if (!result.ok) throw new BadRequestException({ statusCode: 400, message: result.problems.join(' · '), problems: result.problems });
      settings = result.settings;
    }
    const updated = await updateCommunityExtension(this.pool, viewer.communityId, key, {
      enabled: changes.enabled,
      settings,
      userId: viewer.userId,
    });
    if (!updated) throw new NotFoundException('Esa extensión no está instalada');
    return view(updated);
  }

  async remove(viewer: Viewer, key: string): Promise<void> {
    await this.requireManager(viewer);
    if (!(await deleteCommunityExtension(this.pool, viewer.communityId, key))) throw new NotFoundException('Esa extensión no está instalada');
  }

  /** El paquete instalado, para descargarlo o llevarlo a otra comunidad (sin los ajustes). */
  async exportPackage(viewer: Viewer, key: string): Promise<{ format: 'goblins-extension'; version: 1; files: ExtensionFile[] }> {
    await this.requireManager(viewer);
    const extension = await this.requireExtension(viewer, key);
    return { format: 'goblins-extension', version: 1, files: extension.files };
  }

  /** Borra todos los datos guardados por una extensión (sin desinstalarla). */
  async clearData(viewer: Viewer, key: string): Promise<{ deleted: number }> {
    await this.requireManager(viewer);
    await this.requireExtension(viewer, key);
    return { deleted: await clearExtensionData(this.pool, viewer.communityId, key) };
  }

  // ---------- Datos (los usan los scripts de la extensión, a través de la página) ----------

  /** La extensión debe estar instalada, activa y pedir el permiso de datos. */
  private async requireDataAccess(viewer: Viewer, key: string, permission: 'datos.comunidad' | 'datos.miembros'): Promise<void> {
    // Límite en el servidor (el de la página no basta: la API se puede llamar directamente).
    await this.limiter.hit(`extension:${viewer.communityId}:${key}:${viewer.userId}`, LIMITS.extensionData);
    const extension = await findCommunityExtension(this.pool, viewer.communityId, key);
    if (!extension || !extension.enabled) throw new NotFoundException('Esa extensión no está activa');
    if (!manifestOf(extension).permisos.includes(permission)) {
      throw new ForbiddenException(`La extensión no tiene el permiso ${permission}`);
    }
  }

  private dataFail(result: Awaited<ReturnType<typeof setExtensionData>>, member: boolean): void {
    if (result.ok) return;
    switch (result.reason) {
      case 'too_large':
        throw new BadRequestException(`El valor es demasiado grande (como mucho ${EXTENSION_DATA_LIMITS.maxValueChars.toLocaleString('es-ES')} caracteres en JSON)`);
      case 'too_many':
        throw new BadRequestException(
          `No caben más datos: como mucho ${member ? EXTENSION_DATA_LIMITS.maxMemberEntries : EXTENSION_DATA_LIMITS.maxCommunityEntries} claves`,
        );
      case 'not_installed':
        throw new NotFoundException('Esa extensión no está instalada');
    }
  }

  /** Datos de la comunidad: una clave, o la lista de las que empiezan por prefix. */
  async communityData(viewer: Viewer, key: string, query: { clave?: string; prefijo?: string }): Promise<ExtensionDataEntry | null | ExtensionDataEntry[]> {
    await this.requireDataAccess(viewer, key, 'datos.comunidad');
    if (query.clave !== undefined) return getExtensionData(this.pool, viewer.communityId, key, null, query.clave);
    return listExtensionData(this.pool, viewer.communityId, key, null, query.prefijo ?? '');
  }

  /** Escribir datos de la comunidad: solo quien gestiona las extensiones. */
  async setCommunityData(viewer: Viewer, key: string, dataKey: string, value: unknown): Promise<void> {
    await this.requireDataAccess(viewer, key, 'datos.comunidad');
    await this.requireManager(viewer);
    this.dataFail(await setExtensionData(this.pool, viewer.communityId, key, null, dataKey, value, viewer.userId), false);
  }

  async deleteCommunityData(viewer: Viewer, key: string, dataKey: string): Promise<void> {
    await this.requireDataAccess(viewer, key, 'datos.comunidad');
    await this.requireManager(viewer);
    await deleteExtensionData(this.pool, viewer.communityId, key, null, dataKey);
  }

  /** Si quien mira puede escribir los datos de la comunidad (para goblins.datos.puedeEscribir). */
  async canWriteCommunityData(viewer: Viewer): Promise<boolean> {
    return hasCommunityPermission(this.pool, viewer, 'extensions.manage');
  }

  /** Mis datos: una clave o la lista por prefijo; con todos, esa clave de todos los miembros. */
  async memberData(
    viewer: Viewer,
    key: string,
    query: { clave?: string; prefijo?: string; todos?: boolean },
  ): Promise<ExtensionDataEntry | null | ExtensionDataEntry[] | MemberDataEntry[]> {
    await this.requireDataAccess(viewer, key, 'datos.miembros');
    if (query.todos) {
      if (query.clave === undefined) throw new BadRequestException('Falta la clave');
      return listMembersExtensionData(this.pool, viewer.communityId, key, query.clave);
    }
    if (query.clave !== undefined) return getExtensionData(this.pool, viewer.communityId, key, viewer.userId, query.clave);
    return listExtensionData(this.pool, viewer.communityId, key, viewer.userId, query.prefijo ?? '');
  }

  async setMemberData(viewer: Viewer, key: string, dataKey: string, value: unknown): Promise<void> {
    await this.requireDataAccess(viewer, key, 'datos.miembros');
    requireCanParticipate(viewer);
    this.dataFail(await setExtensionData(this.pool, viewer.communityId, key, viewer.userId, dataKey, value, viewer.userId), true);
  }

  async deleteMemberData(viewer: Viewer, key: string, dataKey: string): Promise<void> {
    await this.requireDataAccess(viewer, key, 'datos.miembros');
    await deleteExtensionData(this.pool, viewer.communityId, key, viewer.userId, dataKey);
  }

  /** Las extensiones activas, para las páginas del foro (cualquier miembro). */
  async active(viewer: Viewer): Promise<ActiveExtension[]> {
    const extensions = await listEnabledExtensions(this.pool, viewer.communityId);
    const canWrite = extensions.length > 0 ? await this.canWriteCommunityData(viewer) : false;
    return extensions.map((extension) => {
      const manifest = manifestOf(extension);
      const permissions = manifest.permisos;
      const of = (folder: string) => extension.files.filter((file) => file.path.startsWith(folder));
      return {
        key: extension.key,
        name: extension.name,
        version: extension.version,
        permissions,
        settings: mergeSettings(manifest.ajustes, extension.settings),
        scripts: of('scripts/').map((file) => ({ path: file.path, code: file.content })),
        css: permissions.includes('pagina.estilos') ? of('styles/').map((file) => `/* ${extension.key}/${file.path} */\n${file.content}`).join('\n') : '',
        html: Object.fromEntries(of('html/').map((file) => [file.path.slice('html/'.length, -'.html'.length), file.content])),
        canWriteData: canWrite && permissions.includes('datos.comunidad'),
        pages: manifest.paginas.map((page) => ({
          ...page,
          html: extension.files.find((file) => file.path === `paginas/${page.nombre}.html`)?.content ?? '',
        })),
      };
    });
  }
}
