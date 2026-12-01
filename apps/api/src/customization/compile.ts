import { Script } from 'node:vm';
import { z } from 'zod';

/**
 * Compilación de la personalización de una comunidad (Fase 5, tanda 2). Trabaja solo con los
 * archivos que se le pasan (nunca con el disco del servidor) y no ejecuta nada:
 * - config/theme.json: se valida (librería CSS elegida).
 * - styles/main.scss: se compila a CSS con Dart Sass; @use/@import solo encuentran archivos de
 *   styles/ de la propia comunidad.
 * - styles/**.css: se añaden detrás, por orden alfabético y custom.css al final.
 * - scripts/**.js: se comprueba la sintaxis (sin ejecutarlos) y se guardan por separado, para que
 *   la web los cargue cada uno en su <script> (un error en uno no para a los demás).
 */

/** Librerías CSS que se pueden elegir en config/theme.json (la web sirve sus archivos). */
export const CSS_LIBRARIES = [
  'ninguna',
  'tailwind',
  'bootstrap',
  'bulma',
  'foundation',
  'uikit',
  'pure',
  'milligram',
  'skeleton',
  'pico',
  'spectre',
] as const;
export type CssLibrary = (typeof CSS_LIBRARIES)[number];

export const MAX_CSS_CHARS = 2_000_000;
export const MAX_JS_CHARS = 1_000_000;

const themeSchema = z
  .object({
    library: z
      .enum(CSS_LIBRARIES, { message: `«library» debe ser una de: ${CSS_LIBRARIES.join(', ')}` })
      .default('ninguna'),
  })
  .passthrough();

export interface CompileProblem {
  file: string;
  line?: number;
  message: string;
}

export interface CompiledScript {
  path: string;
  code: string;
}

export type CompileResult =
  | { ok: true; css: string; scripts: CompiledScript[]; library: CssLibrary }
  | { ok: false; problems: CompileProblem[] };

interface SourceFile {
  path: string;
  content: string;
}

/** Orden de los .css y .js: alfabético, y el «custom» de la carpeta al final. */
function ordered(files: SourceFile[], last: string): SourceFile[] {
  return [...files].sort((a, b) => {
    if (a.path === last) return 1;
    if (b.path === last) return -1;
    return a.path.localeCompare(b.path);
  });
}

function lineOf(text: string, index: number): number {
  return text.slice(0, index).split('\n').length;
}

function checkTheme(files: Map<string, string>, problems: CompileProblem[]): CssLibrary {
  const raw = files.get('config/theme.json');
  if (raw === undefined || raw.trim() === '') return 'ninguna';
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const position = /position (\d+)/.exec(message);
    problems.push({ file: 'config/theme.json', line: position ? lineOf(raw, Number(position[1])) : undefined, message: `JSON no válido: ${message}` });
    return 'ninguna';
  }
  const parsed = themeSchema.safeParse(data);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) problems.push({ file: 'config/theme.json', message: issue.message });
    return 'ninguna';
  }
  return parsed.data.library;
}

function checkOtherJson(files: SourceFile[], problems: CompileProblem[]): void {
  for (const file of files) {
    if (!file.path.endsWith('.json') || file.path === 'config/theme.json' || file.content.trim() === '') continue;
    try {
      JSON.parse(file.content);
    } catch (error) {
      problems.push({ file: file.path, message: `JSON no válido: ${error instanceof Error ? error.message : String(error)}` });
    }
  }
}

type SassModule = typeof import('sass');
let sassModule: Promise<SassModule> | undefined;
/** Dart Sass se carga solo cuando hace falta compilar. */
export function loadSass(): Promise<SassModule> {
  sassModule ??= import('sass');
  return sassModule;
}

const SCHEME = 'goblins:';

/** Busca un @use/@import entre los archivos de styles/ (con o sin «_», .scss o .css, o index). */
function resolveStyle(files: Map<string, string>, url: string, from: string | undefined): string | null {
  if (/^[a-z][a-z0-9+.-]*:/i.test(url) && !url.startsWith(SCHEME)) return null; // http:, sass:… no son nuestros.
  const bare = url.startsWith(SCHEME) ? url.slice(SCHEME.length) : url;
  const baseDir = bare.startsWith('styles/') ? '' : (from?.slice(0, from.lastIndexOf('/') + 1) ?? 'styles/');
  const parts: string[] = [];
  for (const part of `${baseDir}${bare}`.split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '.' && part !== '') parts.push(part);
  }
  const target = parts.join('/');
  if (!target.startsWith('styles/')) return null;
  const dir = target.slice(0, target.lastIndexOf('/') + 1);
  const name = target.slice(target.lastIndexOf('/') + 1);
  const hasExtension = /\.(scss|css)$/.test(name);
  const candidates = hasExtension
    ? [target, `${dir}_${name}`]
    : [`${target}.scss`, `${dir}_${name}.scss`, `${target}.css`, `${target}/index.scss`, `${target}/_index.scss`];
  return candidates.find((candidate) => files.has(candidate)) ?? null;
}

