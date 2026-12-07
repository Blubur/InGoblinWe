/**
 * Genera la descripción OpenAPI 3.1 de la API (apps/api/openapi.json) a partir del código, sin
 * dependencias nuevas ni decoradores extra:
 *
 * 1. Lee los controladores (`*.controller.ts`) con el compilador de TypeScript: rutas, verbos,
 *    @HttpCode, parámetros (@Param, @Query, @Body), el comentario JSDoc de cada método y qué
 *    función de acceso llama (requireViewer, requireOwner…).
 * 2. Dentro de cada método busca las llamadas `parse(esquema, variable)` para saber con qué
 *    esquema zod se valida el cuerpo, la consulta o cada parámetro.
 * 3. Carga esos esquemas ya compilados y los convierte a JSON Schema con `z.toJSONSchema`.
 *
 * Uso: `pnpm --filter @goblins/api openapi` (compila y ejecuta dist/openapi/generate.js).
 * Las respuestas no están descritas (los servicios devuelven tipos TypeScript, no esquemas).
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import ts from 'typescript';
import { z } from 'zod';
import { SPEC_FILE } from './spec-file';

export { SPEC_FILE };

const VERBS = { Get: 'get', Post: 'post', Put: 'put', Patch: 'patch', Delete: 'delete' } as const;
type Verb = (typeof VERBS)[keyof typeof VERBS];

/** Un esquema exportado por un módulo: ruta relativa a src (con /, sin extensión) y nombre. */
export interface SchemaRef {
  module: string;
  name: string;
}

export type Scope = 'comunidad' | 'propietaria' | 'panel' | 'sesion' | 'publica';

export interface RouteParam {
  name: string;
  schema?: SchemaRef;
}

export interface RouteInfo {
  method: Verb;
  /** Con el prefijo /api/v1 y los parámetros como {id}. */
  path: string;
  controller: string;
  handler: string;
  /** Carpeta del controlador (forum, library…). */
  group: string;
  description: string;
  status: number;
  scope: Scope;
  params: RouteParam[];
  /** Consulta validada entera con un esquema (@Query() query + parse(x, query)). */
  query?: SchemaRef;
  /** Campos de consulta sueltos (@Query('de') of). */
  queryFields: RouteParam[];
  /** undefined: no lee el cuerpo. null: lo lee, pero no con parse(esquema, …). */
  body?: SchemaRef | null;
  /** parse(esquema, body ?? …): se puede mandar sin cuerpo. */
  bodyOptional?: boolean;
}

/**
 * Cuerpos que el controlador pasa tal cual al servicio y que este valida con su propio esquema
 * (operationId → esquema). Mantener a mano: son pocos.
 */
const BODY_OVERRIDES: Record<string, SchemaRef> = {
  ExtensionsController_check: { module: 'extensions/manifest', name: 'packageSchema' },
  ExtensionsController_install: { module: 'extensions/manifest', name: 'packageSchema' },
  ExtensionsController_saveFiles: { module: 'extensions/manifest', name: 'packageSchema' },
};

const SCOPE_CALLS: Record<string, Scope> = {
  requireViewer: 'comunidad',
  requireOwner: 'propietaria',
  requirePanelAuth: 'panel',
  requireSession: 'sesion',
};

const SCOPE_TEXT: Record<Scope, string> = {
  comunidad: 'Dentro de una comunidad (host <foro>.<dominio>), con sesión iniciada y siendo miembro.',
  propietaria: 'Solo cuentas propietarias de la plataforma.',
  panel: 'En el dominio de la plataforma, con sesión iniciada.',
  sesion: 'Con sesión iniciada.',
  publica: 'No exige sesión (puede comprobar otras cosas).',
};

function listControllers(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listControllers(full));
    else if (entry.name.endsWith('.controller.ts')) out.push(full);
  }
  return out.sort();
}

function decoratorsOf(node: ts.Node): { name: string; args: readonly ts.Expression[] }[] {
  const list = ts.canHaveDecorators(node) ? (ts.getDecorators(node) ?? []) : [];
  return list.flatMap((decorator) => {
    const call = decorator.expression;
    if (ts.isCallExpression(call) && ts.isIdentifier(call.expression)) return [{ name: call.expression.text, args: call.arguments }];
    return [];
  });
}

function stringArg(args: readonly ts.Expression[]): string | undefined {
  const first = args[0];
  return first && ts.isStringLiteralLike(first) ? first.text : undefined;
}

function joinPath(...parts: string[]): string {
  const joined = parts
    .flatMap((part) => part.split('/'))
    .filter(Boolean)
    .map((segment) => (segment.startsWith(':') ? `{${segment.slice(1)}}` : segment))
    .join('/');
  return `/${joined}`;
}

