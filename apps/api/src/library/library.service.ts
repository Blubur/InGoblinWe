import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  addLibraryVersion,
  closeLibraryReport,
  createLibraryResource,
  deleteLibraryInstall,
  findLibraryInstall,
  findLibraryResource,
  getLibraryVersion,
  getLibraryVersionById,
  LIBRARY_LIMITS,
  libraryFilesSize,
  listLibraryInstalls,
  listLibraryReports,
  listLibraryResources,
  listLibraryVersions,
  listPendingLibraryVersions,
  logPlatformAction,
  notifyLibrary,
  recordLibraryInstall,
  reportLibraryResource,
  reviewLibraryVersion,
  setLibraryResourceFeatured,
  setLibraryResourceStatus,
  updateLibraryResource,
  type LibraryFile,
  type LibraryInstall,
  type LibraryKind,
  type LibraryReport,
  type LibraryResource,
  type LibrarySort,
  type LibraryStatus,
  type LibraryVersion,
  type LibraryVersionSummary,
  type Pool,
} from '@goblins/database';
import { hasCommunityPermission, type Viewer } from '../forum/viewer';
import { LIMITS, RateLimiter } from '../common/rate-limit';
import type { CustomizationService } from '../customization/customization.service';
import type { ExtensionsService } from '../extensions/extensions.service';
import { compareVersions, parsePackage } from '../extensions/manifest';
import { containsScripts, diffFiles, fileHashes, KIND_LABELS, modifiedPaths, needsReview, uniqueName, type FileChange } from './review';
import type { LibrarySource, ResourceMeta } from './schemas';

/** Lo que la biblioteca necesita de la personalización (en las pruebas se puede sustituir). */
export type LibraryCustomization = Pick<CustomizationService, 'environments' | 'createEnvironment' | 'exportAll' | 'importFiles'>;
/** Y de las extensiones. */
export type LibraryExtensions = Pick<ExtensionsService, 'exportPackage' | 'install' | 'check'>;

/** Qué puede hacer quien mira con la biblioteca en esta comunidad. */
export interface LibraryAccess {
  /** Temas y plantillas (customization.edit). */
  customization: boolean;
  /** Extensiones (extensions.manage). */
  extensions: boolean;
}

/** Un recurso del catálogo, con lo que sabe de él esta comunidad. */
export interface CatalogEntry extends LibraryResource {
  /** Versión instalada en esta comunidad (null: no instalado). */
  installedVersion: number | null;
  /** Si es de quien mira. */
  mine: boolean;
}

export interface ResourceDetail {
  resource: CatalogEntry;
  /** Aprobadas para todos; todas para su autor. */
  versions: LibraryVersionSummary[];
  /** Rutas de la última versión aprobada (o de la última, para su autor), para ver qué trae. */
  paths: string[];
  install: LibraryInstall | null;
  canInstall: boolean;
}

export interface InstalledEntry extends LibraryInstall {
  hasUpdate: boolean;
}

export interface UpdateCheck {
  from: { number: number; label: string | null };
  to: { number: number; label: string | null };
  /** Novedades de las versiones nuevas, la más reciente primero. */
  changes: { number: number; label: string; changelog: string; createdAt: Date }[];
  /** Archivos instalados que se han tocado desde entonces (se sobrescriben, con su historial). */
  modified: string[];
  /** Extensiones: permisos que pide de más (se desactiva hasta revisarla). */
  newPermissions: string[];
  /** Dónde se aplicará: el tema (o null si ya no existe y se creará otro) o la extensión. */
  target: string | null;
}

export interface InstallOutcome {
  install: LibraryInstall;
  /** Temas y plantillas: qué pasó con los archivos. */
  files?: { created: number; updated: number; unchanged: number; errors: { path: string; message: string }[] };
  /** Extensiones: permisos nuevos por los que quedó desactivada. */
  disabledForReview?: string[];
  /** Tema donde se copió (para ir a verlo). */
  environmentId?: string | null;
}

/** Qué cambia de una versión a otra. */
export interface VersionDiff {
  /** null: no hay versión anterior con la que comparar (todo es nuevo). */
  from: { number: number; label: string } | null;
  to: { number: number; label: string };
  /** Solo los archivos que cambian, ordenados por ruta. */
  files: FileChange[];
  /** Archivos que se quedan igual. */
  unchanged: number;
}

