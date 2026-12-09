/**
 * Plantillas originales de las páginas del foro (Fase 6, tanda 2). Reproducen la estructura que
 * Goblins pinta sin personalizar: al publicarlas tal cual, el foro se ve igual. Cada comunidad las
 * tiene en templates/ y las edita a su gusto; «Volver a la original» recupera estas.
 *
 * Variables de cada página: ver el panel «Variables» del editor (apps/web/lib/templateCatalog.ts).
 * Los {{ componentes.x }} son las partes interactivas (formularios, botones…), que la web monta
 * donde estén; se pueden mover o quitar.
 */

/** Plantillas completas: las páginas (portada, foro, tema, cada mensaje, perfil, avisos, privados, conversaciones, login, registro y listas de un usuario) y la barra lateral. */
export const PAGE_TEMPLATES = ['portada', 'foro', 'tema', 'mensaje', 'barra_lateral', 'perfil', 'avisos', 'privados', 'conversacion', 'login', 'registro', 'nueva_conversacion', 'temas_usuario', 'mensajes_usuario', 'miembros', 'pagina_extension', 'tienda', 'inventario', 'clasificacion', 'busqueda'] as const;
export type PageTemplate = (typeof PAGE_TEMPLATES)[number];

const PORTADA = `{% comentario %}
  Portada del foro: saludo, cifras y categorías con sus foros.
  Variables: usuario, categorias (con su icono, sus foros y subforos; cada foro con su icono), foros, estadisticas.
  Los iconos son nombres: {{ foro.icono | icono }} los pinta (nada si no tiene).
  Componentes: administracion (crear categorías y foros; solo lo ven los administradores).
{% fincomentario %}
<h1 class="hero-title">Hola, {{ usuario.nombre }}</h1>
<p class="subtitle">Esto es lo que hay hoy sobre la mesa.</p>

<div class="stats-row">
  <div class="stat-card lilac">
    <span class="d20 hex">{{ categorias | tamano }}</span>
    <p class="stat-label">Categorías</p>
    <p class="stat-note">para organizarlo todo</p>
  </div>
  <div class="stat-card orchid">
    <span class="d20 hex">{{ foros | tamano }}</span>
    <p class="stat-label">Foros</p>
    <p class="stat-note">para charlar</p>
  </div>
  <div class="stat-card periwinkle">
    <span class="d20 hex{% si estadisticas.temas > 999 %} long{% finsi %}">{{ estadisticas.temas }}</span>
    <p class="stat-label">Temas</p>
    <p class="stat-note">conversaciones</p>
  </div>
</div>

{% si categorias.size == 0 %}
  <p class="notice">{% si usuario.es_admin %}Todavía no hay nada. Crea la primera categoría aquí abajo.{% sino %}Este foro aún está vacío.{% finsi %}</p>
{% finsi %}

{% para categoria en categorias %}
<section class="category">
  <h2><span class="hl">{{ categoria.icono | icono }}{{ categoria.nombre }}</span> {{ categoria.acceso }}</h2>
  <div class="card forum-card">
    {% si categoria.foros.size == 0 %}
      <p class="notice">Sin foros todavía.</p>
    {% sino %}
    <ul class="forum-list">
      {% para foro en categoria.foros %}
      <li>
        <div class="forum-row">
          <div>
            {{ foro.icono | icono }}{% si foro.accesible %}<a href="{{ foro.url }}">{{ foro.nombre }}</a>{% sino %}<span>{{ foro.nombre }}</span><span class="badge neutral">privado</span>{% finsi %}
            {% si foro.bloqueado %}<span class="badge suspended">bloqueado</span>{% finsi %}
            {% si foro.descripcion != "" %}<p class="muted">{{ foro.descripcion }}</p>{% finsi %}
            {% si foro.acceso %}<p>{{ foro.acceso }}</p>{% finsi %}
          </div>
          <span class="muted count">{{ foro.temas | plural: "tema", "temas" }}</span>
        </div>
        {% si foro.subforos.size > 0 %}
        <ul class="forum-list">
          {% para subforo en foro.subforos %}
          <li>
            <div class="forum-row" style="padding-left: 20px">
              <div>
                {{ subforo.icono | icono }}{% si subforo.accesible %}<a href="{{ subforo.url }}">{{ subforo.nombre }}</a>{% sino %}<span>{{ subforo.nombre }}</span><span class="badge neutral">privado</span>{% finsi %}
                {% si subforo.bloqueado %}<span class="badge suspended">bloqueado</span>{% finsi %}
                {% si subforo.descripcion != "" %}<p class="muted">{{ subforo.descripcion }}</p>{% finsi %}
                {% si subforo.acceso %}<p>{{ subforo.acceso }}</p>{% finsi %}
              </div>
              <span class="muted count">{{ subforo.temas | plural: "tema", "temas" }}</span>
            </div>
          </li>
          {% finpara %}
        </ul>
        {% finsi %}
      </li>
      {% finpara %}
    </ul>
    {% finsi %}
  </div>
</section>
{% finpara %}

{{ componentes.administracion }}
`;

