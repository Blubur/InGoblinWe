import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  createCustomizationEnvironment,
  deleteCustomizationEnvironment,
  findCustomizationEnvironment,
  listCustomizationEnvironments,
  renameCustomizationEnvironment,
  MAX_ENVIRONMENTS,
  type CustomizationEnvironment,
  type EnvironmentResult,
  createCustomizationFile,
  CUSTOMIZATION_LIMITS,
  customizationUsage,
  deleteCustomizationFile,
  findCustomizationFile,
  findCustomizationVersion,
  listCustomizationFiles,
  listCustomizationFilesWithContent,
  listCustomizationVersions,
  moveCustomizationFile,
  saveCustomizationFile,
  type CustomizationFile,
  type CustomizationFileSummary,
  type CustomizationVersion,
  type Pool,
  type SaveFileResult,
  activateCustomizationPublication,
  createCustomizationPublication,
  deactivateCustomizationPublications,
  findActiveCustomizationPublication,
  listCustomizationPublications,
  type CustomizationPublicationSummary,
  findPublishedPage,
  type PublishedPage,
} from '@goblins/database';
import { compileCustomization, type CompiledScript, type CompileProblem, type CssLibrary } from './compile';
import { hasCommunityPermission, type Viewer } from '../forum/viewer';
import type { ForumService } from '../forum/forum.service';
import { listCommunityMembers, listShortIds } from '@goblins/database';
import { DEFAULT_FILES } from './defaults';
import { ORIGINAL_FILES, ORIGINAL_PATHS, originalContent } from './page-templates';

/** Aviso sobre el contenido de un archivo (no impide guardarlo). */
export interface FileProblem {
  line?: number;
  message: string;
}

/** Lo que cargan las páginas del foro: el CSS compilado, los scripts y la librería CSS. */
/** Plantillas que se sirven a quien no ha entrado. */
const PUBLIC_TEMPLATES: readonly string[] = ['login', 'registro'];

/** Personalización para login y registro (sin sesión): sin scripts. */
export interface PublicSiteCustomization {
  css: string;
  library: string;
  baseCss: boolean;
  zones: Record<string, string>;
  variables: Record<string, string | number | boolean>;
}

export interface SiteCustomization {
  /** Id de la publicación (null en la vista previa). */
  id: string | null;
  css: string;
  scripts: CompiledScript[];
  library: CssLibrary | string;
  /** Si las páginas del foro llevan el CSS base de Goblins (config/theme.json → cssBase). */
  baseCss: boolean;
  /** HTML de las zonas (header, footer, home, sidebar). */
  zones: Record<string, string>;
  /** Páginas propias: nombre → título (el contenido, con GET /customization/page). */
  pages: Record<string, string>;
  /** Variables propias de la comunidad (config/variables.json). */
  variables: Record<string, string | number | boolean>;
  publishedAt: Date | null;
}

export interface TemplateForum {
  id: string;
  nombre: string;
  descripcion: string;
  /** Nombre del icono ('' sin icono): {{ foro.icono | icono }}. */
  icono: string;
  url: string;
  temas: number;
  bloqueado: boolean;
  subforos: TemplateForum[];
}

/** Variables integradas de las plantillas (nombres en español; ver la ayuda del panel). */
export interface TemplateContext {
  comunidad: { nombre: string; url: string };
  usuario: { id: string; nombre: string; avatar: string; es_admin: boolean; perfil_url: string };
  categorias: { nombre: string; icono: string; foros: TemplateForum[] }[];
  foros: TemplateForum[];
  ultimos_temas: {
    id: string;
    titulo: string;
    url: string;
    autor: string;
    autor_url: string;
    cuenta: string;
    respuestas: number;
    fecha: string;
    creado: string;
    foro: string;
    foro_url: string;
    prefijo: string;
    ultimo_autor: string;
    fijado: boolean;
    cerrado: boolean;
  }[];
  estadisticas: { miembros: number; foros: number; temas: number };
}

export type BuildOutcome = { ok: true; site: SiteCustomization } | { ok: false; problems: CompileProblem[] };

function titlesOf(pages: Record<string, { title: string }>): Record<string, string> {
  return Object.fromEntries(Object.entries(pages).map(([slug, page]) => [slug, page.title]));
}

function parseScripts(js: string): CompiledScript[] {
  if (!js) return [];
  try {
    const value = JSON.parse(js) as unknown;
    return Array.isArray(value) ? (value as CompiledScript[]) : [];
  } catch {
    return [];
  }
}

