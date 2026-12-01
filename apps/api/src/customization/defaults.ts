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
    content: `// JavaScript de la comunidad. Se ejecuta en las páginas del foro (no en Administración)
// cuando la página ha cargado. Ejemplo:
// console.log('¡Hola desde la comunidad!');
`,
  },
  {
    path: 'config/theme.json',
    content: `{
  "library": "ninguna"
}
`,
  },
  {
    path: 'templates/header.html',
    content: `<!-- Cabecera de la comunidad: HTML que se mostrará encima del contenido del foro. -->
`,
  },
  {
    path: 'templates/footer.html',
    content: `<!-- Pie de la comunidad: HTML que se mostrará debajo del contenido del foro. -->
`,
  },
  {
    path: 'pages/normas.html',
    content: `<h2>Normas de la comunidad</h2>
<p>Escribe aquí las normas. Las páginas propias se podrán abrir en /p/normas.</p>
`,
  },
];