const FORO = `{% comentario %}
  Página de un foro: migas, título, filtros y lista de temas.
  Variables: foro (nombre, descripcion, icono —su nombre: {{ foro.icono | icono }}—, url…), migas (foros padre), temas (cada tema: titulo, url, autor_enlace, creado,
  respuestas, ultimo_mensaje, ultimo_enlace, sin_leer, fijado, cerrado, prefijo_html…).
  Componentes: filtro_prefijos, marcar_leido, cargar_mas, nuevo_tema.
{% fincomentario %}
{% incluir "migas" actual: foro.nombre %}

<h2 class="page-title">{{ foro.icono | icono }}{{ foro.nombre }}{% si foro.bloqueado %}<span class="badge suspended">bloqueado</span>{% finsi %}</h2>
{% si foro.descripcion != "" %}<p class="muted">{{ foro.descripcion }}</p>{% finsi %}
{% si foro.acceso %}<p>{{ foro.acceso }}</p>{% finsi %}

{{ componentes.filtro_prefijos }}
{{ componentes.marcar_leido }}

<div class="card forum-card">
  {% si temas.size == 0 %}
    <p class="notice">Todavía no hay temas. Crea el primero.</p>
  {% sino %}
  <ul class="forum-list">
    {% para tema en temas %}
    <li class="forum-row{% si tema.sin_leer %} unread{% finsi %}">
      <div>
        {% si tema.sin_leer %}<span class="unread-dot" title="Mensajes sin leer" aria-label="Mensajes sin leer"></span>{% finsi %}
        {{ tema.prefijo_html }}
        <a href="{{ tema.url }}" class="topic-title">{{ tema.titulo }}</a>
        {% si tema.fijado %}<span class="badge active">fijado</span>{% finsi %}
        {% si tema.cerrado %}<span class="badge suspended">cerrado</span>{% finsi %}
        {% si tema.sin_leer %}<a href="{{ tema.url_primer_sin_leer }}" class="badge new">nuevo · ir al primero sin leer</a>{% finsi %}
        <p class="muted">
          por {{ tema.autor_enlace }} · {{ tema.creado | fecha }}{% si tema.ultima_pagina_url %} · <a href="{{ tema.ultima_pagina_url }}">última página</a>{% finsi %}
        </p>
      </div>
      <span class="muted count">
        {{ tema.respuestas | plural: "respuesta", "respuestas" }}<br>
        {{ tema.ultimo_mensaje | fecha }}
        {% si tema.respuestas > 0 y tema.ultimo_enlace %}<br>último: {{ tema.ultimo_enlace }}{% finsi %}
      </span>
    </li>
    {% finpara %}
  </ul>
  {% finsi %}
</div>
{{ componentes.cargar_mas }}

<h2>Nuevo tema</h2>
{{ componentes.nuevo_tema }}
`;

const TEMA = `{% comentario %}
  Página de un tema: migas, título, botones, encuesta, mensajes y respuesta.
  Variables: tema (titulo, prefijo_html, fijado, cerrado, seguido, mensajes, respuestas), foro,
  migas, pagina_actual, total_paginas y mensajes (cada uno ya pintado con mensaje.html en
  {{ mensaje.tarjeta }}; también sus datos: autor, fecha, firma…).
  Componentes: titulo (título o el formulario para editarlo), moderacion (editar título, fijar,
  cerrar), seguir (seguir el tema, mover, dividir, unir), acceso, encuesta, paginacion, responder.
{% fincomentario %}
{% incluir "migas" %}

{{ componentes.titulo }}
{{ componentes.moderacion }}
{{ componentes.seguir }}
{{ componentes.acceso }}

{{ componentes.encuesta }}
{{ componentes.paginacion }}
{% para mensaje en mensajes %}
  {{ mensaje.tarjeta }}
{% finpara %}
{{ componentes.paginacion }}

<h2 id="responder">Responder</h2>
{{ componentes.responder }}
`;

const MENSAJE = `{% comentario %}
  Cada mensaje de un tema (se repite por cada uno; tema.html los coloca con {{ mensaje.tarjeta }}).
  Variables: mensaje (id, fecha, fecha_edicion, firma, borrado, oculto, es_primero, autor, cuenta,
  personaje, autor_url, cuenta_url, avatar_url, mensajes_autor, temas_autor, rango_autor —vacío si
  no tiene; el miniperfil ya lo muestra—, url, tiradas).
  oculto: lo ha ocultado la moderación; quien no es su autor ni lo modera lo recibe vacío (el
  cuerpo ya pone «Mensaje oculto…»).
  Componentes del mensaje: miniperfil, seleccionar (al dividir el tema), editado (enlace al
  historial), enlace (copiar el enlace), historial, cuerpo (el texto, o el editor al editar, con
  las tiradas de dados debajo), acciones (citar, editar, borrar, ocultar y reportar) y avatar.
  Tiradas de dados: ya salen en el cuerpo. Para pintarlas a tu manera, esconde .dice-rolls con
  CSS y recorre mensaje.tiradas (cada una: notacion, motivo, total, detalle, terminos, fecha).
{% fincomentario %}
{% si mensaje.borrado %}
<article class="card post post-deleted" id="post-{{ mensaje.id }}">
  <p class="post-meta">{{ mensaje.avatar }}<strong>{% si mensaje.cuenta_url %}<a href="{{ mensaje.cuenta_url }}">{{ mensaje.cuenta }}</a>{% sino %}{{ mensaje.cuenta }}{% finsi %}</strong> · {{ mensaje.fecha | fecha }}</p>
  <p class="post-body muted">Mensaje borrado.</p>
</article>
{% sino %}
<article class="card post with-mini" id="post-{{ mensaje.id }}">
  {{ mensaje.miniperfil }}
  <div class="post-main">
    {{ mensaje.seleccionar }}
    <p class="post-meta"><span>{{ mensaje.fecha | fecha }}</span>{{ mensaje.editado }}{{ mensaje.enlace }}</p>
    {{ mensaje.historial }}
    {{ mensaje.cuerpo }}
    {% si mensaje.firma != "" %}<p class="post-signature">{{ mensaje.firma }}</p>{% finsi %}
    {{ mensaje.acciones }}
  </div>
</article>
{% finsi %}
`;

