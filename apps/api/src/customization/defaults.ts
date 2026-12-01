/**
 * Estructura inicial del espacio de personalización de una comunidad. Se crea la primera vez
 * que un administrador abre «Personalización». Son ejemplos comentados: no cambian nada hasta que
 * se editan (y, desde la tanda 2, hasta que se publican).
 */
export const DEFAULT_FILES: { path: string; content: string }[] = [
  {
    path: 'styles/main.scss',
    content: `// Hoja principal de la comunidad (SCSS). Al publicar se compila a CSS y se aplica a las
// páginas del foro (nunca a Administración). Puedes traer otros archivos con @use.
@use 'variables' as *;

// Ejemplo: descomenta para cambiar el color de los títulos.
// .page-title { color: $color-principal; }
`,
  },
  {
    path: 'styles/variables.scss',
    content: `// Variables para usar en main.scss con @use 'variables' as *;
$color-principal: #4f7f63;
$color-acento: #b07cc6;
$radio: 12px;
`,
  },
  {
    path: 'styles/custom.css',
    content: `/* CSS normal. Se aplica después de main.scss, así que aquí puedes sobrescribir lo que quieras. */
`,
  },
  {
    path: 'scripts/custom.js',
    content: `// JavaScript de la comunidad, AISLADO: no ve la página ni los datos de nadie. Habla con el foro
// con «goblins». Ejemplo: un dado en tus plantillas con
//   <div data-goblins-zona="dado"></div> <button data-goblins-accion="tirar" data-goblins-valor="20">d20</button>
//
// goblins.on('accion', ({ nombre, valor }) => {
//   if (nombre !== 'tirar') return;
//   const tirada = 1 + Math.floor(Math.random() * Number(valor));
//   goblins.zona('dado', '<strong>' + tirada + '</strong>');
// });
//
// También: goblins.css('…'), goblins.clase('selector', 'clase', true), goblins.on('navegacion', ({ ruta }) => …),
// goblins.pagina.ruta y goblins.usuario (id, nombre, es_admin).
// Lo que necesite tocar la página entera va en scripts/confianza/ (no se ejecuta en privados, avisos,
// perfiles, cuenta ni personajes).
`,
  },
  {
    path: 'config/theme.json',
    content: `{
  "library": "ninguna",
  "cssBase": true
}
`,
  },
  {
    path: 'templates/header.html',
    content: `<!-- Cabecera: HTML encima del contenido de todas las páginas del foro (no en Administración).
     Los comentarios como este no se publican. Ejemplo:
<div class="mi-cabecera">¡Bienvenidos a la comunidad!</div> -->
`,
  },
  {
    path: 'templates/footer.html',
    content: `<!-- Pie: HTML debajo del contenido de todas las páginas del foro. -->
`,
  },
  {
    path: 'templates/home.html',
    content: `<!-- Portada: HTML encima de la lista de foros, solo en la página de inicio. -->
`,
  },
  {
    path: 'templates/sidebar.html',
    content: `<!-- Barra lateral: HTML bajo el menú. Ejemplo:
<p><a href="/p/normas">Normas de la comunidad</a></p> -->
`,
  },
  {
    path: 'pages/normas.html',
    content: `<h2>Normas de la comunidad</h2>
<p>Escribe aquí las normas. Cada archivo de pages/ (HTML o Markdown) se abre en /p/&lt;nombre&gt;
cuando publicas: esta, en /p/normas.</p>
`,
  },
];