function compareVersionFiles(from: LibraryVersion | null, to: LibraryVersion): VersionDiff {
  return {
    from: from ? { number: from.number, label: from.label } : null,
    to: { number: to.number, label: to.label },
    ...diffFiles(from?.files ?? [], to.files),
  };
}

function isVisible(resource: LibraryResource): boolean {
  return resource.status === 'activo' && resource.latestVersion > 0;
}

function versionFail(reason: 'not_found' | 'too_many' | 'pending_exists' | 'blocked'): never {
  switch (reason) {
    case 'not_found':
      throw new NotFoundException('Ese recurso no existe');
    case 'too_many':
      throw new BadRequestException(`Como mucho ${LIBRARY_LIMITS.maxVersions} versiones por recurso`);
    case 'pending_exists':
      throw new ConflictException('Ya hay una versión esperando revisión. Cuando la revisen podrás mandar otra.');
    case 'blocked':
      throw new ForbiddenException('Este recurso está bloqueado por la plataforma');
  }
}

/**
 * Biblioteca comunitaria (documento unificado 9). Los administradores publican desde su comunidad
 * temas, plantillas sueltas y extensiones; las demás comunidades los instalan como copia, con aviso
 * cuando sale una versión nueva. Lo que lleva JavaScript espera la aprobación de la plataforma.
 *
 * Permisos: temas y plantillas, customization.edit; extensiones, extensions.manage (en la comunidad
 * desde la que se publica o se instala). Gestionar un recurso: su autor. Revisar, bloquear y
 * destacar: la propietaria de la plataforma (métodos owner*, desde el panel central).
 */
export class LibraryService {
  constructor(
    private readonly pool: Pool,
    private readonly customization: LibraryCustomization,
    private readonly extensions: LibraryExtensions,
    private readonly limiter: RateLimiter = new RateLimiter(null),
  ) {}

  async access(viewer: Viewer): Promise<LibraryAccess> {
    const [customization, extensions] = await Promise.all([
      hasCommunityPermission(this.pool, viewer, 'customization.edit'),
      hasCommunityPermission(this.pool, viewer, 'extensions.manage'),
    ]);
    return { customization, extensions };
  }

  private async requireBrowse(viewer: Viewer): Promise<LibraryAccess> {
    const access = await this.access(viewer);
    if (!access.customization && !access.extensions) {
      throw new ForbiddenException('La biblioteca es para quien gestiona la personalización o las extensiones');
    }
    return access;
  }

  private async requireKind(viewer: Viewer, kind: LibraryKind): Promise<void> {
    const access = await this.access(viewer);
    const allowed = kind === 'extension' ? access.extensions : access.customization;
    if (!allowed) {
      throw new ForbiddenException(
        kind === 'extension' ? 'No tienes permiso para gestionar las extensiones' : 'No tienes permiso para editar la personalización',
      );
    }
  }

  private async requireResource(id: string): Promise<LibraryResource> {
    const resource = await findLibraryResource(this.pool, id);
    if (!resource) throw new NotFoundException('Ese recurso no existe');
    return resource;
  }

  /** Visible para quien mira: en el catálogo, o suyo. */
  private async requireVisible(viewer: Viewer, id: string): Promise<LibraryResource> {
    const resource = await this.requireResource(id);
    if (!isVisible(resource) && resource.authorUserId !== viewer.userId) throw new NotFoundException('Ese recurso no existe');
    return resource;
  }

  private async requireAuthor(viewer: Viewer, id: string): Promise<LibraryResource> {
    const resource = await this.requireResource(id);
    if (resource.authorUserId !== viewer.userId) throw new ForbiddenException('Solo su autor puede cambiar este recurso');
    return resource;
  }

  private async entries(viewer: Viewer, resources: LibraryResource[]): Promise<CatalogEntry[]> {
    const installed = new Map((await listLibraryInstalls(this.pool, viewer.communityId)).map((install) => [install.resourceId, install.versionNumber]));
    return resources.map((resource) => ({
      ...resource,
      installedVersion: installed.get(resource.id) ?? null,
      mine: resource.authorUserId === viewer.userId,
    }));
  }

  // ---------- Catálogo ----------