function jsDocText(node: ts.Node): string {
  const docs = ts.getJSDocCommentsAndTags(node).filter(ts.isJSDoc);
  return docs
    .map((doc) => ts.getTextOfJSDocComment(doc.comment) ?? '')
    .join('\n')
    .trim();
}

/** Qué esquema hay detrás de cada nombre del archivo: importado o exportado en el propio archivo. */
function schemaScope(source: ts.SourceFile, file: string, srcRoot: string): Map<string, SchemaRef> {
  const names = new Map<string, SchemaRef>();
  const own = path.relative(srcRoot, file).replace(/\\/g, '/').replace(/\.ts$/, '');
  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      const specifier = statement.moduleSpecifier.text;
      if (!specifier.startsWith('.')) continue;
      const module = path.posix.normalize(path.posix.join(path.posix.dirname(own), specifier));
      const bindings = statement.importClause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) {
          names.set(element.name.text, { module, name: (element.propertyName ?? element.name).text });
        }
      }
    } else if (ts.isVariableStatement(statement)) {
      const exported = statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword);
      if (!exported) continue;
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) names.set(declaration.name.text, { module: own, name: declaration.name.text });
      }
    }
  }
  return names;
}

/** Recorre los controladores y devuelve todas las rutas, ordenadas por ruta y verbo. */
export function collectRoutes(srcRoot: string): RouteInfo[] {
  const routes: RouteInfo[] = [];
  for (const file of listControllers(srcRoot)) {
    const text = fs.readFileSync(file, 'utf8');
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    const names = schemaScope(source, file, srcRoot);
    const group = path.relative(srcRoot, path.dirname(file)).replace(/\\/g, '/');

    for (const statement of source.statements) {
      if (!ts.isClassDeclaration(statement) || !statement.name) continue;
      const controller = decoratorsOf(statement).find((d) => d.name === 'Controller');
      if (!controller) continue;
      const prefix = stringArg(controller.args) ?? '';

      for (const member of statement.members) {
        if (!ts.isMethodDeclaration(member) || !ts.isIdentifier(member.name)) continue;
        const decorators = decoratorsOf(member);
        const verbDecorator = decorators.find((d) => d.name in VERBS);
        if (!verbDecorator) continue;
        const method = VERBS[verbDecorator.name as keyof typeof VERBS];
        const httpCode = decorators.find((d) => d.name === 'HttpCode')?.args[0];
        const status = httpCode && ts.isNumericLiteral(httpCode) ? Number(httpCode.text) : method === 'post' ? 201 : 200;

        // Qué es cada parámetro del método.
        let bodyVar: string | undefined;
        let queryVar: string | undefined;
        const paramVars = new Map<string, RouteParam>();
        const queryFieldVars = new Map<string, RouteParam>();
        for (const parameter of member.parameters) {
          if (!ts.isIdentifier(parameter.name)) continue;
          const variable = parameter.name.text;
          for (const decorator of decoratorsOf(parameter)) {
            const key = stringArg(decorator.args);
            if (decorator.name === 'Body') bodyVar = variable;
            else if (decorator.name === 'Query' && key) queryFieldVars.set(variable, { name: key });
            else if (decorator.name === 'Query') queryVar = variable;
            else if (decorator.name === 'Param' && key) paramVars.set(variable, { name: key });
          }
        }

        let scope: Scope = 'publica';
        let body: SchemaRef | null | undefined = bodyVar ? null : undefined;
        let bodyOptional = false;
        let query: SchemaRef | undefined;
        const visit = (node: ts.Node): void => {
          if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
            const callee = node.expression.text;
            const found = SCOPE_CALLS[callee];
            if (found && scope === 'publica') scope = found;
            const [schemaArg, rawValue] = node.arguments;
            // parse(esquema, body ?? {}) también cuenta: el cuerpo es opcional.
            const fallback = rawValue && ts.isBinaryExpression(rawValue) && rawValue.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken;
            const valueArg = fallback ? (rawValue as ts.BinaryExpression).left : rawValue;
            if (callee === 'parse' && schemaArg && valueArg && ts.isIdentifier(schemaArg) && ts.isIdentifier(valueArg)) {
              const ref = names.get(schemaArg.text);
              const value = valueArg.text;
              if (ref) {
                if (value === bodyVar && !body) {
                  body = ref;
                  if (fallback) bodyOptional = true;
                }
                else if (value === queryVar && !query) query = ref;
                else {
                  const param = paramVars.get(value) ?? queryFieldVars.get(value);
                  if (param) param.schema ??= ref;
                }
              }
            }
          }
          ts.forEachChild(node, visit);
        };
        if (member.body) visit(member.body);

        // Los parámetros de ruta salen de la propia ruta (también los que el método no recoge).
        const fullPath = joinPath('api/v1', prefix, stringArg(verbDecorator.args) ?? '');
        const declared = [...paramVars.values()];
        const params = [...fullPath.matchAll(/\{([^}]+)\}/g)].map(
          ([, name]) => declared.find((param) => param.name === name) ?? { name: name! },
        );

        if (body === null) body = BODY_OVERRIDES[`${statement.name.text}_${member.name.text}`] ?? null;
        routes.push({
          method,
          path: fullPath,
          controller: statement.name.text,
          handler: member.name.text,
          group,
          description: jsDocText(member),
          status,
          scope,
          params,
          ...(query ? { query } : {}),
          queryFields: [...queryFieldVars.values()],
          ...(body !== undefined ? { body } : {}),
          ...(bodyOptional ? { bodyOptional } : {}),
        });
      }
    }
  }
  return routes.sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));
}

