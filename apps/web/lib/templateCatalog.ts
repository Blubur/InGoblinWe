/**
 * Catálogo de variables y fragmentos de las plantillas, el mismo en todas las comunidades. Lo usa
 * el panel «Variables» del editor para explicarlas e insertarlas con un clic. Los datos los da la
 * API (GET /customization/context) según lo que puede ver quien mira la página.
 */

export interface CatalogItem {
  /** Lo que se inserta en la plantilla. */
  code: string;
  /** Qué es o qué hace. */
  description: string;
}

export interface CatalogGroup {
  title: string;
  items: CatalogItem[];
  /** Solo para esta plantilla de página (sus variables propias). */
  onlyFor?: string;
}

export const TEMPLATE_CATALOG: CatalogGroup[] = [
  {
    title: 'Esta página: portada',
    onlyFor: 'templates/portada.html',
    items: [
      {
        code: '{% para categoria en categorias %}\n  <h2>{{ categoria.nombre }}</h2>\n  {% para foro en categoria.foros %}\n    <a href="{{ foro.url }}">{{ foro.nombre }}</a> {{ foro.temas | plural: "tema", "temas" }}\n  {% finpara %}\n{% finpara %}',
        description: 'Categorías con sus foros (aquí también los privados: foro.accesible es falso y no tienen url)',
      },
      { code: '{{ foro.descripcion }}', description: 'Dentro del bucle: descripción (también bloqueado, accesible, subforos)' },
      { code: '{{ categoria.icono | icono }}', description: 'El icono de la categoría o del foro (foro.icono); nada si no tiene. categoria.icono es su nombre' },
      { code: '{{ categoria.acceso }}', description: 'Selector de acceso de la categoría (solo para administradores; también foro.acceso)' },
      { code: '{{ componentes.administracion }}', description: 'Formularios para crear categorías y foros (solo administradores)' },
    ],
  },
  {
    title: 'Esta página: foro',
    onlyFor: 'templates/foro.html',
    items: [
      { code: '{{ foro.nombre }}', description: 'Nombre del foro (también descripcion, icono, bloqueado, temas, puede_crear_tema, acceso)' },
      { code: '{{ foro.icono | icono }}', description: 'El icono del foro (nada si no tiene)' },
      { code: '{% para paso en migas %} › <a href="{{ paso.url }}">{{ paso.nombre }}</a>{% finpara %}', description: 'Foros padre (migas de pan)' },
      {
        code: '{% para tema en temas %}\n  {{ tema.prefijo_html }} <a href="{{ tema.url }}">{{ tema.titulo }}</a> por {{ tema.autor_enlace }}\n{% finpara %}',
        description: 'Temas del foro (fijados primero)',
      },
      { code: '{{ tema.autor_enlace }}', description: 'Dentro del bucle: «Personaje (cuenta)» con enlaces (también autor, personaje, cuenta)' },
      { code: '{{ tema.creado | fecha }}', description: 'Dentro del bucle: apertura (ultimo_mensaje: último mensaje; ultimo_enlace: quién)' },
      { code: '{% si tema.sin_leer %}nuevo{% finsi %}', description: 'Dentro del bucle: sin leer (url_primer_sin_leer, fijado, cerrado, ultima_pagina_url)' },
      { code: '{{ componentes.nuevo_tema }}', description: 'Formulario para crear un tema (o el aviso si no se puede)' },
      { code: '{{ componentes.filtro_prefijos }}', description: 'Botones para filtrar por prefijo' },
      { code: '{{ componentes.marcar_leido }}', description: 'Botón «Marcar todo como leído» (solo si hay algo sin leer)' },
      { code: '{{ componentes.cargar_mas }}', description: 'Botón «Cargar más temas»' },
    ],
  },
  {
    title: 'Esta página: tema',
    onlyFor: 'templates/tema.html',
    items: [
      { code: '{{ tema.titulo }}', description: 'Título (también prefijo, prefijo_html, fijado, cerrado, seguido, mensajes, respuestas)' },
      { code: '{% para mensaje en mensajes %}\n  {{ mensaje.tarjeta }}\n{% finpara %}', description: 'Los mensajes de esta página, cada uno pintado con mensaje.html' },
      { code: '{% para paso en migas %} › <a href="{{ paso.url }}">{{ paso.nombre }}</a>{% finpara %}', description: 'Foros hasta el tema (foro: el suyo)' },
      { code: 'Página {{ pagina_actual }} de {{ total_paginas }}', description: 'Página de mensajes que se está viendo' },
      { code: '{{ componentes.titulo }}', description: 'Título con prefijo y enlace, o el formulario al editarlo' },
      { code: '{{ componentes.moderacion }}', description: 'Editar título, fijar, cerrar y borrar el tema (solo quien puede)' },
      { code: '{{ componentes.seguir }}', description: 'Seguir el tema; mover, dividir y unir (moderadores)' },
      { code: '{{ componentes.encuesta }}', description: 'La encuesta del tema, si tiene' },
      { code: '{{ componentes.paginacion }}', description: 'Números de página' },
      { code: '{{ componentes.responder }}', description: 'Formulario de respuesta (o el aviso si no se puede)' },
      { code: '{{ componentes.acceso }}', description: 'Selector de acceso del tema (administradores)' },
    ],
  },
  {
    title: 'Esta página: cada mensaje',
    onlyFor: 'templates/mensaje.html',
    items: [
      { code: '{{ mensaje.fecha | fecha }}', description: 'Fecha (fecha_edicion: la de la última edición, vacía si no se editó)' },
      { code: '{{ mensaje.autor }}', description: 'Quién lo escribió: el personaje o la cuenta (autor_url; cuenta, cuenta_url; personaje)' },
      { code: '<img src="{{ mensaje.avatar_url }}" alt="">', description: 'Avatar del personaje o de la cuenta (puede estar vacío)' },
      { code: '{{ mensaje.mensajes_autor | plural: "mensaje", "mensajes" }}', description: 'Mensajes de la cuenta (temas_autor: sus temas)' },
      { code: '{% si mensaje.rango_autor != "" %}{{ mensaje.rango_autor }}{% finsi %}', description: 'Rango de la cuenta (con los puntos activos; el miniperfil ya lo muestra)' },
      { code: '{% si mensaje.firma != "" %}{{ mensaje.firma }}{% finsi %}', description: 'Firma (del personaje o de la cuenta)' },
      { code: '{% si mensaje.borrado %}…{% finsi %}', description: 'Mensaje borrado (es_primero: el que abre el tema)' },
      { code: '{% si mensaje.oculto %}…{% finsi %}', description: 'Oculto por moderación (a quien no es su autor ni lo modera le llega vacío)' },
      { code: '{{ mensaje.cuerpo }}', description: 'El texto del mensaje (o el editor al editarlo), con sus tiradas de dados debajo' },
      {
        code: '{% para tirada en mensaje.tiradas %}\n  <p>{{ tirada.motivo }} {{ tirada.notacion }}: {{ tirada.detalle }}</p>\n{% finpara %}',
        description:
          'Tiradas de dados del mensaje (notacion, motivo, total, detalle, terminos, fecha). Ya salen dentro de cuerpo; para pintarlas a tu manera, esconde .dice-rolls con CSS',
      },
      { code: '{{ mensaje.acciones }}', description: 'Botones Citar, Editar, Borrar, Ocultar (moderadores) y Reportar' },
      { code: '{{ mensaje.miniperfil }}', description: 'Miniperfil completo (avatar, nombre, cifras, campos, mensaje privado)' },
      { code: '{{ mensaje.editado }}', description: '«editado» con el enlace al historial (dentro de un párrafo)' },
      { code: '{{ mensaje.historial }}', description: 'Versiones anteriores, al pulsar «editado»' },
      { code: '{{ mensaje.enlace }}', description: 'Botón para copiar el enlace del mensaje' },
      { code: '{{ mensaje.seleccionar }}', description: 'Casilla para llevarlo a otro tema al dividir' },
      { code: '{{ mensaje.avatar }}', description: 'Avatar pequeño de la cuenta' },
    ],
  },
  {
    title: 'Esta página: perfil',
    onlyFor: 'templates/perfil.html',
    items: [
      { code: '{{ perfil.nombre }}', description: 'Nombre público (rol: administrador o miembro; es_admin)' },
      { code: '<a href="{{ perfil.url }}">u{{ perfil.numero }}</a>', description: 'Número de miembro en esta comunidad y la dirección corta del perfil (/u23)' },
      { code: '{% si perfil.rango != "" %}{{ perfil.rango }}{% finsi %}', description: 'Su rango (vacío si no tiene o los puntos no están activos)' },
      { code: '<img src="{{ perfil.avatar_url }}" alt="">', description: 'Enlace del avatar (puede estar vacío; o usa {{ componentes.avatar }})' },
      { code: '{% si perfil.biografia != "" %}{{ perfil.biografia }}{% finsi %}', description: 'Biografía (firma: la firma)' },
      { code: '{{ perfil.miembro_desde | fecha }}', description: 'Desde cuándo es miembro de esta comunidad' },
      { code: '<a href="{{ perfil.temas_url }}">{{ perfil.temas | plural: "tema", "temas" }}</a>', description: 'Sus temas (mensajes, mensajes_url: sus mensajes)' },
      {
        code: '{% si perfil.mensaje_privado_url != "" %}\n  <a href="{{ perfil.mensaje_privado_url }}">Mensaje privado</a>\n{% finsi %}',
        description: 'Enviarle un mensaje privado (vacío en tu propio perfil)',
      },
      { code: '{% si perfil.es_yo %}<a href="{{ perfil.editar_url }}">Editar</a>{% finsi %}', description: 'Solo en tu propio perfil' },
      {
        code: '{% si perfil.saldo != "" %}{{ perfil.saldo }} {{ perfil.moneda }}{% finsi %}',
        description: 'Sus puntos y cómo se llaman (saldo vacío si no se puede ver su inventario)',
      },
      {
        code: '{% para articulo en perfil.inventario %}{{ articulo.nombre }} × {{ articulo.cantidad }}{% finpara %}',
        description: 'Sus artículos (cada uno: id, nombre, descripcion, imagen, cantidad; inventario_url: la página de su inventario)',
      },
      { code: '{% para c en perfil.comunidades_miembro %}{{ c.nombre }}{% finpara %}', description: 'Comunidades a las que pertenece (comunidades_creadas: las que ha creado; cada una: nombre, host)' },
      { code: '{{ componentes.avatar }}', description: 'Avatar grande (con la inicial si no tiene)' },
      {
        code: '{% para seccion en perfil.secciones %}\n<section class="card">\n  <h2>{{ seccion.titulo }}</h2>\n  {{ seccion.contenido }}\n</section>\n{% finpara %}',
        description: 'Las secciones que decide la administración (Administración › Perfil), en su orden y solo las que quien mira puede ver',
      },
      {
        code: '{% si seccion.tipo == "campos" %}{% para campo en seccion.campos %}{{ campo.nombre }}: {{ campo.valor }}{% finpara %}{% finsi %}',
        description: 'Tipos: biografia, firma, campos, actividad, puntos, comunidades, recientes, personajes y texto. Datos: texto, campos, temas, mensajes y personajes',
      },
      { code: '{% si seccion.restringida %}{{ seccion.visible_para }}{% finsi %}', description: 'Si la sección no la ve cualquier miembro, y para quién es' },
      { code: '{{ componentes.campos }}', description: 'Todos los campos de la cuenta juntos (para plantillas sin secciones; mejor seccion.contenido)' },
      { code: '{{ componentes.reportar }}', description: 'Botón para reportar el perfil a los moderadores (vacío en el tuyo)' },
    ],
  },
  {
    title: 'Esta página: avisos',
    onlyFor: 'templates/avisos.html',
    items: [
      {
        code: '{% para aviso en avisos %}\n  <strong>{{ aviso.autor }}</strong> {{ aviso.texto }} {{ aviso.enlace }}\n{% finpara %}',
        description:
          'Cada aviso: autor, autor_url, texto («respondió en»…), titulo, url, fecha, sin_leer, tipo (respuesta, mencion, cita, privado, reporte, moderacion o inventario)',
      },
      {
        code: '{% si aviso.detalle != "" %}{{ aviso.detalle }} · {{ aviso.enlace }}{% finsi %}',
        description: 'Texto de los avisos de moderación e inventario: reporte nuevo (si moderas), sanción o advertencia, o artículo recibido (autor: quién lo dio)',
      },
      { code: '{{ aviso.enlace }}', description: 'Enlace al tema, conversación o reportes que además marca el aviso como leído' },
      { code: '{% si hay_sin_leer %}…{% finsi %}', description: 'Si hay alguno sin leer' },
      { code: '{{ componentes.marcar_leidos }}', description: 'Botón «Marcar todos como leídos» (solo si hay alguno sin leer)' },
      { code: '{{ componentes.cargar_mas }}', description: 'Botón para cargar más avisos' },
    ],
  },
  {
    title: 'Esta página: mensajes privados',
    onlyFor: 'templates/privados.html',
    items: [
      {
        code: '{% para conversacion en conversaciones %}\n  <a href="{{ conversacion.url }}">{{ conversacion.asunto }}</a> con {{ conversacion.con }}\n{% finpara %}',
        description: 'Cada conversación: asunto, url, con («Ana, Bea y 3 más»), participantes (nombre, url), sin_leer, ultimo_mensaje',
      },
      { code: '<a href="{{ nueva_url }}">Nueva conversación</a>', description: 'Empezar una conversación' },
      { code: '{{ componentes.cargar_mas }}', description: 'Botón para cargar más conversaciones' },
    ],
  },
  {
    title: 'Esta página: una conversación privada',
    onlyFor: 'templates/conversacion.html',
    items: [
      { code: '{{ conversacion.asunto }}', description: 'Asunto (url, mensajes_total, puede_anadir)' },
      { code: '{% para p en conversacion.participantes %}{{ p.nombre }}{% finpara %}', description: 'Quién participa (nombre, url, avatar_url)' },
      {
        code: '{% para mensaje en mensajes %}\n  <article id="mensaje-{{ mensaje.id }}">\n    {{ mensaje.avatar }} {{ mensaje.autor }} · {{ mensaje.fecha | fecha }}\n    {{ mensaje.cuerpo }}\n  </article>\n{% finpara %}',
        description: 'Mensajes de esta página (autor, autor_url, avatar_url, fecha, firma). Deja el id para que los avisos lleven a cada uno',
      },
      { code: '{{ mensaje.cuerpo }}', description: 'El texto del mensaje (con su HTML aislado)' },
      { code: '{{ mensaje.reportar }}', description: 'Botón para reportar el mensaje (vacío en los tuyos; los moderadores solo ven un fragmento)' },
      { code: 'Página {{ pagina_actual }} de {{ total_paginas }}', description: 'En qué página estás' },
      { code: '{{ componentes.participantes }}', description: 'Lista de participantes con «Añadir personas»' },
      { code: '{{ componentes.paginacion }}', description: 'Números de página' },
      { code: '{{ componentes.responder }}', description: 'Formulario para responder' },
    ],
  },
  {
    title: 'Esta página: entrar',
    onlyFor: 'templates/login.html',
    items: [
      { code: '{{ comunidad.nombre }}', description: 'Nombre del foro. Aquí no hay datos de nadie: quien mira aún no ha entrado' },
      { code: '<a href="{{ registro_url }}">Crea una cuenta</a>', description: 'Enlace a la página de registro' },
      { code: '{{ componentes.formulario }}', description: 'Formulario para entrar (email, contraseña y botón)' },
    ],
  },
  {
    title: 'Esta página: crear cuenta',
    onlyFor: 'templates/registro.html',
    items: [
      { code: '{{ comunidad.nombre }}', description: 'Nombre del foro. Aquí no hay datos de nadie: quien mira aún no ha entrado' },
      { code: '<a href="{{ login_url }}">Entrar</a>', description: 'Enlace a la página para entrar' },
      { code: '{{ componentes.formulario }}', description: 'Formulario de registro (nombre, email, contraseña y botón)' },
    ],
  },
  {
    title: 'Esta página: nueva conversación',
    onlyFor: 'templates/nueva_conversacion.html',
    items: [{ code: '{{ componentes.formulario }}', description: 'Formulario: para quién, asunto, mensaje y botón Enviar' }],
  },
  {
    title: 'Esta página: temas de una persona',
    onlyFor: 'templates/temas_usuario.html',
    items: [
      {
        code: '{% para tema en temas %}\n  <a href="{{ tema.url }}">{{ tema.titulo }}</a> en <a href="{{ tema.foro_url }}">{{ tema.foro }}</a>\n{% finpara %}',
        description: 'Sus temas que puedes ver (titulo, url, foro, foro_url, creado, respuestas)',
      },
      { code: '<a href="{{ perfil_url }}">Perfil</a>', description: 'Enlace a su perfil' },
      { code: '{{ componentes.cargar_mas }}', description: 'Botón para cargar más' },
    ],
  },
  {
    title: 'Esta página: mensajes de una persona',
    onlyFor: 'templates/mensajes_usuario.html',
    items: [
      {
        code: '{% para mensaje en mensajes %}\n  <a href="{{ mensaje.url }}">{{ mensaje.tema }}</a>: {{ mensaje.extracto }}\n{% finpara %}',
        description: 'Sus mensajes que puedes ver (tema, tema_url, url —al mensaje—, fecha, extracto sin formato)',
      },
      { code: '<a href="{{ perfil_url }}">Perfil</a>', description: 'Enlace a su perfil' },
      { code: '{{ componentes.cargar_mas }}', description: 'Botón para cargar más' },
    ],
  },
  {
    title: 'Esta página: páginas de extensiones',
    onlyFor: 'templates/pagina_extension.html',
    items: [
      { code: '{{ extension.pagina.titulo }}', description: 'Título de la página (también extension.pagina.nombre y extension.pagina.url)' },
      { code: '{{ extension.nombre }}', description: 'Nombre de la extensión (también extension.id y extension.version)' },
      { code: '{% si extension.id == "calendario" %}\n  …\n{% finsi %}', description: 'Algo solo en las páginas de una extensión' },
      { code: '{{ componentes.contenido }}', description: 'Lo que pinta la extensión (su zona)' },
    ],
  },
  {
    title: 'Esta página: tienda',
    onlyFor: 'templates/tienda.html',
    items: [
      { code: 'Tienes {{ saldo }} {{ moneda }}', description: 'Saldo de quien mira y cómo se llaman los puntos (inventario_url: su inventario)' },
      {
        code: '{% para articulo en articulos %}\n  <h3>{{ articulo.nombre }}</h3> {{ articulo.precio }} {{ moneda }}\n  {{ articulo.comprar }}\n{% finpara %}',
        description: 'Artículos a la venta (descripcion, imagen, limitado, existencias, tienes, apilable, gastable, transferible)',
      },
      { code: '{{ articulo.comprar }}', description: 'Dentro del bucle: cantidad y botón de comprar (o por qué no se puede)' },
      { code: '{{ componentes.aviso }}', description: 'Lo que pasó al comprar' },
    ],
  },
  {
    title: 'Esta página: clasificación',
    onlyFor: 'templates/clasificacion.html',
    items: [
      {
        code: '{% para fila en clasificacion %}\n  {{ fila.posicion }}. <a href="{{ fila.url }}">{{ fila.nombre }}</a> {{ fila.rango }} {{ fila.valor }}\n{% finpara %}',
        description: 'Cada puesto: posicion, nombre, url, avatar_url, rango, valor (en la medida), saldo, ganados, mensajes, es_yo',
      },
      { code: 'Ordenada por {{ medida_texto }}', description: 'Con qué se ordena (medida: ganados, saldo o mensajes; moneda: cómo se llaman los puntos)' },
      { code: '{{ componentes.cargar_mas }}', description: 'Botón para cargar más puestos' },
    ],
  },
  {
    title: 'Esta página: búsqueda',
    onlyFor: 'templates/busqueda.html',
    items: [
      {
        code: '{% para resultado en resultados %}\n  <a href="{{ resultado.url }}">{{ resultado.titulo_html }}</a>\n  <p>{{ resultado.extracto_html }}</p>\n{% finpara %}',
        description: 'Cada resultado: tipo (mensaje o tema), titulo, titulo_html y extracto_html (coincidencias en <mark>), extracto, url, tema_url, foro, foro_url, autor, autor_url, fecha, respuestas, prefijo_html',
      },
      { code: '{{ total | plural: "resultado", "resultados" }}', description: 'Cuántos hay (también busqueda, busqueda_tipo, orden, busqueda_foro, busqueda_autor, sin_palabras)' },
      { code: '{{ componentes.formulario }}', description: 'Buscador con dónde buscar, foro, autor y orden' },
      { code: '{{ componentes.paginacion }}', description: 'Páginas de resultados (pagina_actual, total_paginas)' },
    ],
  },
  {
    title: 'Esta página: inventario',
    onlyFor: 'templates/inventario.html',
    items: [
      { code: '{{ persona.nombre }}', description: 'De quién es (persona.id, persona.avatar_url, persona.url); es_mio si es el de quien mira' },
      { code: '{{ saldo }} {{ moneda }}', description: 'Su saldo (tienda_url: la tienda)' },
      {
        code: '{% para articulo en articulos %}\n  {{ articulo.nombre }} × {{ articulo.cantidad }}\n  {{ articulo.acciones }}\n{% finpara %}',
        description: 'Lo que tiene (descripcion, imagen, cantidad, gastable, transferible)',
      },
      { code: '{{ articulo.acciones }}', description: 'Dentro del bucle: usar y dar (solo en el inventario propio)' },
      { code: '{{ componentes.aviso }}', description: 'Lo que pasó al usar o dar' },
    ],
  },
  {
    title: 'Esta página: miembros',
    onlyFor: 'templates/miembros.html',
    items: [
      {
        code: '{% para miembro en miembros %}\n  <a href="{{ miembro.url }}">{{ miembro.avatar }} {{ miembro.nombre }}</a> · {{ miembro.mensajes }} mensajes\n{% finpara %}',
        description: 'Miembros de esta página (nombre, url, avatar_url, rol, es_admin, alta, temas, mensajes, ultimo_mensaje, es_yo, mensaje_privado_url)',
      },
      { code: '{{ miembro.campo["Raza"] }}', description: 'Valor de un campo de perfil (los que salen en el miniperfil); miembro.campos: todos (nombre, valor)' },
      { code: '{% para campo en campos_perfil %}<th>{{ campo }}</th>{% finpara %}', description: 'Nombres de esos campos, para hacer columnas' },
      { code: '{{ miembro.grupos | unir: ", " }}', description: 'Sus grupos (solo lo ven los administradores)' },
      { code: '{% si vista == "tarjetas" %}…{% sino %}…{% finsi %}', description: 'La vista elegida (tabla o tarjetas); también orden, dir, busqueda, rol_filtro' },
      { code: '{{ total | plural: "miembro", "miembros" }}', description: 'Cuántos hay con los filtros (pagina_actual, total_paginas)' },
      { code: '<a href="/miembros?orden=mensajes&vista=tarjetas">Más activos</a>', description: 'Enlace con un orden y una vista ya elegidos' },
      { code: '{{ componentes.buscador }}', description: 'Buscador por nombre' },
      { code: '{{ componentes.filtros }}', description: 'Filtro por rol (y por grupo, para administradores)' },
      { code: '{{ componentes.orden }}', description: 'Selector de orden y sentido' },
      { code: '{{ componentes.vista }}', description: 'Botones Tabla / Tarjetas' },
      { code: '{{ componentes.paginacion }}', description: 'Números de página' },
    ],
  },
  {
    title: 'Esta plantilla: barra lateral',
    onlyFor: 'templates/barra_lateral.html',
    items: [
      { code: '{{ marca.nombre }}', description: 'Nombre del foro (inicial: su primera letra; lema; url: la portada)' },
      {
        code: '{% para enlace en navegacion %}\n  <a href="{{ enlace.url }}"{% si enlace.activo %} class="active"{% finsi %}>{{ enlace.nombre }}</a>\n{% finpara %}',
        description: 'Enlaces del menú principal (nombre, url, activo, contador)',
      },
      { code: '{% si usuario.es_admin %}\n  <a href="/p/notas">Notas</a>\n{% finsi %}', description: 'Un enlace propio, solo para algunos' },
      {
        code: '{% para acceso en accesos %}\n  <a href="{{ acceso.url }}">{{ acceso.nombre }} ({{ acceso.contador }})</a>\n{% finpara %}',
        description: 'Avisos y mensajes con cuántos hay sin leer',
      },
      { code: '{% para enlace en menu_cuenta %}…{% finpara %}', description: 'Mi perfil, Mis personajes, Mi cuenta (nombre, url, activo)' },
      { code: '{{ cuenta.nombre }}', description: 'Quién mira (rol, avatar_url, perfil_url)' },
      { code: '{{ componentes.cuenta }}', description: 'Tarjeta de la cuenta con su menú y los iconos de avisos y mensajes' },
      { code: '{{ componentes.boton_menu }}', description: 'Botón que abre la barra en el móvil' },
      { code: '{{ componentes.salir }}', description: 'Botón para cerrar sesión' },
      { code: '{{ componentes.extra }}', description: 'Lo de templates/sidebar.html' },
    ],
  },
  {
    title: 'Comunidad',
    items: [
      { code: '{{ comunidad.nombre }}', description: 'Nombre de la comunidad' },
      { code: '{{ comunidad.url }}', description: 'Dirección de la portada' },
    ],
  },
  {
    title: 'Quien mira la página',
    items: [
      { code: '{{ usuario.nombre }}', description: 'Su nombre público' },
      { code: '{{ usuario.avatar }}', description: 'Enlace de su avatar (vacío si no tiene)' },
      { code: '{{ usuario.perfil_url }}', description: 'Enlace a su perfil' },
      { code: '{% si usuario.es_admin %}\n  Solo lo ven los administradores\n{% finsi %}', description: 'Mostrar algo solo a los administradores' },
    ],
  },
  {
    title: 'Foros y categorías',
    items: [
      {
        code: '{% para foro en foros %}\n  <a href="{{ foro.url }}">{{ foro.nombre }}</a> ({{ foro.temas | plural: "tema", "temas" }})\n{% finpara %}',
        description: 'Lista de foros (nombre, descripcion, icono, url, temas, bloqueado, subforos)',
      },
      {
        code: '{% para categoria en categorias %}\n  <h3>{{ categoria.nombre }}</h3>\n  {% para foro en categoria.foros %}\n    <a href="{{ foro.url }}">{{ foro.nombre }}</a>\n  {% finpara %}\n{% finpara %}',
        description: 'Categorías con sus foros',
      },
    ],
  },
  {
    title: 'Últimos temas',
    items: [
      {
        code: '{% para tema en ultimos_temas limite:5 %}\n  <a href="{{ tema.url }}">{{ tema.titulo }}</a> · {{ tema.autor }} · {{ tema.fecha | hace }}\n{% finpara %}',
        description: 'Los temas con actividad más reciente (hasta 10)',
      },
      { code: '{{ tema.titulo }}', description: 'Dentro del bucle: título (también url, autor, autor_url, cuenta, foro, foro_url, prefijo)' },
      { code: '{{ tema.respuestas | plural: "respuesta", "respuestas" }}', description: 'Dentro del bucle: número de respuestas' },
      { code: '{{ tema.ultimo_autor }}', description: 'Dentro del bucle: quién escribió el último mensaje' },
      { code: '{{ tema.fecha | fecha }}', description: 'Dentro del bucle: fecha del último mensaje (creado: la de apertura)' },
    ],
  },
  {
    title: 'Estadísticas',
    items: [
      { code: '{{ estadisticas.miembros }}', description: 'Número de miembros' },
      { code: '{{ estadisticas.foros }}', description: 'Foros que puede abrir quien mira' },
      { code: '{{ estadisticas.temas }}', description: 'Temas que puede abrir quien mira' },
    ],
  },
  {
    title: 'Páginas propias',
    items: [
      {
        code: '{% para p en paginas %}\n  <a href="{{ p.url }}">{{ p.titulo }}</a>\n{% finpara %}',
        description: 'Enlaces a las páginas de pages/ (nombre, titulo, url)',
      },
    ],
  },
  {
    title: 'Otros',
    items: [
      { code: '{{ pagina.ruta }}', description: 'Ruta de la página que se está viendo (por ejemplo, /forums/…)' },
      { code: '{{ fecha.ahora | fecha }}', description: 'Fecha y hora actuales' },
      { code: '{% si pagina.ruta == "/" %}\n  Solo en la portada\n{% finsi %}', description: 'Mostrar algo solo en una página' },
    ],
  },
  {
    title: 'Condiciones y bucles',
    items: [
      { code: '{% si … %}\n  …\n{% sino %}\n  …\n{% finsi %}', description: 'Condición (también sinosi; y, o, contiene, ==, !=, >, <)' },
      { code: '{% para elemento en lista limite:5 %}\n  …\n{% sino %}\n  (si la lista está vacía)\n{% finpara %}', description: 'Bucle (limite:, desde:, invertido)' },
      { code: '{% asignar nombre = "valor" %}', description: 'Guardar un valor para usarlo después' },
      { code: '{% comentario %}\n  Nota que no se muestra\n{% fincomentario %}', description: 'Comentario' },
    ],
  },
  {
    title: 'Componentes y layouts',
    items: [
      {
        code: '{% incluir "tarjeta" titulo: "Hola", destacado: verdadero %}',
        description:
          'Pinta templates/componentes/tarjeta.html. Dentro se usan {{ titulo }} y {{ destacado }}, y también las variables de la página',
      },
      {
        code: '{% para tema en ultimos_temas %}\n  {% incluir "fila_tema" tema: tema %}\n{% finpara %}',
        description: 'Un componente por cada elemento de una lista',
      },
      {
        code: '{% extender "base" %}\n{% bloque contenido %}\n  …\n{% finbloque %}',
        description: 'Usa templates/layouts/base.html como marco y rellena sus bloques (lo de fuera de los bloques no se pinta)',
      },
      {
        code: '{% bloque contenido %}\n  Texto por defecto\n{% finbloque %}',
        description: 'En un layout: hueco que rellena cada página que lo extiende (si no lo rellena, sale el texto por defecto)',
      },
    ],
  },
  {
    title: 'Iconos',
    items: [
      { code: '{{ "dados" | icono }}', description: 'Un icono de Lucide por su nombre en español o inglés, o uno propio de icons/ (toma el color del texto)' },
      { code: '{{ "corona" | icono: 24 }}', description: 'Con tamaño en píxeles (y un segundo número, el grosor del trazo: icono: 24, 1.5)' },
    ],
  },
  {
    title: 'Filtros (después de |)',
    items: [
      { code: ' | mayusculas', description: 'MAYÚSCULAS (también minusculas, capitalizar)' },
      { code: ' | recortar: 40', description: 'Corta a 40 caracteres con «…» (recortar_palabras: 10)' },
      { code: ' | fecha', description: '1 dic 2026, 10:30 (fecha_corta: 1/12/2026; hace: «hace 2 horas»)' },
      { code: ' | plural: "tema", "temas"', description: '1 tema / 3 temas' },
      { code: ' | por_defecto: "—"', description: 'Valor si está vacío' },
      { code: ' | sin_html', description: 'Quita las etiquetas HTML (también escapar, reemplazar: "a", "b")' },
      { code: ' | tamano', description: 'Cuántos elementos o caracteres (también primero, ultimo, invertir, unir: ", ", ordenar: "nombre")' },
    ],
  },
];