  async catalog(
    viewer: Viewer,
    query: { tipo?: LibraryKind; buscar?: string; orden?: LibrarySort; destacados?: boolean; pagina: number },
  ): Promise<{ resources: CatalogEntry[]; total: number; pageSize: number; access: LibraryAccess }> {
    const access = await this.requireBrowse(viewer);
    const { resources, total } = await listLibraryResources(this.pool, {
      kind: query.tipo,
      search: query.buscar,
      sort: query.orden,
      featured: query.destacados,
      limit: LIBRARY_LIMITS.pageSize,
      offset: (query.pagina - 1) * LIBRARY_LIMITS.pageSize,
    });
    return { resources: await this.entries(viewer, resources), total, pageSize: LIBRARY_LIMITS.pageSize, access };
  }

  /** Mis recursos, en cualquier estado. */
  async mine(viewer: Viewer): Promise<CatalogEntry[]> {
    await this.requireBrowse(viewer);
    const { resources } = await listLibraryResources(this.pool, { authorUserId: viewer.userId, sort: 'recientes', limit: 100 });
    return this.entries(viewer, resources);
  }

  async detail(viewer: Viewer, id: string): Promise<ResourceDetail> {
    const access = await this.requireBrowse(viewer);
    const resource = await this.requireVisible(viewer, id);
    const mine = resource.authorUserId === viewer.userId;
    const [versions, install] = await Promise.all([
      listLibraryVersions(this.pool, id, mine),
      findLibraryInstall(this.pool, viewer.communityId, id),
    ]);
    const shown = resource.latestVersion > 0 ? await getLibraryVersion(this.pool, id) : versions[0] ? await getLibraryVersion(this.pool, id, versions[0].number) : null;
    const [entry] = await this.entries(viewer, [resource]);
    return {
      resource: entry!,
      versions,
      paths: shown?.files.map((file) => file.path) ?? [],
      install,
      canInstall: isVisible(resource) && (resource.kind === 'extension' ? access.extensions : access.customization),
    };
  }

  /**
   * Los archivos de una versión, con el formato de exportar (para descargarlos e importarlos a mano).
   * Las no aprobadas solo las descarga su autor.
   */
  async download(
    viewer: Viewer,
    id: string,
    number?: number,
  ): Promise<{ format: 'goblins-customization' | 'goblins-extension'; version: 1; name: string; label: string; files: LibraryFile[] }> {
    await this.requireBrowse(viewer);
    const resource = await this.requireVisible(viewer, id);
    const mine = resource.authorUserId === viewer.userId;
    const version = await getLibraryVersion(this.pool, id, number ?? (resource.latestVersion > 0 ? undefined : (await listLibraryVersions(this.pool, id, true))[0]?.number));
    if (!version || (!mine && version.reviewStatus !== 'aprobada')) throw new NotFoundException('Esa versión no existe');
    return {
      format: resource.kind === 'extension' ? 'goblins-extension' : 'goblins-customization',
      version: 1,
      name: resource.name,
      label: version.label,
      files: version.files,
    };
  }

  /**
   * Compara dos versiones (las no aprobadas, solo su autor). Sin `hasta`, la última que ve quien
   * mira; sin `desde`, la anterior a `hasta`.
   */
  async diff(viewer: Viewer, id: string, query: { desde?: number; hasta?: number }): Promise<VersionDiff> {
    await this.requireBrowse(viewer);
    const resource = await this.requireVisible(viewer, id);
    const versions = await listLibraryVersions(this.pool, id, resource.authorUserId === viewer.userId);
    const toNumber = query.hasta ?? versions[0]?.number;
    if (toNumber === undefined || !versions.some((version) => version.number === toNumber)) throw new NotFoundException('Esa versión no existe');
    let fromNumber = query.desde;
    if (fromNumber === undefined) {
      fromNumber = versions.find((version) => version.number < toNumber)?.number;
    } else if (!versions.some((version) => version.number === fromNumber)) {
      throw new NotFoundException('Esa versión no existe');
    }
    const [from, to] = await Promise.all([
      fromNumber === undefined ? null : getLibraryVersion(this.pool, id, fromNumber),
      getLibraryVersion(this.pool, id, toNumber),
    ]);
    if (!to) throw new NotFoundException('Esa versión no existe');
    return compareVersionFiles(from, to);
  }

  // ---------- Publicar ----------

