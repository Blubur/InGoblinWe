/**
 * Resolutor de acceso y permisos. Es lógica pura (no toca la base de datos), para poder
 * probarla a fondo; los cargadores que alimentan este módulo están en access-loader.ts.
 *
 * Reglas (ver docs/architecture/0003-grupos-y-permisos.md):
 *
 * - Los administradores de la comunidad lo pueden todo.
 * - Leer: hay que pasar TODOS los niveles de la cadena (categoría, foros padre, foro, tema).
 *   Un nivel público deja pasar salvo que una regla lo niegue. Un nivel privado solo deja
 *   pasar si una regla lo permite. Las reglas se resuelven del ámbito más cercano al más
 *   lejano (tema → foro → foros padre → categoría → comunidad) y gana la primera que decide.
 * - En un mismo ámbito, la regla de un usuario gana a las de sus grupos; entre grupos, negar
 *   gana a permitir.
 * - Un elemento aparece en los listados si todos sus niveles superiores se pueden leer y el
 *   propio elemento se puede leer o es visible. Los secretos no aparecen y dan 404.
 * - El autor de un tema siempre puede leerlo.
 */

export const PERMISSIONS = [
  'forum.read',
  'forum.create_topic',
  'forum.reply',
  'forum.lock',
  'forum.delete',
  'forum.create',
  'category.create',
  'category.delete',
  'groups.manage',
  'access.manage',
  'post.scripts',
  'dice.roll',
  // Herramientas de administración (paso 5: permisos por herramienta).
  'customization.edit',
  'customization.publish',
  'profile_fields.manage',
  'prefixes.manage',
  'extensions.manage',
  'dice.manage',
  'economy.manage',
  'moderation.manage',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export function isPermission(value: string): value is Permission {
  return (PERMISSIONS as readonly string[]).includes(value);
}

/** Permisos que un miembro tiene por defecto cuando ninguna regla decide. */
const MEMBER_DEFAULTS: ReadonlySet<Permission> = new Set(['forum.read', 'forum.create_topic', 'forum.reply', 'dice.roll']);

/** Permisos que solo tienen sentido para toda la comunidad. */
export const COMMUNITY_ONLY_PERMISSIONS: ReadonlySet<Permission> = new Set([
  'category.create',
  'groups.manage',
  'access.manage',
  'customization.edit',
  'customization.publish',
  'profile_fields.manage',
  'prefixes.manage',
  'extensions.manage',
  'dice.manage',
  'economy.manage',
  'moderation.manage',
]);

/**
 * Herramientas de Administración: permisos de comunidad que abren una sección del panel. Un grupo
 * con algunas de ellas funciona como un rol propio (p. ej. «Diseño»: customization.edit sin
 * access.manage). customization.publish es de alto riesgo: lo publicado (HTML y scripts) lo ven
 * todos los miembros. extensions.manage también: activar una extensión pone sus scripts (aislados)
 * y su CSS en las páginas de todos.
 */
export const ADMIN_TOOL_PERMISSIONS: readonly Permission[] = [
  'groups.manage',
  'access.manage',
  'category.create',
  'prefixes.manage',
  'profile_fields.manage',
  'customization.edit',
  'customization.publish',
  'extensions.manage',
  'dice.manage',
  'economy.manage',
  'moderation.manage',
];

export type AccessMode = 'public' | 'private';
export type VisibilityMode = 'visible' | 'secret';

export interface Protected {
  access: AccessMode;
  visibility: VisibilityMode;
}

export interface CategoryNode extends Protected {
  id: string;
}

export interface ForumNode extends Protected {
  id: string;
  categoryId: string;
  parentForumId: string | null;
}

export interface TopicNode extends Protected {
  id: string;
  forumId: string;
  authorId: string | null;
}

/** Una regla ya filtrada para la persona: es suya o de uno de sus grupos. */
export interface Rule {
  groupId: string | null;
  userId: string | null;
  categoryId: string | null;
  forumId: string | null;
  topicId: string | null;
  permission: string;
  allowed: boolean;
}

export interface AccessResult {
  /** Puede leer y entrar. */
  allowed: boolean;
  /** Aparece en los listados (aunque no pueda entrar, si es visible). */
  listed: boolean;
}

interface Level {
  node: Protected;
  scopes: Scope[];
  author?: boolean;
}

type Scope = { kind: 'topic' | 'forum' | 'category'; id: string } | { kind: 'community' };

export class AccessResolver {
  private readonly categories = new Map<string, CategoryNode>();
  private readonly forums = new Map<string, ForumNode>();
  private readonly rulesByScope = new Map<string, Rule[]>();

  constructor(
    private readonly userId: string,
    private readonly isAdmin: boolean,
    categories: CategoryNode[],
    forums: ForumNode[],
    rules: Rule[],
  ) {
    for (const c of categories) this.categories.set(c.id, c);
    for (const f of forums) this.forums.set(f.id, f);
    for (const rule of rules) {
      const key = rule.topicId
        ? `topic:${rule.topicId}`
        : rule.forumId
          ? `forum:${rule.forumId}`
          : rule.categoryId
            ? `category:${rule.categoryId}`
            : 'community';
      const list = this.rulesByScope.get(key) ?? [];
      list.push(rule);
      this.rulesByScope.set(key, list);
    }
  }

  /** Decisión de un ámbito: la regla del usuario, si no la de sus grupos (negar gana). */
  private decideAt(scope: Scope, permission: Permission): boolean | undefined {
    const key = scope.kind === 'community' ? 'community' : `${scope.kind}:${scope.id}`;
    const rules = (this.rulesByScope.get(key) ?? []).filter((r) => r.permission === permission);
    const own = rules.find((r) => r.userId === this.userId);
    if (own) return own.allowed;
    const groupRules = rules.filter((r) => r.groupId !== null);
    if (groupRules.some((r) => !r.allowed)) return false;
    if (groupRules.some((r) => r.allowed)) return true;
    return undefined;
  }

  /** Ámbitos de más cercano a más lejano, empezando en un foro. null si el foro no existe. */
  private forumScopes(forumId: string): Scope[] | null {
    const scopes: Scope[] = [];
    const seen = new Set<string>();
    let current: ForumNode | undefined = this.forums.get(forumId);
    if (!current) return null;
    let categoryId = current.categoryId;
    while (current && !seen.has(current.id)) {
      seen.add(current.id);
      scopes.push({ kind: 'forum', id: current.id });
      categoryId = current.categoryId;
      current = current.parentForumId ? this.forums.get(current.parentForumId) : undefined;
    }
    scopes.push({ kind: 'category', id: categoryId }, { kind: 'community' });
    return scopes;
  }

  private decide(scopes: Scope[], permission: Permission): boolean | undefined {
    for (const scope of scopes) {
      const decision = this.decideAt(scope, permission);
      if (decision !== undefined) return decision;
    }
    return undefined;
  }

  /** Si se pasa este nivel para leer, mirando las reglas desde él hacia arriba. */
  private passes(node: Protected, scopes: Scope[], isTopicAuthor = false): boolean {
    if (this.isAdmin || isTopicAuthor) return true;
    const decision = this.decide(scopes, 'forum.read');
    return node.access === 'public' ? decision !== false : decision === true;
  }

  private evaluate(levels: Level[]): AccessResult {
    // levels va del más exterior (categoría) al más interior (el propio elemento).
    for (let i = 0; i < levels.length; i++) {
      const level = levels[i]!;
      if (this.passes(level.node, level.scopes, level.author)) continue;
      // Si falla un nivel superior, el elemento queda fuera de los listados. Si falla el
      // propio elemento, aparece en ellos solo cuando es visible.
      const isSelf = i === levels.length - 1;
      return { allowed: false, listed: isSelf && level.node.visibility === 'visible' };
    }
    return { allowed: true, listed: true };
  }

  private forumLevels(forumId: string): Level[] | null {
    const scopes = this.forumScopes(forumId);
    if (!scopes) return null;
    const levels: Level[] = [];
    // scopes = [foro, foro padre..., categoría, comunidad]
    const forumCount = scopes.length - 2;
    for (let i = forumCount - 1; i >= 0; i--) {
      const scope = scopes[i]!;
      if (scope.kind !== 'forum') continue;
      levels.push({ node: this.forums.get(scope.id)!, scopes: scopes.slice(i) });
    }
    const categoryScope = scopes[scopes.length - 2]!;
    if (categoryScope.kind === 'category') {
      const category = this.categories.get(categoryScope.id);
      if (!category) return null;
      levels.unshift({ node: category, scopes: scopes.slice(scopes.length - 2) });
    }
    return levels;
  }

  categoryAccess(categoryId: string): AccessResult | null {
    const category = this.categories.get(categoryId);
    if (!category) return null;
    return this.evaluate([{ node: category, scopes: [{ kind: 'category', id: categoryId }, { kind: 'community' }] }]);
  }

  forumAccess(forumId: string): AccessResult | null {
    const levels = this.forumLevels(forumId);
    return levels ? this.evaluate(levels) : null;
  }

  topicAccess(topic: TopicNode): AccessResult | null {
    const levels = this.forumLevels(topic.forumId);
    if (!levels) return null;
    const forumScopes = this.forumScopes(topic.forumId)!;
    levels.push({
      node: topic,
      scopes: [{ kind: 'topic', id: topic.id }, ...forumScopes],
      author: topic.authorId !== null && topic.authorId === this.userId,
    });
    return this.evaluate(levels);
  }

  /**
   * Si la persona tiene el permiso. Sin ámbito, o con 'community', cuenta solo lo concedido a
   * toda la comunidad. Con un foro o un tema, se resuelve de lo más cercano a lo más lejano.
   * Para leer, usa forumAccess/topicAccess: esto no mira el acceso.
   */
  can(permission: Permission, scope?: { forumId?: string; categoryId?: string; topic?: TopicNode }): boolean {
    if (this.isAdmin) return true;
    let scopes: Scope[] = [{ kind: 'community' }];
    if (scope?.topic) {
      const forumScopes = this.forumScopes(scope.topic.forumId);
      if (!forumScopes) return false;
      scopes = [{ kind: 'topic', id: scope.topic.id }, ...forumScopes];
    } else if (scope?.forumId) {
      const forumScopes = this.forumScopes(scope.forumId);
      if (!forumScopes) return false;
      scopes = forumScopes;
    } else if (scope?.categoryId) {
      scopes = [{ kind: 'category', id: scope.categoryId }, { kind: 'community' }];
    }
    const decision = this.decide(scopes, permission);
    return decision ?? MEMBER_DEFAULTS.has(permission);
  }

  /** Si tiene el permiso en algún sitio: en toda la comunidad o en al menos un foro. */
  canAnywhere(permission: Permission): boolean {
    if (this.can(permission)) return true;
    for (const forumId of this.forums.keys()) if (this.can(permission, { forumId })) return true;
    return false;
  }
}