const BARRA_LATERAL = `{% comentario %}
  Barra lateral entera (en todas las páginas del foro; Administración siempre usa la de Goblins).
  Variables: marca (nombre, inicial, lema, url), navegacion (cada enlace: nombre, url, activo,
  contador), accesos (avisos y mensajes: nombre, url, activo, contador), menu_cuenta (nombre, url,
  activo), cuenta (nombre, rol, avatar_url, perfil_url) y todas las generales (usuario, foros…).
  Componentes: boton_menu (abre la barra en el móvil), cuenta (tarjeta con su menú y los iconos de
  avisos y mensajes), salir (botón para cerrar sesión) y extra (la zona templates/sidebar.html).
  Puedes añadir tus propios enlaces a la navegación, quitarlos o mostrarlos solo a algunos:
    {% si usuario.es_admin %}<a href="/p/notas">Notas</a>{% finsi %}
  o un enlace por cada página propia de pages/:
    {% para p en paginas %}<a href="{{ p.url }}">{{ p.titulo }}</a>{% finpara %}
{% fincomentario %}
<div class="sidebar-head">
  <a href="{{ marca.url }}" class="brand plain">
    <span class="logo hex" aria-hidden="true">{{ marca.inicial }}</span>
    <span class="brand-text">
      <strong>{{ marca.nombre }}</strong>
      {% si marca.lema != "" %}<small>{{ marca.lema }}</small>{% finsi %}
    </span>
  </a>
  {{ componentes.boton_menu }}
</div>

<div class="sidebar-body">
  {{ componentes.cuenta }}

  <nav class="sidenav" aria-label="Principal">
    {% para enlace en navegacion %}
    <a href="{{ enlace.url }}"{% si enlace.activo %} class="active" aria-current="page"{% finsi %}>
      <span class="pip hex" aria-hidden="true"></span>{{ enlace.nombre }}
      {% si enlace.contador > 0 %}<span class="nav-badge">{{ enlace.contador }}</span>{% finsi %}
    </a>
    {% finpara %}
  </nav>

  {{ componentes.extra }}
</div>
`;

const PERFIL = `{% comentario %}
  Perfil de una persona (/u23, o /users/…).
  Variables: perfil (id, numero —de miembro en esta comunidad—, url —la corta, /u23—, nombre, avatar_url,
  biografia, firma, es_admin, rol, rango —vacío si no tiene—, miembro_desde, es_yo,
  temas, mensajes, temas_url, mensajes_url, mensaje_privado_url —vacío en el tuyo—, editar_url,
  inventario_url —vacío si no hay tienda o no se puede ver su inventario—, saldo y moneda —sus puntos y cómo se
  llaman; saldo vacío si no se puede ver—, inventario —sus artículos, cada uno: id, nombre, descripcion,
  imagen, cantidad—, comunidades_creadas y comunidades_miembro —cada una: nombre, host—, y secciones).
  perfil.secciones: las secciones que decide la administración (Administración › Perfil), en su orden y solo
  las que quien mira puede ver. Cada una: id, tipo (biografia, firma, campos, actividad, puntos, comunidades,
  recientes, personajes o texto), titulo, restringida y visible_para (si no la ve cualquier miembro, y para
  quién es), contenido (lo que pinta Goblins, con los formularios en el propio perfil) y, según el tipo,
  texto (biografía o firma), campos (nombre, valor, tipo, icono), temas (titulo, url, foro, fecha),
  mensajes (tema, url, extracto, fecha) y personajes (nombre, url, avatar_url).
  Lo de las secciones que quien mira no puede ver llega vacío (también biografia, firma y comunidades).
  Componentes: avatar (grande; o usa <img src="{{ perfil.avatar_url }}">), reportar (botón para reportar el
  perfil a los moderadores; vacío en el tuyo) y campos (todos los campos de la cuenta, para plantillas sin
  secciones).
{% fincomentario %}
<p class="crumbs"><a href="/">Inicio</a> › Perfil</p>
<div class="profile-head">
  {{ componentes.avatar }}
  <h2 class="page-title">{{ perfil.nombre }}{% si perfil.es_admin %}<span class="badge active">administrador</span>{% finsi %}</h2>
</div>
<p class="muted">Miembro desde {{ perfil.miembro_desde | fecha }}{% si perfil.rango != "" %} · <span class="badge rank-badge">{{ perfil.rango }}</span>{% finsi %}</p>
{% si perfil.mensaje_privado_url != "" %}
<p><a href="{{ perfil.mensaje_privado_url }}" class="button-link">Enviar mensaje privado</a></p>
{% finsi %}
{{ componentes.reportar }}

{% para seccion en perfil.secciones %}
<section class="card profile-section profile-section-{{ seccion.tipo }}">
  <h2>{{ seccion.titulo }}{% si seccion.restringida %}<span class="badge neutral profile-section-note">{{ seccion.visible_para }}</span>{% finsi %}</h2>
  {{ seccion.contenido }}
</section>
{% finpara %}
`;