  /** Reúne los archivos de la propia comunidad según el origen elegido. */
  private async collect(viewer: Viewer, source: LibrarySource): Promise<{ files: LibraryFile[]; extensionKey: string | null; manifestVersion: string | null }> {
    await this.requireKind(viewer, source.kind);
    let files: LibraryFile[];
    let extensionKey: string | null = null;
    let manifestVersion: string | null = null;
    if (source.kind === 'extension') {
      const exported = await this.extensions.exportPackage(viewer, source.extensionKey);
      const parsed = parsePackage(exported);
      if (!parsed.ok) throw new BadRequestException(`La extensión instalada no es un paquete válido: ${parsed.problems.join(' · ')}`);
      files = parsed.extension.files;
      extensionKey = parsed.extension.manifest.id;
      manifestVersion = parsed.extension.manifest.version;
    } else {
      const exported = await this.customization.exportAll(viewer, source.environmentId);
      if (source.kind === 'tema') {
        files = exported.files;
      } else if (source.kind === 'iconos') {
        const icons = exported.files.filter((file) => file.path.toLowerCase().startsWith('icons/'));
        const wanted = source.paths ? new Set(source.paths.map((path) => path.toLowerCase())) : null;
        if (wanted) {
          const missing = [...wanted].filter((path) => !icons.some((file) => file.path.toLowerCase() === path));
          if (missing.length > 0) throw new BadRequestException(`No son iconos de ese tema: ${missing.join(', ')}`);
        }
        files = wanted ? icons.filter((file) => wanted.has(file.path.toLowerCase())) : icons;
        if (files.length === 0) throw new BadRequestException('Ese tema no tiene iconos propios (carpeta icons/)');
      } else {
        const byPath = new Map(exported.files.map((file) => [file.path.toLowerCase(), file]));
        const missing = source.paths.filter((path) => !byPath.has(path.toLowerCase()));
        if (missing.length > 0) throw new BadRequestException(`No existen en ese tema: ${missing.join(', ')}`);
        files = [...new Set(source.paths.map((path) => path.toLowerCase()))].map((path) => byPath.get(path)!);
      }
    }
    if (files.length === 0) throw new BadRequestException('No hay archivos que compartir');
    if (files.length > LIBRARY_LIMITS.maxFiles) throw new BadRequestException(`Como mucho ${LIBRARY_LIMITS.maxFiles} archivos`);
    if (libraryFilesSize(files) > LIBRARY_LIMITS.maxTotalChars) {
      throw new BadRequestException(`Demasiado grande: como mucho ${LIBRARY_LIMITS.maxTotalChars.toLocaleString('es-ES')} caracteres entre todos los archivos`);
    }
    return { files: files.map((file) => ({ path: file.path, content: file.content })), extensionKey, manifestVersion };
  }

  async publish(
    viewer: Viewer,
    input: ResourceMeta & { source: LibrarySource; label?: string; changelog: string },
  ): Promise<{ resource: LibraryResource; version: LibraryVersionSummary }> {
    await this.limiter.hit(`biblioteca:${viewer.userId}`, LIMITS.libraryPublish);
    const { files, extensionKey, manifestVersion } = await this.collect(viewer, input.source);
    const label = manifestVersion ?? (input.label || '1.0');
    const result = await createLibraryResource(
      this.pool,
      {
        kind: input.source.kind,
        name: input.name,
        summary: input.summary,
        description: input.description,
        tags: input.tags,
        license: input.license,
        previewUrls: input.previewUrls,
        authorUserId: viewer.userId,
        originCommunityId: viewer.communityId,
        extensionKey,
      },
      { label, changelog: input.changelog, files, hasScripts: containsScripts(files), needsReview: needsReview(input.source.kind, files), userId: viewer.userId },
    );
    if (!result.ok) throw new BadRequestException(`Como mucho ${LIBRARY_LIMITS.maxResourcesPerAuthor} recursos por cuenta`);
    return { resource: result.resource, version: result.version };
  }

