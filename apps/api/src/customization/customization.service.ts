import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import {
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
import type { Viewer } from '../forum/viewer';
import type { ForumService } from '../forum/forum.service';
import { listCommunityMembers } from '@goblins/database';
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
  url: string;
  temas: number;
  bloqueado: boolean;
  subforos: TemplateForum[];
}

/** Variables integradas de las plantillas (nombres en español; ver la ayuda del panel). */
export interface TemplateContext {
  comunidad: { nombre: string; url: string };
  usuario: { id: string; nombre: string; avatar: string; es_admin: boolean; perfil_url: string };
  categorias: { nombre: string; foros: TemplateForum[] }[];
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

  private requireAdmin(viewer: Viewer): void {
    if (!viewer.isAdmin) throw new ForbiddenException('Solo los administradores personalizan la comunidad');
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
  async list(viewer: Viewer): Promise<FileListing> {
    this.requireAdmin(viewer);
    let files = await listCustomizationFiles(this.pool, viewer.communityId);
    const missing: { path: string; content: string; note: string }[] = [];
    if (files.length === 0) missing.push(...DEFAULT_FILES.map((file) => ({ ...file, note: 'Estructura inicial' })));
    const present = new Set(files.map((file) => file.path.toLowerCase()));
    for (const [path, content] of Object.entries(ORIGINAL_FILES)) {
      if (!present.has(path)) missing.push({ path, content, note: 'Plantilla original' });
    }
    for (const file of missing) {
      await createCustomizationFile(this.pool, viewer.communityId, { ...file, userId: viewer.userId });
    }
    if (missing.length > 0) files = await listCustomizationFiles(this.pool, viewer.communityId);
    return {
      files,
      originals: ORIGINAL_PATHS,
      usage: await customizationUsage(this.pool, viewer.communityId),
      limits: CUSTOMIZATION_LIMITS,
    };
  }

  /** Devuelve una plantilla de página a su versión original (como una versión nueva). */
  async resetToOriginal(viewer: Viewer, id: string): Promise<CustomizationFile & { problems: FileProblem[] }> {
    this.requireAdmin(viewer);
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
    this.requireAdmin(viewer);
    const file = await this.requireFile(viewer, id);
    return { ...file, problems: checkContent(file.path, file.content) };
  }

  async create(viewer: Viewer, input: { path: string; content?: string }): Promise<CustomizationFile & { problems: FileProblem[] }> {
    this.requireAdmin(viewer);
    const result = await createCustomizationFile(this.pool, viewer.communityId, { ...input, userId: viewer.userId });
    if (!result.ok) fail(result);
    return { ...result.file, problems: checkContent(result.file.path, result.file.content) };
  }

  async save(
    viewer: Viewer,
    id: string,
    input: { content: string; baseVersion?: number },
  ): Promise<CustomizationFile & { problems: FileProblem[] }> {
    this.requireAdmin(viewer);
    const result = await saveCustomizationFile(this.pool, viewer.communityId, id, { ...input, userId: viewer.userId });
    if (!result.ok) fail(result);
    return { ...result.file, problems: checkContent(result.file.path, result.file.content) };
  }

  /** Renombrar o mover (cambiar la ruta). */
  async move(viewer: Viewer, id: string, path: string): Promise<CustomizationFile> {
    this.requireAdmin(viewer);
    const result = await moveCustomizationFile(this.pool, viewer.communityId, id, path, viewer.userId);
    if (!result.ok) fail(result);
    return result.file;
  }

  async duplicate(viewer: Viewer, id: string, path: string): Promise<CustomizationFile> {
    this.requireAdmin(viewer);
    const source = await this.requireFile(viewer, id);
    const result = await createCustomizationFile(this.pool, viewer.communityId, {
      path,
      content: source.content,
      userId: viewer.userId,
      note: `Copia de ${source.path}`,
    });
    if (!result.ok) fail(result);
    return result.file;
  }

  async remove(viewer: Viewer, id: string): Promise<void> {
    this.requireAdmin(viewer);
    if (!(await deleteCustomizationFile(this.pool, viewer.communityId, id))) throw new NotFoundException('El archivo no existe');
  }

  async versions(viewer: Viewer, id: string): Promise<CustomizationVersion[]> {
    this.requireAdmin(viewer);
    await this.requireFile(viewer, id);
    return listCustomizationVersions(this.pool, viewer.communityId, id);
  }

  async version(viewer: Viewer, id: string, version: number): Promise<{ version: number; content: string }> {
    this.requireAdmin(viewer);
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
  async exportAll(viewer: Viewer): Promise<{ format: 'goblins-customization'; version: 1; files: { path: string; content: string }[] }> {
    this.requireAdmin(viewer);
    return { format: 'goblins-customization', version: 1, files: await listCustomizationFilesWithContent(this.pool, viewer.communityId) };
  }

  /**
   * Importa archivos: los que ya existen (misma ruta) se guardan como versión nueva y los demás
   * se crean. No borra nada. Si uno falla, se informa y se sigue con el resto.
   */
  async importFiles(
    viewer: Viewer,
    files: { path: string; content: string }[],
  ): Promise<{ created: number; updated: number; unchanged: number; errors: { path: string; message: string }[] }> {
    this.requireAdmin(viewer);
    const existing = new Map(
      (await listCustomizationFiles(this.pool, viewer.communityId)).map((file) => [file.path.toLowerCase(), file]),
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

  private async build(viewer: Viewer): Promise<ReturnType<typeof compileCustomization>> {
    return compileCustomization(await listCustomizationFilesWithContent(this.pool, viewer.communityId));
  }

  /** Compila los archivos tal como están, sin publicar (para la vista previa y para ver errores). */
  async preview(viewer: Viewer): Promise<BuildOutcome> {
    this.requireAdmin(viewer);
    const result = await this.build(viewer);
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

  /** Compila y, si no hay errores, publica: desde ese momento lo ven todas las páginas del foro. */
  async publish(viewer: Viewer): Promise<BuildOutcome> {
    this.requireAdmin(viewer);
    const result = await this.build(viewer);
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
      Object.entries(publication.zones).filter(([name]) => PUBLIC_TEMPLATES.includes(name) || /^(componentes|layouts)\//.test(name)),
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
    const open = forums.filter((forum) => forum.accessible);
    const forumView = (forum: (typeof open)[number]): TemplateForum => ({
      id: forum.id,
      nombre: forum.name,
      descripcion: forum.description,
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
        perfil_url: `/users/${info.user.id}`,
      },
      categorias: categories
        .filter((category) => category.accessible)
        .map((category) => ({
          nombre: category.name,
          foros: open.filter((forum) => forum.categoryId === category.id && !forum.parentForumId).map(forumView),
        })),
      foros: open.map((forum) => ({ ...forumView(forum), subforos: [] })),
      ultimos_temas: recent.map((topic) => ({
        id: topic.id,
        titulo: topic.title,
        url: `/topics/${topic.id}`,
        autor: topic.characterName ?? topic.authorName ?? 'Usuario eliminado',
        autor_url: topic.characterId ? `/personajes/${topic.characterId}` : topic.authorId ? `/users/${topic.authorId}` : '',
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
  async page(viewer: Viewer, slug: string, preview: boolean): Promise<PublishedPage> {
    const name = slug.toLowerCase();
    if (preview) {
      this.requireAdmin(viewer);
      const result = await this.build(viewer);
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
    this.requireAdmin(viewer);
    return listCustomizationPublications(this.pool, viewer.communityId);
  }

  async activate(viewer: Viewer, id: string): Promise<void> {
    this.requireAdmin(viewer);
    if (!(await activateCustomizationPublication(this.pool, viewer.communityId, id))) {
      throw new NotFoundException('Esa publicación no existe');
    }
  }

  /** Quita la personalización del foro (vuelve el aspecto de Goblins); se puede reactivar. */
  async unpublish(viewer: Viewer): Promise<void> {
    this.requireAdmin(viewer);
    await deactivateCustomizationPublications(this.pool, viewer.communityId);
  }
}
