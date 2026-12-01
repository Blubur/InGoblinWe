# Extensiones de Goblins

Una extensión añade funciones a un foro sin tocar su personalización: un widget, una cuenta atrás, un
botón que hace algo, estilos para una sección… Se instala desde **Administración › Extensiones**
(permiso `extensions.manage`) y queda **desactivada** hasta que alguien la activa.

Sus scripts corren en un **iframe aislado** (sin acceso a la página, a las cookies ni a la API con tu
sesión) y solo pueden hacer lo que piden sus **permisos**. Nunca hay código de servidor.

## Escribirlas desde el panel

- **Nueva extensión** crea una vacía (con un script que pinta «¡La extensión funciona!» en su zona)
  y la abre en el editor.
- **Editar archivos** en cualquier extensión instalada abre sus archivos con el mismo editor de código
  que la personalización: crear, renombrar y quitar archivos, y **Guardar** (o Ctrl+S).
- Al guardar se comprueba el paquete entero. El `id` no se puede cambiar. Como al actualizar: se
  conservan los ajustes y, si ahora pide permisos nuevos, se desactiva hasta que la vuelvas a activar.
- Si está activa, los cambios se ven al recargar una página del foro.

## El paquete

Un archivo `.json` como este (es lo que descarga «Exportar»):

```json
{
  "format": "goblins-extension",
  "version": 1,
  "files": [
    { "path": "manifest.json", "content": "{ … }" },
    { "path": "scripts/main.js", "content": "…" }
  ]
}
```

Archivos que puede llevar (nombres en minúsculas, números, `-` y `_`):

| Ruta | Para qué |
| --- | --- |
| `manifest.json` | Obligatorio: quién es, qué pide y qué ajustes tiene. |
| `scripts/<nombre>.js` | Código; corre aislado con la API `goblins`. |
| `styles/<nombre>.css` | CSS para las páginas del foro (pide `pagina.estilos`). El CSS propio de la comunidad va después y puede corregirlo. |
| `html/<nombre>.html` | Trozos de HTML que el script recibe en `goblins.html.<nombre>`. |
| `paginas/<nombre>.html` | Lo que se ve en una página propia mientras el script la rellena (se limpia de código). |
| `README.md` | Explicación para quien la instala. |

Límites: 50 archivos, 200.000 caracteres por archivo, 1.000.000 en total y 30 extensiones por comunidad.

## manifest.json

```json
{
  "id": "saludo",
  "nombre": "Saludo",
  "version": "1.0.0",
  "descripcion": "Una tarjeta con un saludo configurable.",
  "autor": "Ana",
  "icono": "mensaje",
  "permisos": ["pagina.zonas", "pagina.acciones", "usuario.basico"],
  "ajustes": [
    { "clave": "mensaje", "etiqueta": "Mensaje", "tipo": "texto", "defecto": "¡Hola!" },
    { "clave": "veces", "etiqueta": "Máximo", "tipo": "numero", "min": 1, "max": 10, "defecto": 3 },
    { "clave": "modo", "etiqueta": "Modo", "tipo": "opcion", "opciones": ["claro", { "valor": "oscuro", "etiqueta": "Oscuro" }] }
  ],
  "zonas": [{ "nombre": "saludo", "descripcion": "La tarjeta" }]
}
```

- `id`: minúsculas, números y `_` (2-40, empieza por letra). Es único en la comunidad: instalar otro
  paquete con el mismo `id` es **actualizar**.
- `version`: `x.y.z`.
- `icono`: un icono de Goblins (nombre de Lucide o alias en español, como en `{{ "x" | icono }}`).
- `ajustes`: tipos `texto`, `texto_largo`, `numero` (con `min` y `max`), `si_no`, `opcion` (con
  `opciones`) y `color` (`#rrggbb`). El panel genera el formulario; el script los lee en `goblins.ajustes`.