type JsonSchema = Record<string, unknown>;
export type ModuleLoader = (module: string) => Record<string, unknown>;

function toJsonSchema(value: unknown): JsonSchema | undefined {
  if (!value || typeof value !== 'object' || !('safeParse' in value)) return undefined;
  try {
    const schema = z.toJSONSchema(value as z.ZodType, { io: 'input', unrepresentable: 'any' }) as JsonSchema;
    delete schema.$schema;
    return schema;
  } catch {
    return undefined;
  }
}

const ERROR_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    statusCode: { type: 'integer' },
    message: { type: 'string' },
    errors: {
      type: 'array',
      description: 'Solo en 400: un elemento por campo no válido.',
      items: { type: 'object', properties: { field: { type: 'string' }, message: { type: 'string' } } },
    },
  },
  required: ['statusCode', 'message'],
};

const STATUS_TEXT: Record<number, string> = { 200: 'Correcto', 201: 'Creado', 204: 'Sin contenido' };

/** Arma el documento OpenAPI a partir de las rutas y los esquemas. */
export function buildSpec(routes: RouteInfo[], load: ModuleLoader, version: string): Record<string, unknown> {
  const components: Record<string, JsonSchema> = { Error: ERROR_SCHEMA };
  const componentOf = new Map<string, string>(); // "module#name" → nombre del componente
  const modules = new Map<string, Record<string, unknown> | null>();

  const resolve = (ref: SchemaRef): JsonSchema | undefined => {
    if (!modules.has(ref.module)) {
      try {
        modules.set(ref.module, load(ref.module));
      } catch {
        modules.set(ref.module, null);
      }
    }
    return toJsonSchema(modules.get(ref.module)?.[ref.name]);
  };

  /** Esquemas de cuerpo: como componente reutilizable. */
  const componentRef = (ref: SchemaRef): JsonSchema | undefined => {
    const key = `${ref.module}#${ref.name}`;
    let name = componentOf.get(key);
    if (!name) {
      const schema = resolve(ref);
      if (!schema) return undefined;
      name = ref.name;
      // Mismo nombre en otro módulo: se antepone el módulo (economy.settingsSchema).
      if (components[name]) name = `${path.posix.basename(ref.module).replace(/\.(controller|schemas)$/, '')}.${ref.name}`;
      components[name] = schema;
      componentOf.set(key, name);
    }
    return { $ref: `#/components/schemas/${name}` };
  };

  const paths: Record<string, Record<string, unknown>> = {};
  for (const route of routes) {
    const parameters: JsonSchema[] = [];
    for (const param of route.params) {
      parameters.push({ name: param.name, in: 'path', required: true, schema: (param.schema && resolve(param.schema)) ?? { type: 'string' } });
    }
    if (route.query) {
      const schema = resolve(route.query);
      const properties = (schema?.properties ?? {}) as Record<string, JsonSchema>;
      const required = new Set((schema?.required as string[] | undefined) ?? []);
      for (const [name, property] of Object.entries(properties)) {
        const { description, ...rest } = property;
        parameters.push({ name, in: 'query', required: required.has(name), schema: rest, ...(description ? { description } : {}) });
      }
    }
    for (const field of route.queryFields) {
      parameters.push({ name: field.name, in: 'query', required: false, schema: (field.schema && resolve(field.schema)) ?? { type: 'string' } });
    }

    const modifies = route.method !== 'get';
    const security =
      route.scope === 'publica' ? [] : [modifies ? { sesion: [], csrf: [] } : { sesion: [] }];
    const [firstLine, ...rest] = route.description.split('\n');
    const operation: Record<string, unknown> = {
      operationId: `${route.controller}_${route.handler}`,
      tags: [route.group],
      ...(firstLine ? { summary: firstLine.trim() } : {}),
      description: [rest.join('\n').trim(), `**Acceso:** ${SCOPE_TEXT[route.scope]}`].filter(Boolean).join('\n\n'),
      ...(parameters.length ? { parameters } : {}),
      security,
      responses: {
        [String(route.status)]: { description: STATUS_TEXT[route.status] ?? 'Correcto' },
        '4XX': { $ref: '#/components/responses/Error' },
      },
    };
    if (route.body !== undefined) {
      const schema = (route.body && componentRef(route.body)) ?? { type: 'object', description: 'Formato sin describir aquí; ver el código.' };
      operation.requestBody = { required: !route.bodyOptional, content: { 'application/json': { schema } } };
    }
    (paths[route.path] ??= {})[route.method] = operation;
  }

  const sortedComponents = Object.fromEntries(Object.entries(components).sort(([a], [b]) => a.localeCompare(b)));
  return {
    openapi: '3.1.0',
    info: {
      title: 'API de Goblins',
      version,
      description: [
        'API REST de Goblins. Todas las rutas cuelgan de /api/v1.',
        '',
        '**La comunidad sale del host**: las peticiones a `https://<foro>.<dominio>/api/v1/…` actúan sobre ese foro; las del panel central y la plataforma van a `https://<dominio>/api/v1/…`. No hay identificador de comunidad en la URL ni en el cuerpo.',
        '',
        '**Sesión**: cookie `__Host-goblins_session` (en desarrollo, `goblins_session`), que se obtiene con `POST /api/v1/auth/login` en ese mismo host. Las peticiones que modifican datos llevan además la cabecera `x-csrf-token` con el token que devuelven el login y `GET /api/v1/auth/me`, y un `Origin` del mismo host.',
        '',
        'Generado desde el código con `pnpm --filter @goblins/api openapi`. Las respuestas no están descritas en detalle.',
      ].join('\n'),
    },
    servers: [
      { url: 'https://{foro}.{dominio}', description: 'Una comunidad', variables: { foro: { default: 'mi-foro' }, dominio: { default: 'ingoblin.com' } } },
      { url: 'https://{dominio}', description: 'Plataforma y panel central', variables: { dominio: { default: 'ingoblin.com' } } },
    ],
    paths,
    components: {
      schemas: sortedComponents,
      responses: {
        Error: { description: 'Error (400 datos no válidos, 401 sin sesión, 403 sin permiso, 404 no existe, 409 conflicto, 429 demasiados intentos)', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
      },
      securitySchemes: {
        sesion: { type: 'apiKey', in: 'cookie', name: '__Host-goblins_session' },
        csrf: { type: 'apiKey', in: 'header', name: 'x-csrf-token' },
      },
    },
  };
}

/** Rutas cuyo cuerpo no se valida con parse(esquema, cuerpo): salen sin formato en el documento. */
export function undocumentedBodies(routes: RouteInfo[]): string[] {
  return routes.filter((route) => route.body === null).map((route) => `${route.method.toUpperCase()} ${route.path}`);
}

/** El documento como texto estable (mismo resultado en Windows y Linux). */
export function serializeSpec(spec: Record<string, unknown>): string {
  return `${JSON.stringify(spec, null, 2)}\n`;
}

/** Rutas de este código: src (al lado de dist/ o dist-test/) y el openapi.json de apps/api. */
export const API_ROOT = path.dirname(SPEC_FILE);
export const SRC_ROOT = path.join(API_ROOT, 'src');

/** Carga un módulo compilado de esta misma salida (dist/ o dist-test/). */
export const loadCompiled: ModuleLoader = (module) => require(path.join(__dirname, '..', module)) as Record<string, unknown>;

if (require.main === module) {
  const routes = collectRoutes(SRC_ROOT);
  const pkg = JSON.parse(fs.readFileSync(path.join(API_ROOT, 'package.json'), 'utf8')) as { version: string };
  fs.writeFileSync(SPEC_FILE, serializeSpec(buildSpec(routes, loadCompiled, pkg.version)));
  const missing = undocumentedBodies(routes);
  console.log(`openapi.json: ${routes.length} rutas.`);
  if (missing.length) console.log(`Cuerpos sin esquema (${missing.length}):\n  ${missing.join('\n  ')}`);
}