async function compileScss(files: Map<string, string>, problems: CompileProblem[]): Promise<string> {
  const entry = 'styles/main.scss';
  const source = files.get(entry);
  if (source === undefined || source.trim() === '') return '';
  let sass: SassModule;
  try {
    sass = await loadSass();
  } catch {
    problems.push({ file: entry, message: 'El compilador de SCSS no está disponible en el servidor.' });
    return '';
  }
  try {
    const result = sass.compileString(source, {
      url: new URL(`${SCHEME}${entry}`),
      syntax: 'scss',
      style: 'expanded',
      charset: false,
      importers: [
        {
          canonicalize(url: string, context: { containingUrl: URL | null }) {
            const from = context.containingUrl?.href.startsWith(SCHEME) ? context.containingUrl.href.slice(SCHEME.length) : undefined;
            const found = resolveStyle(files, url, from);
            return found ? new URL(`${SCHEME}${found}`) : null;
          },
          load(canonicalUrl: URL) {
            const path = canonicalUrl.href.slice(SCHEME.length);
            const contents = files.get(path);
            if (contents === undefined) return null;
            return { contents, syntax: path.endsWith('.css') ? ('css' as const) : ('scss' as const) };
          },
        },
      ],
    });
    return result.css;
  } catch (error) {
    const e = error as { sassMessage?: string; message?: string; span?: { url?: URL; start?: { line: number } } };
    const file = e.span?.url?.href.startsWith(SCHEME) ? e.span.url.href.slice(SCHEME.length) : entry;
    problems.push({
      file,
      line: e.span?.start ? e.span.start.line + 1 : undefined,
      message: e.sassMessage ?? e.message ?? String(error),
    });
    return '';
  }
}

function checkScripts(files: SourceFile[], problems: CompileProblem[]): CompiledScript[] {
  const scripts = ordered(
    files.filter((file) => file.path.startsWith('scripts/') && file.path.endsWith('.js') && file.content.trim() !== ''),
    'scripts/custom.js',
  );
  for (const script of scripts) {
    try {
      // Solo se analiza: new Script compila el código, no lo ejecuta.
      new Script(script.content, { filename: script.path });
    } catch (error) {
      const stack = error instanceof Error ? (error.stack ?? '') : '';
      const line = new RegExp(`${script.path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:(\\d+)`).exec(stack);
      problems.push({
        file: script.path,
        line: line ? Number(line[1]) : undefined,
        message: `Error de sintaxis: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  }
  return scripts.map((script) => ({ path: script.path, code: script.content }));
}

export async function compileCustomization(sources: SourceFile[]): Promise<CompileResult> {
  const problems: CompileProblem[] = [];
  const files = new Map(sources.map((file) => [file.path, file.content]));

  const library = checkTheme(files, problems);
  checkOtherJson(sources, problems);
  const scssCss = await compileScss(files, problems);
  const plainCss = ordered(
    sources.filter((file) => file.path.startsWith('styles/') && file.path.endsWith('.css') && file.content.trim() !== ''),
    'styles/custom.css',
  )
    .map((file) => `/* ${file.path} */\n${file.content}`)
    .join('\n\n');
  const css = [scssCss && `/* styles/main.scss */\n${scssCss}`, plainCss].filter(Boolean).join('\n\n');
  const scripts = checkScripts(sources, problems);

  if (css.length > MAX_CSS_CHARS) problems.push({ file: 'styles/', message: `El CSS resultante pasa de ${MAX_CSS_CHARS} caracteres` });
  const jsChars = scripts.reduce((sum, script) => sum + script.code.length, 0);
  if (jsChars > MAX_JS_CHARS) problems.push({ file: 'scripts/', message: `El JavaScript pasa de ${MAX_JS_CHARS} caracteres` });

  if (problems.length > 0) return { ok: false, problems };
  return { ok: true, css, scripts, library };
}