const AVISOS = `{% comentario %}
  Avisos de quien mira (/avisos).
  Variables: avisos (cada uno: id, tipo —respuesta, mencion, cita, privado, reporte, moderacion, inventario o biblioteca—,
  texto —«respondió en»…—, autor, autor_url, titulo, url, sin_leer, fecha, enlace, detalle),
  hay_sin_leer.
  detalle: el texto de los avisos de moderación, inventario y biblioteca (reporte: «Nuevo reporte sobre…» para
  quien modera; moderacion: la sanción o advertencia que has recibido; inventario: el artículo que
  has recibido, y autor quién te lo dio —vacío si fue la administración—); vacío en los demás.
  {{ aviso.enlace }} es el enlace al tema, conversación o reportes que además lo marca como leído
  (con <a href="{{ aviso.url }}"> también se llega, pero sigue sin leer).
  Componentes: marcar_leidos (solo aparece si hay alguno sin leer) y cargar_mas.
{% fincomentario %}
<p class="crumbs"><a href="/">Inicio</a> › Avisos</p>
<h2 class="page-title">Avisos</h2>
<p class="muted">Respuestas en los temas que sigues, menciones con @tu nombre, citas de tus mensajes, mensajes privados nuevos, artículos recibidos y avisos de moderación. Sigues los temas en los que escribes; puedes dejar de seguirlos desde el propio tema.</p>
{{ componentes.marcar_leidos }}
<div class="card">
  {% si avisos.size == 0 %}
    <p class="notice">No tienes avisos.</p>
  {% sino %}
  <ul class="notice-list">
    {% para aviso en avisos %}
    <li class="notice-item{% si aviso.sin_leer %} unread{% finsi %}">
      {% si aviso.sin_leer %}<span class="unread-dot" aria-label="Sin leer"></span>{% finsi %}
      {% si aviso.detalle != "" %}
      <span>{% si aviso.tipo == "inventario" y aviso.autor_url != "" %}<strong>{{ aviso.autor }}</strong> {% finsi %}{{ aviso.detalle }} · {{ aviso.enlace }}</span>
      {% sino %}
      <span><strong>{{ aviso.autor }}</strong> {{ aviso.texto }} {{ aviso.enlace }}</span>
      {% finsi %}
      <span class="muted">{{ aviso.fecha | fecha }}</span>
    </li>
    {% finpara %}
  </ul>
  {% finsi %}
</div>
{{ componentes.cargar_mas }}
`;

const PRIVADOS = `{% comentario %}
  Lista de conversaciones privadas de quien mira (/mensajes).
  Variables: conversaciones (cada una: id, asunto, url, sin_leer, con —«Ana, Bea y 3 más»—,
  participantes —nombre, url—, ultimo_mensaje), nueva_url.
  Componentes: cargar_mas.
{% fincomentario %}
<p class="crumbs"><a href="/">Inicio</a> › Mensajes</p>
<h2 class="page-title">Mensajes privados</h2>
<p class="muted">Conversaciones con otros miembros de esta comunidad, de 2 a 20 personas. Solo las ven quienes participan.</p>
<p><a href="{{ nueva_url }}" class="button-link">Nueva conversación</a></p>
<div class="card forum-card">
  {% si conversaciones.size == 0 %}
    <p class="notice">Todavía no tienes conversaciones.</p>
  {% sino %}
  <ul class="forum-list">
    {% para conversacion en conversaciones %}
    <li class="forum-row{% si conversacion.sin_leer %} unread{% finsi %}">
      <div>
        {% si conversacion.sin_leer %}<span class="unread-dot" title="Mensajes sin leer" aria-label="Mensajes sin leer"></span>{% finsi %}
        <a href="{{ conversacion.url }}" class="topic-title">{{ conversacion.asunto }}</a>
        <p class="muted">Con {{ conversacion.con }}</p>
      </div>
      <span class="muted count">{{ conversacion.ultimo_mensaje | fecha }}</span>
    </li>
    {% finpara %}
  </ul>
  {% finsi %}
</div>
{{ componentes.cargar_mas }}
`;