  async addVersion(viewer: Viewer, id: string, input: { source: LibrarySource; label?: string; changelog: string }): Promise<LibraryVersionSummary> {
    const resource = await this.requireAuthor(viewer, id);
    if (input.source.kind !== resource.kind) {
      throw new BadRequestException(`Este recurso es de tipo ${KIND_LABELS[resource.kind]}: la versión nueva tiene que ser del mismo tipo`);
    }
    await this.limiter.hit(`biblioteca:${viewer.userId}`, LIMITS.libraryPublish);
    const { files, extensionKey, manifestVersion } = await this.collect(viewer, input.source);
    const previous = (await listLibraryVersions(this.pool, id, true))[0];
    if (resource.kind === 'extension') {
      if (extensionKey !== resource.extensionKey) {
        throw new BadRequestException(`La extensión tiene que ser «${resource.extensionKey}» (el id del manifiesto no puede cambiar)`);
      }
      if (previous && compareVersions(manifestVersion!, previous.label) <= 0) {
        throw new BadRequestException(`Sube la versión del manifiesto: la última publicada es la ${previous.label}`);
      }
    }
    const label = manifestVersion ?? (input.label || `${(previous?.number ?? 0) + 1}.0`);
    const result = await addLibraryVersion(this.pool, id, {
      label,
      changelog: input.changelog,
      files,
      hasScripts: containsScripts(files),
      needsReview: needsReview(resource.kind, files),
      userId: viewer.userId,
    });
    if (!result.ok) versionFail(result.reason);
    return result.version;
  }

  async updateMeta(viewer: Viewer, id: string, meta: ResourceMeta): Promise<LibraryResource> {
    await this.requireAuthor(viewer, id);
    const updated = await updateLibraryResource(this.pool, id, meta);
    if (!updated) throw new NotFoundException('Ese recurso no existe');
    return updated;
  }

  /** Su autor lo retira del catálogo o lo vuelve a poner (lo bloqueado no lo puede tocar). */
  async setStatus(viewer: Viewer, id: string, status: 'activo' | 'retirado'): Promise<LibraryResource> {
    const resource = await this.requireAuthor(viewer, id);
    if (resource.status === 'bloqueado') throw new ForbiddenException('Este recurso está bloqueado por la plataforma');
    await setLibraryResourceStatus(this.pool, id, status);
    return (await findLibraryResource(this.pool, id))!;
  }

  // ---------- Instalar y actualizar ----------

  async installed(viewer: Viewer): Promise<InstalledEntry[]> {
    await this.requireBrowse(viewer);
    return (await listLibraryInstalls(this.pool, viewer.communityId)).map((install) => ({
      ...install,
      hasUpdate: install.resourceStatus === 'activo' && install.latestVersion > install.versionNumber,
    }));
  }

  private async latestApproved(resource: LibraryResource): Promise<LibraryVersion> {
    if (!isVisible(resource)) throw new BadRequestException('Este recurso no está disponible en la biblioteca');
    const version = await getLibraryVersion(this.pool, resource.id);
    if (!version) throw new NotFoundException('Ese recurso no tiene versiones');
    return version;
  }

  private extensionPackage(files: LibraryFile[]): { format: 'goblins-extension'; version: 1; files: LibraryFile[] } {
    return { format: 'goblins-extension', version: 1, files };
  }

  async install(viewer: Viewer, id: string, options: { environmentId?: string; environmentName?: string }): Promise<InstallOutcome> {
    const resource = await this.requireResource(id);
    await this.requireKind(viewer, resource.kind);
    if (await findLibraryInstall(this.pool, viewer.communityId, id)) {
      throw new ConflictException('Ya lo tienes instalado. Si hay una versión nueva, actualízalo desde «Instalados».');
    }
    const version = await this.latestApproved(resource);
    return this.apply(viewer, resource, version, null, options);
  }

  /** Lleva lo instalado a la última versión aprobada. */
  async update(viewer: Viewer, id: string): Promise<InstallOutcome> {
    const resource = await this.requireResource(id);
    await this.requireKind(viewer, resource.kind);
    const install = await findLibraryInstall(this.pool, viewer.communityId, id);
    if (!install) throw new NotFoundException('No lo tienes instalado');
    const version = await this.latestApproved(resource);
    if (version.number <= install.versionNumber) throw new BadRequestException('Ya tienes la última versión');
    return this.apply(viewer, resource, version, install, {});
  }