export interface FileListing {
  /** Entorno cuyos archivos se listan. */
  environment: CustomizationEnvironment;
  files: CustomizationFileSummary[];
  /** Rutas que tienen versión original (se pueden devolver a ella). */
  originals: string[];
  usage: { files: number; chars: number };
  limits: typeof CUSTOMIZATION_LIMITS;
}

/**
 * Comprobaciones rápidas al guardar: los .json deben ser JSON válido. No impiden guardar (se
 * puede dejar un archivo a medias); la validación completa llega al publicar.
 */
export function checkContent(path: string, content: string): FileProblem[] {
  if (!path.endsWith('.json') || content.trim() === '') return [];
  try {
    JSON.parse(content);
    return [];
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const position = /position (\d+)/.exec(message);
    const line = position ? content.slice(0, Number(position[1])).split('\n').length : undefined;
    return [{ line, message: `JSON no válido: ${message}` }];
  }
}

function environmentFail(reason: Exclude<EnvironmentResult, { ok: true }>['reason']): never {
  switch (reason) {
    case 'not_found':
      throw new NotFoundException('Ese tema no existe');
    case 'duplicate':
      throw new ConflictException('Ya hay un tema con ese nombre');
    case 'main':
      throw new BadRequestException('El tema principal no se puede borrar');
    case 'too_many':
      throw new BadRequestException(
        `No caben más: como mucho ${MAX_ENVIRONMENTS} temas y ${CUSTOMIZATION_LIMITS.maxFiles} archivos entre todos. Borra algún tema que ya no uses.`,
      );
    case 'too_large':
      throw new BadRequestException(
        `No cabe: entre todos los temas, como mucho ${CUSTOMIZATION_LIMITS.maxTotalChars / 1_000_000} millones de caracteres.`,
      );
  }
}

function fail(result: Exclude<SaveFileResult, { ok: true }>): never {
  switch (result.reason) {
    case 'not_found':
      throw new NotFoundException('El archivo no existe');
    case 'duplicate':
      throw new ConflictException('Ya hay un archivo con esa ruta');
    case 'too_many':
      throw new BadRequestException(`Como mucho ${CUSTOMIZATION_LIMITS.maxFiles} archivos por comunidad`);
    case 'too_large':
      throw new BadRequestException(
        `Demasiado grande: hasta ${CUSTOMIZATION_LIMITS.maxFileChars.toLocaleString('es-ES')} caracteres por archivo y ` +
          `${CUSTOMIZATION_LIMITS.maxTotalChars.toLocaleString('es-ES')} en total`,
      );
    case 'conflict':
      throw new ConflictException({
        statusCode: 409,
        message: 'Otra persona guardó este archivo mientras lo editabas. Recarga para ver su versión.',
        currentVersion: result.currentVersion,
      });
  }
}

/**
 * Archivos de personalización de una comunidad (Fase 5). Solo los administradores de la
 * comunidad; la comunidad sale siempre del host (Viewer), nunca del cliente.
 */
export class CustomizationService {
  constructor(
    private readonly pool: Pool,
    /** Para el contexto de las plantillas (foros y temas según los permisos de quien mira). */
    private readonly forum?: ForumService,
  ) {}

  /** Editar archivos y entornos, y ver la vista previa: administradores o el permiso customization.edit. */
  private async requireEditor(viewer: Viewer): Promise<void> {
    if (!(await hasCommunityPermission(this.pool, viewer, 'customization.edit'))) {
      throw new ForbiddenException('No tienes permiso para editar la personalización');
    }
  }

  /**
   * Publicar, volver a otra publicación o quitarla: administradores o customization.publish. Es de
   * alto riesgo (lo publicado, HTML y scripts incluidos, lo ven todos los miembros).
   */
  private async requirePublisher(viewer: Viewer): Promise<void> {
    if (!(await hasCommunityPermission(this.pool, viewer, 'customization.publish'))) {
      throw new ForbiddenException('No tienes permiso para publicar la personalización');
    }
  }

  /** El entorno pedido (debe ser de esta comunidad) o el principal. */
  private async environment(viewer: Viewer, id?: string): Promise<CustomizationEnvironment> {
    if (!id) {
      const all = await listCustomizationEnvironments(this.pool, viewer.communityId);
      return all.find((environment) => environment.isMain)!;
    }
    const found = await findCustomizationEnvironment(this.pool, viewer.communityId, id);
    if (!found) throw new NotFoundException('Ese tema no existe');
    return found;
  }