- `paginas`: páginas propias, `[{ "nombre": "agenda", "titulo": "Agenda", "menu": true }]` (hasta 10).
  Cada una vive en `/x/<id>/<nombre>`; con `menu`, sale en la navegación del foro. Su contenido es la
  zona `<id>-pagina-<nombre>` (el script la rellena con `goblins.zona`, con `pagina.zonas`) y,
  mientras, `paginas/<nombre>.html`. El marco de todas es la plantilla `templates/pagina_extension.html`
  de la personalización (variables `extension` y `extension.pagina`; componente `contenido`).
- `zonas`: dónde se pinta. Cada nombre debe ser el `id` o empezar por `id-` o `id_`. El panel enseña
  el código para pegarlo en una plantilla: `<div data-goblins-zona="saludo"></div>`.

## Permisos

| Permiso | Permite |
| --- | --- |
| `pagina.zonas` | `goblins.zona(nombre, html)`, solo en sus zonas. El HTML se limpia (sin scripts, formularios ni `on…`). |
| `pagina.estilos` | Sus archivos `styles/` y `goblins.css(texto)`. |
| `pagina.clases` | `goblins.clase(selector, clase, activar)`. |
| `pagina.acciones` | `goblins.on('accion', …)` con los clics en elementos `data-goblins-accion="id:algo"` (solo los suyos). |
| `pagina.navegacion` | `goblins.pagina.ruta` y `goblins.on('navegacion', …)`. |
| `usuario.basico` | `goblins.usuario` (`id`, `nombre`, `es_admin`); sin él, `null`. |
| `datos.comunidad` | `goblins.datos`: datos de la comunidad. Los leen todos los miembros; solo los escribe quien gestiona las extensiones. |
| `datos.miembros` | `goblins.misDatos`: datos de cada miembro. Cada uno escribe los suyos; todos pueden leer los de todos (`deTodos`). |

Al **actualizar**, los ajustes que sigan valiendo se conservan. Si la versión nueva pide permisos que
la anterior no pedía, se desactiva hasta que alguien la revise y la vuelva a activar.

## La API dentro del script

```js
goblins.extension   // { id, nombre, version, permisos }
goblins.ajustes     // valores de los ajustes
goblins.html        // { tarjeta: '<div>…</div>' } (de html/tarjeta.html)
goblins.usuario     // con usuario.basico
goblins.pagina.ruta // con pagina.navegacion

goblins.zona('saludo', '<p>Hola</p>');
goblins.on('accion', function (a) { if (a.nombre === 'saludo:hola') { /* a.valor */ } });
goblins.on('navegacion', function (n) { /* n.ruta */ });
```

## Guardar datos

Con `datos.comunidad` o `datos.miembros`, la extensión guarda valores JSON por clave (letras, números
y `_ . : -`, hasta 100). Todo devuelve promesas: la página hace la petición a la API con la sesión de
quien mira, y la API comprueba los permisos.

```js
// De la comunidad (p. ej. la pregunta de una encuesta, los eventos de un calendario).
goblins.datos.leer('pregunta').then(function (valor) { /* valor o null */ });
goblins.datos.lista('evento:').then(function (lista) { /* [{ clave, valor, actualizado }] */ });
if (goblins.datos.puedeEscribir) goblins.datos.guardar('pregunta', { texto: '¿Pizza?', opciones: ['sí', 'no'] });
goblins.datos.borrar('pregunta');

// De cada miembro (p. ej. su voto); deTodos da esa clave de todos los miembros.
goblins.misDatos.guardar('voto', 'sí');
goblins.misDatos.leer('voto');
goblins.misDatos.deTodos('voto').then(function (votos) { /* [{ usuario: { id, nombre }, valor, actualizado }] */ });
```

Límites: 10.000 caracteres por valor, 2.000 claves de la comunidad y 200 por miembro en cada
extensión, listas de hasta 500 y 60 peticiones por minuto en cada página. Actualizar la extensión
conserva sus datos; desinstalarla los borra (también se pueden borrar desde su tarjeta).

Escapa siempre lo que metas en el HTML (nombres, ajustes): la zona se limpia de código, pero no de
etiquetas. La extensión de ejemplo del panel muestra cómo.
