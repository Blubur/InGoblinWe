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
}

export const TEMPLATE_CATALOG: CatalogGroup[] = [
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
        description: 'Lista de foros (nombre, descripcion, url, temas, bloqueado, subforos)',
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