  // ---------- Entornos de pruebas ----------

  async environments(viewer: Viewer): Promise<CustomizationEnvironment[]> {
    await this.requireEditor(viewer);
    return listCustomizationEnvironments(this.pool, viewer.communityId);
  }

  /** Entorno nuevo, copia de otro (por defecto, del principal). */
  async createEnvironment(viewer: Viewer, input: { name: string; copyFrom?: string }): Promise<CustomizationEnvironment> {
    await this.requireEditor(viewer);
    const source = await this.environment(viewer, input.copyFrom);
    const result = await createCustomizationEnvironment(this.pool, viewer.communityId, {
      name: input.name,
      copyFrom: source.id,
      userId: viewer.userId,
    });
    if (!result.ok) environmentFail(result.reason);
    return result.environment;
  }

  async renameEnvironment(viewer: Viewer, id: string, name: string): Promise<CustomizationEnvironment> {
    await this.requireEditor(viewer);
    const result = await renameCustomizationEnvironment(this.pool, viewer.communityId, id, name);
    if (!result.ok) environmentFail(result.reason);
    return result.environment;
  }

  async deleteEnvironment(viewer: Viewer, id: string): Promise<void> {
    await this.requireEditor(viewer);
    const result = await deleteCustomizationEnvironment(this.pool, viewer.communityId, id);
    if (!result.ok) environmentFail(result.reason);
  }

  private async requireFile(viewer: Viewer, id: string): Promise<CustomizationFile> {
    const file = await findCustomizationFile(this.pool, viewer.communityId, id);
    if (!file) throw new NotFoundException('El archivo no existe');
    return file;
  }

  /**
   * Lista los archivos. La primera vez crea la estructura inicial, y siempre añade las plantillas
   * originales que falten (páginas, componentes y layouts) (también en comunidades creadas antes de que existieran): si se borra
   * una, vuelve la original.
   */
  async list(viewer: Viewer, environmentId?: string): Promise<FileListing> {
    await this.requireEditor(viewer);
    const environment = await this.environment(viewer, environmentId);
    let files = await listCustomizationFiles(this.pool, viewer.communityId, environment.id);
    const missing: { path: string; content: string; note: string }[] = [];
    if (files.length === 0) missing.push(...DEFAULT_FILES.map((file) => ({ ...file, note: 'Estructura inicial' })));
    const present = new Set(files.map((file) => file.path.toLowerCase()));
    for (const [path, content] of Object.entries(ORIGINAL_FILES)) {
      if (!present.has(path)) missing.push({ path, content, note: 'Plantilla original' });
    }
    for (const file of missing) {
      await createCustomizationFile(this.pool, viewer.communityId, { ...file, userId: viewer.userId, environmentId: environment.id });
    }
    if (missing.length > 0) files = await listCustomizationFiles(this.pool, viewer.communityId, environment.id);
    return {
      environment,
      files,
      originals: ORIGINAL_PATHS,
      usage: await customizationUsage(this.pool, viewer.communityId),
      limits: CUSTOMIZATION_LIMITS,
    };
  }

  /** Devuelve una plantilla de página a su versión original (como una versión nueva). */
  async resetToOriginal(viewer: Viewer, id: string): Promise<CustomizationFile & { problems: FileProblem[] }> {
    await this.requireEditor(viewer);
    const file = await this.requireFile(viewer, id);
    const original = originalContent(file.path);
    if (original === null) throw new BadRequestException('Este archivo no tiene versión original');
    const result = await saveCustomizationFile(this.pool, viewer.communityId, id, {
      content: original,
      userId: viewer.userId,
      note: 'Vuelta a la plantilla original',
    });
    if (!result.ok) fail(result);
    return { ...result.file, problems: checkContent(result.file.path, result.file.content) };
  }

  async get(viewer: Viewer, id: string): Promise<CustomizationFile & { problems: FileProblem[] }> {
    await this.requireEditor(viewer);
    const file = await this.requireFile(viewer, id);
    return { ...file, problems: checkContent(file.path, file.content) };
  }

  async create(
    viewer: Viewer,
    input: { path: string; content?: string },
    environmentId?: string,
  ): Promise<CustomizationFile & { problems: FileProblem[] }> {
    await this.requireEditor(viewer);
    const environment = await this.environment(viewer, environmentId);
    const result = await createCustomizationFile(this.pool, viewer.communityId, { ...input, userId: viewer.userId, environmentId: environment.id });
    if (!result.ok) fail(result);
    return { ...result.file, problems: checkContent(result.file.path, result.file.content) };
  }