const CONVERSACION = `{% comentario %}
  Una conversación privada (/mensajes/…).
  Variables: conversacion (id, asunto, url, puede_anadir, mensajes_total, participantes —nombre,
  url, avatar_url—), mensajes de esta página (cada uno: id, autor, autor_url, avatar_url, fecha,
  firma, avatar, cuerpo, reportar), pagina_actual, total_paginas.
  {{ mensaje.cuerpo }} es el texto del mensaje (con su HTML aislado) y {{ mensaje.avatar }} el avatar
  pequeño. {{ mensaje.reportar }} es el botón para reportarlo (vacío en los tuyos: los moderadores
  solo ven un fragmento del mensaje). El id="mensaje-…" sirve para que los avisos lleven a cada mensaje.
  Componentes: participantes (lista y «Añadir personas»), paginacion y responder (el formulario).
{% fincomentario %}
<p class="crumbs"><a href="/">Inicio</a> › <a href="/mensajes">Mensajes</a> › {{ conversacion.asunto }}</p>
<h2 class="page-title">{{ conversacion.asunto }}</h2>
{{ componentes.participantes }}

{{ componentes.paginacion }}
{% para mensaje en mensajes %}
<article id="mensaje-{{ mensaje.id }}" class="card post pm-message">
  <p class="post-meta">
    {{ mensaje.avatar }}
    {% si mensaje.autor_url != "" %}<a href="{{ mensaje.autor_url }}"><strong>{{ mensaje.autor }}</strong></a>{% sino %}<strong>{{ mensaje.autor }}</strong>{% finsi %}
    <span class="muted">{{ mensaje.fecha | fecha }}</span>
  </p>
  {{ mensaje.cuerpo }}
  {% si mensaje.firma != "" %}<p class="post-signature">{{ mensaje.firma }}</p>{% finsi %}
  {{ mensaje.reportar }}
</article>
{% finpara %}
{{ componentes.paginacion }}

<h2 id="responder">Responder</h2>
{{ componentes.responder }}
`;

const LOGIN = `{% comentario %}
  Página para entrar (/login). La ve quien aún no ha entrado: aquí se aplican tu CSS y estas
  plantillas, pero NUNCA tu JavaScript (podría leer las contraseñas).
  Ojo: tus variables propias (config/variables.json) también se ven aquí, sin haber entrado.
  Variables: comunidad (nombre, url), registro_url, tus variables propias, fecha.
  Componentes: formulario (email, contraseña y botón Entrar).
{% fincomentario %}
<main class="auth">
  <span class="logo hex auth-logo" aria-hidden="true">G</span>
  <h1>{{ comunidad.nombre }}</h1>
  <p class="subtitle">Entra con tu cuenta para participar</p>
  {{ componentes.formulario }}
  <p class="hint">¿No tienes cuenta? <a href="{{ registro_url }}">Crea una</a></p>
</main>
`;

const REGISTRO = `{% comentario %}
  Página para crear una cuenta (/register). Como en login: tu CSS y estas plantillas sí, tu
  JavaScript nunca; tus variables propias se ven sin haber entrado.
  Variables: comunidad (nombre, url), login_url, tus variables propias, fecha.
  Componentes: formulario (nombre, email, contraseña y botón Crear cuenta).
{% fincomentario %}
<main class="auth">
  <span class="logo hex auth-logo" aria-hidden="true">G</span>
  <h1>Crear cuenta</h1>
  <p class="subtitle">Crea tu cuenta para unirte a {{ comunidad.nombre }}.</p>
  {{ componentes.formulario }}
  <p class="hint">¿Ya tienes cuenta? <a href="{{ login_url }}">Entrar</a></p>
</main>
`;

const NUEVA_CONVERSACION = `{% comentario %}
  Empezar una conversación privada (/mensajes/nueva).
  Componentes: formulario (para quién, asunto, mensaje y botón Enviar; si se llega desde un
  perfil, la persona ya viene elegida).
{% fincomentario %}
<p class="crumbs"><a href="/">Inicio</a> › <a href="/mensajes">Mensajes</a> › Nueva conversación</p>
<h2 class="page-title">Nueva conversación</h2>
{{ componentes.formulario }}
`;

const TEMAS_USUARIO = `{% comentario %}
  Temas de una persona (/u23/temas), solo los que puede ver quien mira.
  Variables: temas (cada uno: id, titulo, url, foro, foro_url, creado, respuestas), perfil_url.
  Componentes: cargar_mas.
{% fincomentario %}
<p class="crumbs"><a href="/">Inicio</a> › <a href="{{ perfil_url }}">Perfil</a> › Temas</p>
<h2 class="page-title">Temas</h2>
{% si temas.size == 0 %}
  <p class="notice">No ha creado ningún tema que puedas ver.</p>
{% sino %}
<ul class="card forum-card forum-list">
  {% para tema en temas %}
  <li class="forum-row">
    <div>
      <a href="{{ tema.url }}">{{ tema.titulo }}</a>
      <p class="muted">en <a href="{{ tema.foro_url }}">{{ tema.foro }}</a> · {{ tema.creado | fecha }}</p>
    </div>
    <div class="count muted">{{ tema.respuestas | plural: "respuesta", "respuestas" }}</div>
  </li>
  {% finpara %}
</ul>
{% finsi %}
{{ componentes.cargar_mas }}
`;

const MENSAJES_USUARIO = `{% comentario %}
  Mensajes de una persona (/u23/mensajes), solo los que puede ver quien mira.
  Variables: mensajes (cada uno: id, tema, tema_url, url, fecha, extracto —el principio del texto,
  sin formato—), perfil_url.
  Componentes: cargar_mas.
{% fincomentario %}
<p class="crumbs"><a href="/">Inicio</a> › <a href="{{ perfil_url }}">Perfil</a> › Mensajes</p>
<h2 class="page-title">Mensajes</h2>
{% si mensajes.size == 0 %}
  <p class="notice">No ha escrito ningún mensaje que puedas ver.</p>
{% finsi %}
{% para mensaje en mensajes %}
<article class="card post">
  <p class="post-meta">en <a href="{{ mensaje.tema_url }}">{{ mensaje.tema }}</a> · {{ mensaje.fecha | fecha }}</p>
  <p class="post-body">{{ mensaje.extracto }}</p>
</article>
{% finpara %}
{{ componentes.cargar_mas }}
`;