  private async apply(
    viewer: Viewer,
    resource: LibraryResource,
    version: LibraryVersion,
    install: LibraryInstall | null,
    options: { environmentId?: string; environmentName?: string },
  ): Promise<InstallOutcome> {
    const hashes = fileHashes(version.files);
    if (resource.kind === 'extension') {
      const result = await this.extensions.install(viewer, this.extensionPackage(version.files), install !== null);
      await recordLibraryInstall(this.pool, {
        communityId: viewer.communityId,
        resourceId: resource.id,
        versionNumber: version.number,
        environmentId: null,
        extensionKey: result.extension.key,
        fileHashes: hashes,
        userId: viewer.userId,
      });
      return { install: (await findLibraryInstall(this.pool, viewer.communityId, resource.id))!, disabledForReview: result.disabledForReview };
    }

    // Temas: en un tema nuevo (copia del principal con los archivos del recurso encima), para
    // probarlo antes de publicarlo. Plantillas e iconos: en el tema elegido (por defecto, el principal).
    let environmentId: string | undefined;
    if (install) {
      environmentId = install.environmentId ?? undefined;
    } else if (resource.kind === 'plantillas' || resource.kind === 'iconos') {
      environmentId = options.environmentId;
    }
    if (resource.kind === 'tema' && !environmentId) {
      const taken = (await this.customization.environments(viewer)).map((environment) => environment.name);
      const created = await this.customization.createEnvironment(viewer, { name: uniqueName(options.environmentName ?? resource.name, taken) });
      environmentId = created.id;
    }
    const report = await this.customization.importFiles(viewer, version.files, environmentId);
    const target = environmentId ?? (await this.customization.environments(viewer)).find((environment) => environment.isMain)?.id ?? null;
    await recordLibraryInstall(this.pool, {
      communityId: viewer.communityId,
      resourceId: resource.id,
      versionNumber: version.number,
      environmentId: target,
      extensionKey: null,
      fileHashes: hashes,
      userId: viewer.userId,
    });
    return { install: (await findLibraryInstall(this.pool, viewer.communityId, resource.id))!, files: report, environmentId: target };
  }

  /** Qué cambiaría al actualizar: novedades, archivos tocados y permisos nuevos. */
  async updateCheck(viewer: Viewer, id: string): Promise<UpdateCheck> {
    const resource = await this.requireResource(id);
    await this.requireKind(viewer, resource.kind);
    const install = await findLibraryInstall(this.pool, viewer.communityId, id);
    if (!install) throw new NotFoundException('No lo tienes instalado');
    const version = await this.latestApproved(resource);
    const changes = (await listLibraryVersions(this.pool, id))
      .filter((entry) => entry.number > install.versionNumber)
      .map((entry) => ({ number: entry.number, label: entry.label, changelog: entry.changelog, createdAt: entry.createdAt }));

    let current: LibraryFile[] = [];
    let newPermissions: string[] = [];
    let target: string | null = null;
    if (resource.kind === 'extension') {
      target = install.extensionKey;
      try {
        current = (await this.extensions.exportPackage(viewer, install.extensionKey ?? '')).files;
      } catch {
        current = []; // La desinstalaron: se volverá a instalar.
        target = null;
      }
      newPermissions = (await this.extensions.check(viewer, this.extensionPackage(version.files))).newPermissions;
    } else if (install.environmentId) {
      target = install.environmentName;
      current = (await this.customization.exportAll(viewer, install.environmentId)).files;
    }
    return {
      from: { number: install.versionNumber, label: install.versionLabel },
      to: { number: version.number, label: version.label },
      changes,
      modified: modifiedPaths(install.fileHashes, current),
      newPermissions,
      target,
    };
  }

  /** Olvida el vínculo: lo instalado se queda, pero ya no avisa de versiones nuevas. */
  async forget(viewer: Viewer, id: string): Promise<void> {
    const resource = await this.requireResource(id);
    await this.requireKind(viewer, resource.kind);
    if (!(await deleteLibraryInstall(this.pool, viewer.communityId, id))) throw new NotFoundException('No lo tienes instalado');
  }

  async report(viewer: Viewer, id: string, reason: string): Promise<void> {
    await this.requireBrowse(viewer);
    await this.requireVisible(viewer, id);
    await this.limiter.hit(`reportes:biblioteca:${viewer.userId}`, LIMITS.reports);
    const result = await reportLibraryResource(this.pool, { resourceId: id, reporterUserId: viewer.userId, communityId: viewer.communityId, reason });
    if (!result.ok) {
      if (result.reason === 'duplicate') throw new ConflictException('Ya lo reportaste; la plataforma lo está mirando');
      throw new NotFoundException('Ese recurso no existe');
    }
  }