  async save(
    viewer: Viewer,
    id: string,
    input: { content: string; baseVersion?: number },
  ): Promise<CustomizationFile & { problems: FileProblem[] }> {
    await this.requireEditor(viewer);
    const result = await saveCustomizationFile(this.pool, viewer.communityId, id, { ...input, userId: viewer.userId });
    if (!result.ok) fail(result);
    return { ...result.file, problems: checkContent(result.file.path, result.file.content) };
  }

  /** Renombrar o mover (cambiar la ruta). */
  async move(viewer: Viewer, id: string, path: string): Promise<CustomizationFile> {
    await this.requireEditor(viewer);
    const result = await moveCustomizationFile(this.pool, viewer.communityId, id, path, viewer.userId);
    if (!result.ok) fail(result);
    return result.file;
  }

  async duplicate(viewer: Viewer, id: string, path: string): Promise<CustomizationFile> {
    await this.requireEditor(viewer);
    const source = await this.requireFile(viewer, id);
    const result = await createCustomizationFile(this.pool, viewer.communityId, {
      path,
      content: source.content,
      userId: viewer.userId,
      note: `Copia de ${source.path}`,
      environmentId: source.environmentId,
    });
    if (!result.ok) fail(result);
    return result.file;
  }

  async remove(viewer: Viewer, id: string): Promise<void> {
    await this.requireEditor(viewer);
    if (!(await deleteCustomizationFile(this.pool, viewer.communityId, id))) throw new NotFoundException('El archivo no existe');
  }

  async versions(viewer: Viewer, id: string): Promise<CustomizationVersion[]> {
    await this.requireEditor(viewer);
    await this.requireFile(viewer, id);
    return listCustomizationVersions(this.pool, viewer.communityId, id);
  }

  async version(viewer: Viewer, id: string, version: number): Promise<{ version: number; content: string }> {
    await this.requireEditor(viewer);
    await this.requireFile(viewer, id);
    const content = await findCustomizationVersion(this.pool, viewer.communityId, id, version);
    if (content === null) throw new NotFoundException('Esa versión no existe (se guardan las últimas)');
    return { version, content };
  }

  /** Restaurar = guardar el contenido de una versión anterior como versión nueva. */
  async restore(viewer: Viewer, id: string, version: number): Promise<CustomizationFile & { problems: FileProblem[] }> {
    const old = await this.version(viewer, id, version);
    const result = await saveCustomizationFile(this.pool, viewer.communityId, id, {
      content: old.content,
      userId: viewer.userId,
      note: `Restaurada desde la versión ${version}`,
    });
    if (!result.ok) fail(result);
    return { ...result.file, problems: checkContent(result.file.path, result.file.content) };
  }

  /** Todos los archivos, para descargarlos como copia o llevarlos a otra comunidad. */
  async exportAll(
    viewer: Viewer,
    environmentId?: string,
  ): Promise<{ format: 'goblins-customization'; version: 1; files: { path: string; content: string }[] }> {
    await this.requireEditor(viewer);
    const environment = await this.environment(viewer, environmentId);
    return {
      format: 'goblins-customization',
      version: 1,
      files: await listCustomizationFilesWithContent(this.pool, viewer.communityId, environment.id),
    };
  }

  /**
   * Importa archivos: los que ya existen (misma ruta) se guardan como versión nueva y los demás
   * se crean. No borra nada. Si uno falla, se informa y se sigue con el resto.
   */
  async importFiles(
    viewer: Viewer,
    files: { path: string; content: string }[],
    environmentId?: string,
  ): Promise<{ created: number; updated: number; unchanged: number; errors: { path: string; message: string }[] }> {
    await this.requireEditor(viewer);
    const environment = await this.environment(viewer, environmentId);
    const existing = new Map(
      (await listCustomizationFiles(this.pool, viewer.communityId, environment.id)).map((file) => [file.path.toLowerCase(), file]),
    );
    const report = { created: 0, updated: 0, unchanged: 0, errors: [] as { path: string; message: string }[] };
    for (const file of files) {
      const current = existing.get(file.path.toLowerCase());
      try {
        if (current) {
          const result = await saveCustomizationFile(this.pool, viewer.communityId, current.id, {
            content: file.content,
            userId: viewer.userId,
          });
          if (!result.ok) fail(result);
          if (result.file.version === current.version) report.unchanged++;
          else report.updated++;
        } else {
          const result = await createCustomizationFile(this.pool, viewer.communityId, {
            ...file,
            userId: viewer.userId,
            note: 'Importado',
            environmentId: environment.id,
          });
          if (!result.ok) fail(result);
          existing.set(file.path.toLowerCase(), result.file);
          report.created++;
        }
      } catch (error) {
        report.errors.push({ path: file.path, message: error instanceof Error ? error.message : String(error) });
      }
    }
    return report;
  }