const MIEMBROS = `{% comentario %}
  Directorio de miembros (/miembros). Lo ve cualquier miembro; las cifras no cuentan lo que quien
  mira no puede abrir.
  Variables: miembros de esta página (cada uno: id, nombre, url, avatar_url, avatar, rol, es_admin,
  alta, temas, mensajes, ultimo_mensaje, campos —nombre, valor—, campo["Nombre del campo"], grupos
  —solo para administradores—, es_yo, mensaje_privado_url), total, campos_perfil (nombres de los
  campos que salen en el miniperfil), busqueda, orden (nombre, alta, mensajes, temas, actividad),
  dir (asc, desc), rol_filtro, vista (tabla o tarjetas), pagina_actual, total_paginas.
  Componentes: buscador, filtros (rol y, para administradores, grupo), orden, vista (Tabla /
  Tarjetas), paginacion y avatar (de cada miembro, {{ miembro.avatar }}).
  La dirección guarda la búsqueda: un enlace a /miembros?orden=mensajes&vista=tarjetas abre así.
{% fincomentario %}
<p class="crumbs"><a href="/">Inicio</a> › Miembros</p>
<h2 class="page-title">Miembros</h2>
<div class="directory-bar">
  {{ componentes.buscador }}
  {{ componentes.filtros }}
  {{ componentes.orden }}
  {{ componentes.vista }}
</div>
<p class="muted">{{ total | plural: "miembro", "miembros" }}</p>

{% si miembros.size == 0 %}
  <p class="notice">No hay nadie con esos filtros.</p>
{% sinosi vista == "tarjetas" %}
<div class="member-cards">
  {% para miembro en miembros %}
  <a href="{{ miembro.url }}" class="card member-card plain">
    {{ miembro.avatar }}
    <strong>{{ miembro.nombre }}</strong>
    {% si miembro.es_admin %}<span class="badge active">administrador</span>{% finsi %}
    <small class="muted">{{ miembro.mensajes | plural: "mensaje", "mensajes" }} · {{ miembro.temas | plural: "tema", "temas" }}</small>
  </a>
  {% finpara %}
</div>
{% sino %}
<div class="table-wrap card">
  <table class="member-table">
    <thead>
      <tr>
        <th>Nombre</th>
        <th>Rol</th>
        {% para campo en campos_perfil %}<th>{{ campo }}</th>{% finpara %}
        <th>Temas</th>
        <th>Mensajes</th>
        <th>Último mensaje</th>
        <th>Alta</th>
        {% si usuario.es_admin %}<th>Grupos</th>{% finsi %}
      </tr>
    </thead>
    <tbody>
      {% para miembro en miembros %}
      <tr>
        <td><a href="{{ miembro.url }}" class="member-name">{{ miembro.avatar }}{{ miembro.nombre }}</a></td>
        <td>{% si miembro.es_admin %}<span class="badge active">administrador</span>{% sino %}miembro{% finsi %}</td>
        {% para campo en campos_perfil %}<td>{{ miembro.campo[campo] }}</td>{% finpara %}
        <td>{{ miembro.temas }}</td>
        <td>{{ miembro.mensajes }}</td>
        <td class="muted">{% si miembro.ultimo_mensaje != "" %}{{ miembro.ultimo_mensaje | fecha }}{% sino %}—{% finsi %}</td>
        <td class="muted">{{ miembro.alta | fecha }}</td>
        {% si usuario.es_admin %}<td>{{ miembro.grupos | unir: ", " }}</td>{% finsi %}
      </tr>
      {% finpara %}
    </tbody>
  </table>
</div>
{% finsi %}
{{ componentes.paginacion }}
`;

const PAGINA_EXTENSION = `{% comentario %}
  Página propia de una extensión (/x/<extensión>/<página>; todas usan esta plantilla).
  Variables: extension (id, nombre, version) y extension.pagina (nombre, titulo, url).
  Componentes: contenido (lo que pinta la extensión; sin él, la página queda vacía).
  Para cambiar solo la de una extensión: {% si extension.id == "calendario" %}…{% finsi %}
{% fincomentario %}
<p class="crumbs"><a href="/">Inicio</a> › {{ extension.pagina.titulo }}</p>
<h2 class="page-title">{{ extension.pagina.titulo }}</h2>
<div class="card extension-page">
  {{ componentes.contenido }}
</div>
`;

