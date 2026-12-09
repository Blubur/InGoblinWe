import { api, type ActiveExtension, type Conversation, type Forum, type Me, type Topic } from './api';

export interface PreviewTarget {
  /** Dirección de la página donde se ve el archivo (sin los parámetros de la vista previa). */
  path: string;
  /** Si no había ningún ejemplo de esa página (no hay temas, conversaciones…), por qué se abre otra. */
  note?: string;
}

/** Primer foro accesible con temas (o el primero accesible). */
async function firstForum(): Promise<Forum | undefined> {
  const result = await api<{ forums: Forum[] }>('/forums');
  if (!result.ok) return undefined;
  const forums = result.data.forums.filter((forum) => forum.accessible);
  return forums.find((forum) => forum.topicCount > 0) ?? forums[0];
}

/** El tema con la última actividad de los primeros foros que tienen temas. */
async function someTopic(): Promise<Topic | undefined> {
  const result = await api<{ forums: Forum[] }>('/forums');
  if (!result.ok) return undefined;
  const forums = result.data.forums.filter((forum) => forum.accessible && forum.topicCount > 0).slice(0, 5);
  const lists = await Promise.all(forums.map((forum) => api<{ topics: Topic[] }>(`/forums/${forum.id}/topics?limit=1`)));
  const topics = lists.flatMap((list) => (list.ok ? list.data.topics : []));
  return topics.sort((a, b) => String(b.lastPostAt).localeCompare(String(a.lastPostAt)))[0];
}

async function myId(): Promise<string | undefined> {
  const result = await api<Me>('/auth/me');
  return result.ok ? result.data.user.id : undefined;
}

/**
 * Qué página abrir en la vista previa para ver el archivo que se está editando: la plantilla del
 * tema abre un tema, la del perfil tu perfil, una página propia su /p/<nombre>… Los archivos que
 * valen para todo el foro (CSS, JS, barra lateral, ajustes) abren la portada.
 */
export async function previewTarget(filePath: string | undefined): Promise<PreviewTarget> {
  if (!filePath) return { path: '/' };

  const page = /^pages\/(.+)\.(html|md)$/.exec(filePath);
  if (page) return { path: `/p/${page[1]}` };

  const template = /^templates\/([a-z_]+)\.html$/.exec(filePath)?.[1];
  switch (template) {
    case 'foro': {
      const forum = await firstForum();
      return forum ? { path: `/forums/${forum.id}` } : { path: '/', note: 'Todavía no hay foros: se abre la portada.' };
    }
    case 'tema':
    case 'mensaje': {
      const topic = await someTopic();
      return topic ? { path: `/topics/${topic.id}` } : { path: '/', note: 'Todavía no hay temas: se abre la portada.' };
    }
    case 'perfil':
    case 'temas_usuario':
    case 'mensajes_usuario': {
      const id = await myId();
      if (!id) return { path: '/' };
      const suffix = template === 'temas_usuario' ? '/topics' : template === 'mensajes_usuario' ? '/posts' : '';
      return { path: `/users/${id}${suffix}` };
    }
    case 'inventario': {
      const id = await myId();
      return { path: id ? `/inventario/${id}` : '/inventario' };
    }
    case 'conversacion': {
      const result = await api<{ conversations: Conversation[] }>('/conversations?limit=1&offset=0');
      const conversation = result.ok ? result.data.conversations[0] : undefined;
      return conversation
        ? { path: `/mensajes/${conversation.id}` }
        : { path: '/mensajes', note: 'No tienes conversaciones: se abre la lista de mensajes privados.' };
    }
    case 'pagina_extension': {
      const result = await api<{ extensions: ActiveExtension[] }>('/extensions/active');
      const extension = result.ok ? result.data.extensions.find((e) => e.pages.length > 0) : undefined;
      return extension
        ? { path: `/x/${extension.key}/${extension.pages[0]!.nombre}` }
        : { path: '/', note: 'Ninguna extensión activa tiene páginas propias: se abre la portada.' };
    }
    case 'avisos':
      return { path: '/avisos' };
    case 'privados':
      return { path: '/mensajes' };
    case 'nueva_conversacion':
      return { path: '/mensajes/nueva' };
    case 'login':
      return { path: '/login' };
    case 'registro':
      return { path: '/register' };
    case 'miembros':
      return { path: '/miembros' };
    case 'tienda':
      return { path: '/tienda' };
    case 'clasificacion':
      return { path: '/clasificacion' };
    case 'busqueda':
      return { path: '/buscar' };
    default:
      return { path: '/' };
  }
}