  // ---------- Compilar y publicar ----------

  private async build(viewer: Viewer, environmentId: string): Promise<ReturnType<typeof compileCustomization>> {
    return compileCustomization(await listCustomizationFilesWithContent(this.pool, viewer.communityId, environmentId));
  }

  /** Compila los archivos de un entorno tal como están, sin publicar (vista previa y errores). */
  async preview(viewer: Viewer, environmentId?: string): Promise<BuildOutcome> {
    await this.requireEditor(viewer);
    const environment = await this.environment(viewer, environmentId);
    const result = await this.build(viewer, environment.id);
    if (!result.ok) return result;
    return {
      ok: true,
      site: {
        id: null,
        css: result.css,
        scripts: result.scripts,
        library: result.library,
        baseCss: result.baseCss,
        zones: result.zones,
        pages: titlesOf(result.pages),
        variables: result.variables,
        publishedAt: null,
      },
    };
  }

  /** Compila un entorno y, si no hay errores, lo publica: desde ese momento lo ven todas las páginas del foro. */
  async publish(viewer: Viewer, environmentId?: string): Promise<BuildOutcome> {
    await this.requirePublisher(viewer);
    const environment = await this.environment(viewer, environmentId);
    const result = await this.build(viewer, environment.id);
    if (!result.ok) return result;
    const publication = await createCustomizationPublication(this.pool, viewer.communityId, {
      css: result.css,
      js: JSON.stringify(result.scripts),
      library: result.library,
      baseCss: result.baseCss,
      zones: result.zones,
      pages: result.pages,
      variables: result.variables,
      userId: viewer.userId,
      environmentId: environment.id,
    });
    return {
      ok: true,
      site: {
        id: publication.id,
        css: publication.css,
        scripts: result.scripts,
        library: publication.library,
        baseCss: publication.baseCss,
        zones: publication.zones,
        pages: publication.pageTitles,
        variables: publication.variables,
        publishedAt: publication.createdAt,
      },
    };
  }

  /** La personalización publicada, para cualquier miembro (null si no hay ninguna activa). */
  async published(viewer: Viewer): Promise<SiteCustomization | null> {
    const publication = await findActiveCustomizationPublication(this.pool, viewer.communityId);
    if (!publication) return null;
    return {
      id: publication.id,
      css: publication.css,
      scripts: parseScripts(publication.js),
      library: publication.library,
      baseCss: publication.baseCss,
      zones: publication.zones,
      pages: publication.pageTitles,
      variables: publication.variables,
      publishedAt: publication.createdAt,
    };
  }