const TIENDA = `{% comentario %}
  Tienda de la comunidad (/tienda).
  Variables: moneda (cómo se llaman los puntos), saldo (los de quien mira), inventario_url y
  articulos (cada uno: id, nombre, descripcion, imagen, precio, limitado —si tiene existencias—,
  existencias, tienes, apilable, gastable, transferible, comprar).
  Componentes: aviso (lo que pasó al comprar) y, en cada artículo, articulo.comprar (cantidad y botón).
{% fincomentario %}
<p class="crumbs"><a href="/">Inicio</a> › Tienda</p>
<h2 class="page-title">Tienda</h2>
<p class="economy-balance">Tienes <strong>{{ saldo }}</strong> {{ moneda }} · <a href="{{ inventario_url }}">Mi inventario</a></p>
{{ componentes.aviso }}
{% si articulos.size == 0 %}
  <p class="notice">La tienda está vacía.</p>
{% finsi %}
<div class="shop-grid">
  {% para articulo en articulos %}
  <article class="card shop-item">
    {% si articulo.imagen != "" %}<img class="shop-item-image" src="{{ articulo.imagen }}" alt="">{% finsi %}
    <h3>{{ articulo.nombre }}</h3>
    {% si articulo.descripcion != "" %}<p class="muted">{{ articulo.descripcion }}</p>{% finsi %}
    <p class="shop-item-price"><strong>{{ articulo.precio }}</strong> {{ moneda }}</p>
    <p class="muted small-text">{% si articulo.limitado %}Quedan {{ articulo.existencias }} · {% finsi %}Tienes {{ articulo.tienes }}</p>
    {{ articulo.comprar }}
  </article>
  {% finpara %}
</div>
`;

const INVENTARIO = `{% comentario %}
  Inventario de un miembro (/inventario/<id>).
  Variables: persona (id, nombre, avatar_url, url), es_mio, moneda, saldo, tienda_url y articulos
  (cada uno: id, nombre, descripcion, imagen, cantidad, gastable, transferible, acciones).
  Componentes: aviso y, en cada artículo, articulo.acciones (usar y dar; solo en el inventario propio).
{% fincomentario %}
<p class="crumbs"><a href="/">Inicio</a> › Inventario</p>
<h2 class="page-title">{% si es_mio %}Mi inventario{% sino %}Inventario de <a href="{{ persona.url }}">{{ persona.nombre }}</a>{% finsi %}</h2>
<p class="economy-balance"><strong>{{ saldo }}</strong> {{ moneda }}{% si es_mio %} · <a href="{{ tienda_url }}">Ir a la tienda</a>{% finsi %}</p>
{{ componentes.aviso }}
{% si articulos.size == 0 %}
  <p class="notice">{% si es_mio %}Todavía no tienes nada.{% sino %}No tiene nada.{% finsi %}</p>
{% finsi %}
<div class="shop-grid">
  {% para articulo en articulos %}
  <article class="card shop-item">
    {% si articulo.imagen != "" %}<img class="shop-item-image" src="{{ articulo.imagen }}" alt="">{% finsi %}
    <h3>{{ articulo.nombre }}{% si articulo.cantidad > 1 %} <span class="badge neutral">× {{ articulo.cantidad }}</span>{% finsi %}</h3>
    {% si articulo.descripcion != "" %}<p class="muted">{{ articulo.descripcion }}</p>{% finsi %}
    {{ articulo.acciones }}
  </article>
  {% finpara %}
</div>
`;

const CLASIFICACION = `{% comentario %}
  Clasificación de la comunidad (/clasificacion).
  Variables: moneda, medida (ganados, saldo o mensajes: con qué se ordena y se dan los rangos),
  medida_texto («monedas ganadas», «mensajes»…) y clasificacion (cada fila: posicion, nombre, url,
  avatar_url, rango —vacío si no llega a ninguno—, valor —en la medida—, saldo, ganados, mensajes, es_yo).
  Componentes: cargar_mas (más puestos, si los hay).
{% fincomentario %}
<p class="crumbs"><a href="/">Inicio</a> › Clasificación</p>
<h2 class="page-title">Clasificación</h2>
<p class="muted">Ordenada por {{ medida_texto }}.</p>
{% si clasificacion.size == 0 %}
  <p class="notice">Todavía no hay nadie en la clasificación.</p>
{% sino %}
<div class="card table-wrap">
  <table class="ranking-table">
    <thead><tr><th>#</th><th>Miembro</th><th>Rango</th><th>{{ medida_texto }}</th></tr></thead>
    <tbody>
      {% para fila en clasificacion %}
      <tr{% si fila.es_yo %} class="ranking-me"{% finsi %}>
        <td>{{ fila.posicion }}</td>
        <td><a href="{{ fila.url }}">{{ fila.nombre }}</a></td>
        <td>{% si fila.rango != "" %}<span class="badge rank-badge">{{ fila.rango }}</span>{% finsi %}</td>
        <td>{{ fila.valor }}</td>
      </tr>
      {% finpara %}
    </tbody>
  </table>
</div>
{% finsi %}
{{ componentes.cargar_mas }}
`;