  // ---------- Plataforma (panel central) ----------

  async ownerPending(): Promise<Awaited<ReturnType<typeof listPendingLibraryVersions>>> {
    return listPendingLibraryVersions(this.pool);
  }

  /** Una versión con sus archivos, para leer el código antes de aprobarla. */
  async ownerVersion(versionId: string): Promise<{ version: LibraryVersion; resource: LibraryResource }> {
    const version = await getLibraryVersionById(this.pool, versionId);
    if (!version) throw new NotFoundException('Esa versión no existe');
    return { version, resource: (await findLibraryResource(this.pool, version.resourceId))! };
  }

  /** Qué trae una versión respecto a la última aprobada anterior (para revisar solo lo nuevo). */
  async ownerVersionDiff(versionId: string): Promise<VersionDiff> {
    const version = await getLibraryVersionById(this.pool, versionId);
    if (!version) throw new NotFoundException('Esa versión no existe');
    const previous = (await listLibraryVersions(this.pool, version.resourceId)).find((entry) => entry.number < version.number);
    const from = previous ? await getLibraryVersion(this.pool, version.resourceId, previous.number) : null;
    return compareVersionFiles(from, version);
  }

  async ownerReview(versionId: string, input: { approve: boolean; note: string }, actorUserId: string): Promise<LibraryVersionSummary> {
    const result = await reviewLibraryVersion(this.pool, versionId, { ...input, reviewerId: actorUserId });
    if (!result.ok) {
      if (result.reason === 'not_found') throw new NotFoundException('Esa versión no existe');
      throw new ConflictException('Esa versión ya estaba revisada');
    }
    await logPlatformAction(this.pool, {
      actorUserId,
      action: 'library.review',
      targetType: 'library_version',
      targetId: versionId,
      detail: { resourceId: result.resourceId, status: input.approve ? 'aprobada' : 'rechazada', label: result.version.label },
    });
    const resource = await findLibraryResource(this.pool, result.resourceId);
    if (resource?.authorUserId && resource.originCommunityId) {
      const verdict = input.approve ? 'aprobado y ya está en la biblioteca' : 'rechazado';
      const note = input.note ? ` Nota: ${input.note}` : '';
      await notifyLibrary(this.pool, resource.originCommunityId, {
        userId: resource.authorUserId,
        actorId: null,
        details: `Han ${verdict} la versión ${result.version.label} de «${resource.name}».${note}`,
      }).catch((error: unknown) => console.error('[biblioteca] no se pudo avisar al autor', error));
    }
    return result.version;
  }

  async ownerResources(query: { estado?: LibraryStatus; buscar?: string }): Promise<LibraryResource[]> {
    return (await listLibraryResources(this.pool, { all: true, status: query.estado, search: query.buscar, sort: 'recientes', limit: 100 })).resources;
  }

  async ownerSetStatus(id: string, status: 'activo' | 'bloqueado', actorUserId: string): Promise<LibraryResource> {
    if (!(await setLibraryResourceStatus(this.pool, id, status))) throw new NotFoundException('Ese recurso no existe');
    await logPlatformAction(this.pool, { actorUserId, action: 'library.status', targetType: 'library_resource', targetId: id, detail: { status } });
    return (await findLibraryResource(this.pool, id))!;
  }

  async ownerSetFeatured(id: string, featured: boolean, actorUserId: string): Promise<LibraryResource> {
    if (!(await setLibraryResourceFeatured(this.pool, id, featured))) throw new NotFoundException('Ese recurso no existe');
    await logPlatformAction(this.pool, { actorUserId, action: 'library.featured', targetType: 'library_resource', targetId: id, detail: { featured } });
    return (await findLibraryResource(this.pool, id))!;
  }

  async ownerReports(status: 'abierto' | 'cerrado'): Promise<LibraryReport[]> {
    return listLibraryReports(this.pool, status);
  }

  async ownerCloseReport(id: string, actorUserId: string): Promise<void> {
    if (!(await closeLibraryReport(this.pool, id, actorUserId))) throw new NotFoundException('Ese reporte no existe o ya estaba cerrado');
    await logPlatformAction(this.pool, { actorUserId, action: 'library.report_close', targetType: 'library_report', targetId: id });
  }
}