  /**
   * Lo publicado que pueden ver quienes aún no han entrado (login y registro): CSS, librería, las
   * plantillas login y registro con los componentes y layouts, y las variables propias. Nunca el
   * JavaScript personalizado (podría leer las contraseñas) ni el resto de plantillas o páginas.
   */
  async publicSite(communityId: string): Promise<PublicSiteCustomization | null> {
    const publication = await findActiveCustomizationPublication(this.pool, communityId);
    if (!publication) return null;
    const zones = Object.fromEntries(
      Object.entries(publication.zones).filter(([name]) => PUBLIC_TEMPLATES.includes(name) || /^(componentes|layouts|iconos)\//.test(name)),
    );
    return { css: publication.css, library: publication.library, baseCss: publication.baseCss, zones, variables: publication.variables };
  }

  /**
   * Datos para las plantillas (las variables integradas), vistos por quien pregunta: solo los foros
   * y temas que puede abrir. Las páginas, las variables propias, la fecha y la ruta las añade la web.
   */
  async context(
    viewer: Viewer,
    info: { communityName: string; user: { id: string; displayName: string; avatarUrl: string } },
  ): Promise<TemplateContext> {
    if (!this.forum) throw new Error('CustomizationService sin ForumService');
    const [categories, forums, recent, members] = await Promise.all([
      this.forum.listCategories(viewer),
      this.forum.listForums(viewer),
      this.forum.recentTopics(viewer, 10),
      listCommunityMembers(this.pool, viewer.communityId),
    ]);
    // Direcciones cortas (/u23 y /pj12) de quien mira y de los autores de los últimos temas.
    const short = await listShortIds(this.pool, viewer.communityId, {
      userIds: [info.user.id, ...recent.map((topic) => topic.authorId).filter((id): id is string => Boolean(id))],
      characterIds: recent.map((topic) => topic.characterId).filter((id): id is string => Boolean(id)),
    });
    const userUrl = (id: string) => (short.users[id] ? `/u${short.users[id]}` : `/users/${id}`);
    const characterUrl = (id: string) => (short.characters[id] ? `/pj${short.characters[id]}` : `/personajes/${id}`);
    const open = forums.filter((forum) => forum.accessible);
    const forumView = (forum: (typeof open)[number]): TemplateForum => ({
      id: forum.id,
      nombre: forum.name,
      descripcion: forum.description,
      icono: forum.icon,
      url: `/forums/${forum.id}`,
      temas: forum.topicCount,
      bloqueado: forum.isLocked,
      subforos: open.filter((child) => child.parentForumId === forum.id).map((child) => forumView(child)),
    });
    return {
      comunidad: { nombre: info.communityName, url: '/' },
      usuario: {
        id: info.user.id,
        nombre: info.user.displayName,
        avatar: info.user.avatarUrl,
        es_admin: viewer.isAdmin,
        perfil_url: userUrl(info.user.id),
      },
      categorias: categories
        .filter((category) => category.accessible)
        .map((category) => ({
          nombre: category.name,
          icono: category.icon,
          foros: open.filter((forum) => forum.categoryId === category.id && !forum.parentForumId).map(forumView),
        })),
      foros: open.map((forum) => ({ ...forumView(forum), subforos: [] })),
      ultimos_temas: recent.map((topic) => ({
        id: topic.id,
        titulo: topic.title,
        url: `/topics/${topic.id}`,
        autor: topic.characterName ?? topic.authorName ?? 'Usuario eliminado',
        autor_url: topic.characterId ? characterUrl(topic.characterId) : topic.authorId ? userUrl(topic.authorId) : '',
        cuenta: topic.authorName ?? 'Usuario eliminado',
        respuestas: topic.replyCount,
        fecha: topic.lastPostAt.toISOString(),
        creado: topic.createdAt.toISOString(),
        foro: topic.forumName,
        foro_url: `/forums/${topic.forumId}`,
        prefijo: topic.prefixName ?? '',
        ultimo_autor: topic.lastPost ? (topic.lastPost.characterName ?? topic.lastPost.authorName ?? 'Usuario eliminado') : '',
        fijado: topic.isPinned,
        cerrado: topic.isLocked,
      })),
      estadisticas: {
        miembros: members.length,
        foros: open.length,
        temas: open.reduce((sum, forum) => sum + forum.topicCount, 0),
      },
    };
  }

  /**
   * Una página propia (/p/<nombre>): la publicada, para cualquier miembro; con preview, la de los
   * archivos tal como están (solo administradores).
   */
  async page(viewer: Viewer, slug: string, preview: boolean, environmentId?: string): Promise<PublishedPage> {
    const name = slug.toLowerCase();
    if (preview) {
      await this.requireEditor(viewer);
      const environment = await this.environment(viewer, environmentId);
      const result = await this.build(viewer, environment.id);
      if (!result.ok) {
        throw new BadRequestException(`La vista previa tiene errores: ${result.problems.map((p) => `${p.file} ${p.message}`).join(' · ')}`);
      }
      const page = result.pages[name];
      if (!page) throw new NotFoundException('Esa página no existe');
      return page;
    }
    const page = await findPublishedPage(this.pool, viewer.communityId, name);
    if (!page) throw new NotFoundException('Esa página no existe');
    return page;
  }

  async publications(viewer: Viewer): Promise<CustomizationPublicationSummary[]> {
    await this.requireEditor(viewer);
    return listCustomizationPublications(this.pool, viewer.communityId);
  }

  async activate(viewer: Viewer, id: string): Promise<void> {
    await this.requirePublisher(viewer);
    if (!(await activateCustomizationPublication(this.pool, viewer.communityId, id))) {
      throw new NotFoundException('Esa publicación no existe');
    }
  }

  /** Quita la personalización del foro (vuelve el aspecto de Goblins); se puede reactivar. */
  async unpublish(viewer: Viewer): Promise<void> {
    await this.requirePublisher(viewer);
    await deactivateCustomizationPublications(this.pool, viewer.communityId);
  }
}