const BUSQUEDA = `{% comentario %}
  Búsqueda en temas y mensajes (/buscar). Solo salen los que quien busca puede leer.
  Variables: busqueda (lo que se buscó; vacío si todavía nada), busqueda_tipo (mensajes, temas o
  titulos), orden (relevancia o recientes), busqueda_foro (nombre del foro elegido, o vacío),
  busqueda_autor, total, sin_palabras (true si solo había palabras muy comunes, que no se buscan),
  pagina_actual, total_paginas y resultados (cada uno: tipo —mensaje o tema—, id, titulo,
  titulo_html —con las coincidencias en <mark>—, url —al mensaje que coincide—, tema_url, foro,
  foro_url, autor —el personaje si escribió como personaje—, autor_url, cuenta, personaje, fecha
  —en los temas, la última actividad—, extracto —texto sin formato—, extracto_html —con <mark>—,
  respuestas y prefijo_html —en los temas—).
  Componentes: formulario (buscador, dónde buscar, foro, autor y orden) y paginacion.
  La dirección guarda la búsqueda: un enlace a /buscar?q=dragones&tipo=temas abre así.
{% fincomentario %}
<p class="crumbs"><a href="/">Inicio</a> › Buscar</p>
<h2 class="page-title">Buscar</h2>
{{ componentes.formulario }}
{% si busqueda != "" %}
  {% si sin_palabras %}
    <p class="notice">Escribe alguna palabra más concreta: las muy comunes («el», «de», «que»…) no se buscan.</p>
  {% sino %}
    {% si total == 0 %}
      <p class="muted">No hay resultados que puedas ver.</p>
    {% sino %}
      <p class="muted">{{ total | plural: "resultado", "resultados" }}</p>
    {% finsi %}
  {% finsi %}
{% finsi %}
{% si resultados.size > 0 %}
<ol class="search-results">
  {% para resultado en resultados %}
  <li class="card search-hit">
    <h3 class="search-hit-title">{{ resultado.prefijo_html }} <a href="{{ resultado.url }}">{{ resultado.titulo_html }}</a></h3>
    {% si resultado.extracto != "" %}<p class="search-hit-excerpt">{{ resultado.extracto_html }}</p>{% finsi %}
    <p class="search-hit-meta">
      {% si resultado.autor_url != "" %}<a href="{{ resultado.autor_url }}">{{ resultado.autor }}</a>{% sino %}{{ resultado.autor }}{% finsi %}
      · en <a href="{{ resultado.foro_url }}">{{ resultado.foro }}</a>
      · {{ resultado.fecha | fecha }}
      {% si resultado.tipo == "tema" %}· {{ resultado.respuestas | plural: "respuesta", "respuestas" }}{% finsi %}
    </p>
  </li>
  {% finpara %}
</ol>
{% finsi %}
{{ componentes.paginacion }}
`;

export const PAGE_TEMPLATE_DEFAULTS: Record<PageTemplate, string> = {
  portada: PORTADA,
  foro: FORO,
  tema: TEMA,
  mensaje: MENSAJE,
  barra_lateral: BARRA_LATERAL,
  perfil: PERFIL,
  avisos: AVISOS,
  privados: PRIVADOS,
  conversacion: CONVERSACION,
  login: LOGIN,
  registro: REGISTRO,
  nueva_conversacion: NUEVA_CONVERSACION,
  temas_usuario: TEMAS_USUARIO,
  mensajes_usuario: MENSAJES_USUARIO,
  miembros: MIEMBROS,
  pagina_extension: PAGINA_EXTENSION,
  tienda: TIENDA,
  inventario: INVENTARIO,
  clasificacion: CLASIFICACION,
  busqueda: BUSQUEDA,
};

/** Ruta del archivo de una plantilla de página. */
export function pageTemplatePath(name: PageTemplate): string {
  return `templates/${name}.html`;
}

/**
 * Componentes y layouts originales (templates/componentes/ y templates/layouts/): ejemplos ya
 * hechos que también usan las plantillas originales. Como las de página, vuelven si se borran.
 */
const MIGAS = `{% comentario %}
  Componente «migas»: Inicio › foros padre › página actual.
  Se pone con {% incluir "migas" %} o {% incluir "migas" actual: foro.nombre %}.
  Usa la lista «migas» de la página (cada paso: nombre, url) y, si se le pasa, «actual» (el último
  tramo, sin enlace).
{% fincomentario %}
<p class="crumbs"><a href="/">Inicio</a>{% para paso en migas %} › <a href="{{ paso.url }}">{{ paso.nombre }}</a>{% finpara %}{% si actual %} › {{ actual }}{% finsi %}</p>
`;

const LAYOUT_PAGINA = `{% comentario %}
  Layout «pagina»: marco de ejemplo para las páginas propias (pages/). Una página lo usa así:

    {% extender "pagina" %}
    {% bloque titulo %}Normas del foro{% finbloque %}
    {% bloque contenido %}
      <p>Sé amable…</p>
    {% finbloque %}

  Cada {% bloque … %} de aquí es un hueco: la página lo rellena o se queda el texto por defecto.
  Lo que la página escriba fuera de los bloques no se pinta.
{% fincomentario %}
<p class="crumbs"><a href="/">Inicio</a></p>
<h2 class="page-title">{% bloque titulo %}{{ comunidad.nombre }}{% finbloque %}</h2>
<div class="card">
  {% bloque contenido %}<p class="muted">Esta página aún no tiene contenido.</p>{% finbloque %}
</div>
`;

/** Todos los archivos con versión original: ruta → contenido. */
export const ORIGINAL_FILES: Record<string, string> = {
  ...Object.fromEntries(PAGE_TEMPLATES.map((name) => [pageTemplatePath(name), PAGE_TEMPLATE_DEFAULTS[name]])),
  'templates/componentes/migas.html': MIGAS,
  'templates/layouts/pagina.html': LAYOUT_PAGINA,
};
export const ORIGINAL_PATHS = Object.keys(ORIGINAL_FILES);

/** Contenido original de un archivo (plantilla de página, componente o layout original), o null. */
export function originalContent(path: string): string | null {
  return Object.hasOwn(ORIGINAL_FILES, path) ? ORIGINAL_FILES[path]! : null;
}
