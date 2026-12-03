# Guía para crear componentes y JSON en Goblins

Dec 3, 2026

Esta guía explica cómo escribir piezas que la plataforma acepta a la primera: componentes de plantilla, los archivos JSON de la personalización y los paquetes de extensión. Todo se comprueba al **publicar** (personalización) o al **guardar o instalar** (extensiones); si algo falla, el panel dice el archivo, la línea y el motivo, y no se aplica nada.

## 1. Qué herramienta usar

| Quieres… | Usa | Dónde | Permiso |
| --- | --- | --- | --- |
| Cambiar el aspecto, las plantillas o crear páginas | Personalización | `/admin/personalizacion` | `customization.edit` (y `customization.publish` para publicar) |
| Reutilizar un trozo de HTML en varias plantillas | Componente | `templates/componentes/` | igual que arriba |
| Añadir una función que se instala, activa y comparte entre foros | Extensión | `/admin/extensiones` | `extensions.manage` |

Regla rápida: si es **diseño** de tu foro, personalización; si es una **función** que quieres poder llevar a otro foro, extensión.

## 2. Componentes de plantilla

Un componente es un archivo HTML reutilizable en `templates/componentes/<nombre>.html`. Un *layout* es un marco en `templates/layouts/<nombre>.html` que otras plantillas rellenan.

- **Nombres**: minúsculas, números, `-` y `_`, hasta 50 caracteres. Máximo 100 componentes y layouts en total.
- **Usarlo**: `{% incluir "tarjeta" titulo: tema.titulo, destacado: verdadero %}`. El componente ve sus parámetros y también todas las variables de la página.
- **Layout**: en la página, `{% extender "base" %}` y rellena sus huecos con `{% bloque contenido %}…{% finbloque %}`; en el layout, deja el hueco con el mismo `{% bloque contenido %}{% finbloque %}`.
- Al publicar se comprueba que todo componente incluido existe y que no se incluyen en círculo. Escribe siempre el nombre **entre comillas**: un nombre calculado no se puede comprobar.

Ejemplo, `templates/componentes/tarjeta.html`:

```html
<div class="tarjeta{% si destacado %} destacada{% finsi %}">
  <h3>{{ "estrella" | icono: 18 }} {{ titulo | por_defecto: "Sin título" }}</h3>
  {% si texto %}<p>{{ texto | recortar: 120 }}</p>{% finsi %}
</div>
```

Y en `templates/home.html`:

```html
{% para tema en ultimos_temas limite:3 %}
  {% incluir "tarjeta" titulo: tema.titulo, destacado: tema.fijado %}
{% finpara %}
```

## 3. Liquid en español: chuleta

- **Etiquetas**: `si` / `sinosi` / `sino` / `finsi`, `a_menos_que`, `para x en lista limite:5 desde:2 invertido` / `finpara`, `salir`, `continuar`, `asignar`, `capturar` / `fincapturar`, `comentario` / `fincomentario`. Las inglesas (`if`, `for`…) también valen.
- **Palabras**: `y`, `o`, `contiene`, `verdadero`, `falso`, `nulo`, `vacio`.
- **Filtros**: `mayusculas`, `minusculas`, `capitalizar`, `recortar: 50`, `recortar_palabras: 15`, `fecha`, `fecha_corta`, `hace`, `plural: "tema", "temas"`, `por_defecto: "…"`, `unir: ", "`, `primero`, `ultimo`, `tamano`, `invertir`, `ordenar: "campo"`, `escapar`, `sin_html`, `reemplazar: "a", "b"` e `icono: tamaño, grosor`.
- **Iconos**: `{{ "corazon" | icono: 20 }}` usa un icono propio de `icons/<nombre>.svg` (hasta 200, de 20.000 caracteres cada uno) o uno de Lucide por su nombre o alias en español. Al publicar se comprueba que existe.
- **Variables**: el panel «Variables» del editor lista las de cada página (`usuario`, `comunidad`, `categorias`, `ultimos_temas`, `tema`, `mensajes`…). Lo que escriben los miembros se escapa siempre.
- **Componentes interactivos** de Goblins: en las plantillas de página aparecen como `{{ componentes.responder }}`, `{{ componentes.paginacion }}`, `{{ componentes.encuesta }}`… Son formularios y botones que monta la web: puedes moverlos o quitarlos, pero no reescribirlos.
- **Límites**: un bucle o una plantilla demasiado grande se corta para no colgar la página. No hay acceso al servidor desde una plantilla.

## 4. Los JSON de la personalización

### config/theme.json

Elige la librería CSS y ajusta la apariencia sin escribir CSS. **Las claves desconocidas dentro de cada bloque dan error**.

```json
{
  "library": "ninguna",
  "cssBase": true,
  "colores": { "principal": "#4f7f63", "fondo": "#faf7f2", "texto": "#222", "boton": "#4f7f63", "texto_boton": "white" },
  "tipografia": { "texto": "dm-sans", "titulos": "lora", "tamano": 16 },
  "formas": { "radio": 12, "radio_pequeno": 6, "sombras": true },
  "fondo_decorado": false,
  "movil": { "tamano": 15, "radio": 10 }
}
```

- `library`: `ninguna`, `tailwind`, `bootstrap`, `bulma`, `foundation`, `uikit`, `pure`, `milligram`, `skeleton`, `pico` o `spectre`.
- `cssBase: false` quita el CSS de Goblins de las páginas del foro (empiezas desde cero).
- `colores` admite: `principal`, `principal_oscuro`, `fondo`, `texto`, `texto_suave`, `panel`, `borde`, `acento`, `boton`, `texto_boton`, `exito` y `error`. Valores: `#rrggbb`, `rgb(…)`, `hsl(…)` o un nombre de color.
- `tipografia`: `dm-sans`, `lora`, `sistema`, `serif`, `redondeada`, `mono` o el nombre de una familia que cargues tú en tu CSS. Tamaños entre 12 y 24; radios entre 0 y 60 (`radio_pequeno`, hasta 40).

### config/variables.json

Variables propias que luego usas como `{{ nombre }}` en cualquier plantilla.

```json
{
  "lema": "Bienvenidos a la taberna",
  "aforo_maximo": 40,
  "inscripciones_abiertas": true,
  "banner": "<img src=\"https://ejemplo.com/banner.png\" alt=\"\">"
}
```

- Debe ser un objeto plano (sin listas ni objetos dentro). Hasta 100 variables.
- Nombres: minúsculas, números y `_`, sin empezar por número, hasta 50 caracteres. No pueden coincidir con variables de Goblins (`usuario`, `comunidad`, `tema`, `foro`, `componentes`, `y`, `o`…).
- Valores: texto (hasta 20.000 caracteres; el HTML se pinta tal cual), número o `true` / `false`.

### Otros JSON

Cualquier otro `.json` que crees solo tiene que ser JSON válido. **Exportar** descarga toda la personalización en un archivo con `"format": "goblins-customization"`, `"version": 1` y la lista `files` (cada uno con `path` y `content`), que puedes **importar** en otro foro.

## 5. Scripts y zonas interactivas

- `scripts/*.js` corren **aislados**: no ven la página ni la sesión. Hablan con el foro mediante la API `goblins`: `goblins.zona(nombre, html)`, `goblins.css(texto)`, `goblins.clase(selector, clase, true/false)`, `goblins.on('accion', …)`, `goblins.on('navegacion', …)`, `goblins.pagina.ruta` y `goblins.usuario`.
- En la plantilla pones el hueco y el botón: `<div data-goblins-zona="dado"></div>` y `<button data-goblins-accion="tirar" data-goblins-valor="20">d20</button>`.
- El HTML que mandas a una zona se limpia (sin scripts, formularios ni atributos `on…`).
- Solo si de verdad necesitas tocar la página entera, usa `scripts/confianza/`. Nunca se ejecuta en Administración, mensajes privados, avisos, perfiles, cuenta ni personajes.
- Al publicar se comprueba la sintaxis de cada script (sin ejecutarlo). Un error en uno no detiene a los demás.

## 6. Extensiones: el paquete JSON

Lo más cómodo es pulsar **Nueva extensión** en el panel, escribir los archivos en el editor y usar **Exportar** para obtener el paquete. Si lo escribes a mano, recuerda que el contenido de cada archivo va como **texto dentro del JSON** (con las comillas y saltos de línea escapados).

Estructura del paquete:

```json
{
  "format": "goblins-extension",
  "version": 1,
  "files": [
    { "path": "manifest.json", "content": "…" },
    { "path": "scripts/main.js", "content": "…" }
  ]
}
```

Archivos permitidos (nombres en minúsculas, números, `-` y `_`): `manifest.json` (obligatorio), `README.md`, `scripts/<nombre>.js`, `styles/<nombre>.css`, `html/<nombre>.html` y `paginas/<nombre>.html`. Límites: 50 archivos, 200.000 caracteres por archivo, 1.000.000 en total y 30 extensiones por foro.

### manifest.json mínimo que funciona

```json
{
  "id": "saludo",
  "nombre": "Saludo",
  "version": "1.0.0",
  "descripcion": "Una tarjeta con un saludo configurable.",
  "icono": "mensaje",
  "permisos": ["pagina.zonas", "usuario.basico"],
  "ajustes": [
    { "clave": "mensaje", "etiqueta": "Mensaje", "tipo": "texto", "defecto": "¡Hola!" }
  ],
  "zonas": [{ "nombre": "saludo", "descripcion": "La tarjeta" }]
}
```

Y `scripts/main.js`:

```js
function esc(t) {
  return String(t).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
var nombre = goblins.usuario ? goblins.usuario.nombre : 'viajero';
goblins.zona('saludo', '<p>' + esc(goblins.ajustes.mensaje) + ', ' + esc(nombre) + '</p>');
```

Después, pega `<div data-goblins-zona="saludo"></div>` en una plantilla (por ejemplo `templates/sidebar.html`), publica la personalización y **activa** la extensión.

### Reglas del manifiesto

- **Claves exactas**: solo `id`, `nombre`, `version`, `descripcion`, `autor`, `icono`, `permisos`, `ajustes`, `zonas` y `paginas`. Cualquier otra da error.
- `id`: minúsculas, números y `_`, de 2 a 40 caracteres, empezando por letra. Instalar otro paquete con el mismo `id` lo **actualiza**.
- `version` con el formato `1.0.0`. `icono`: un nombre de Lucide o alias en español.
- **Zonas**: cada nombre debe ser el `id` o empezar por `id-` o `id_`, y declarar zonas exige el permiso `pagina.zonas`. Hasta 20.
- **Ajustes** (hasta 30): tipos `texto`, `texto_largo`, `numero` (con `min` y `max`), `si_no`, `opcion` (con `opciones`) y `color` (`#rrggbb`). El script los lee en `goblins.ajustes`.
- **Páginas** (hasta 10): `{ "nombre": "agenda", "titulo": "Agenda", "menu": true }` se abre en `/x/<id>/agenda`. Cada `paginas/<nombre>.html` debe corresponder a una página declarada.
- **Permisos**: `pagina.zonas`, `pagina.estilos`, `pagina.clases`, `pagina.acciones`, `pagina.navegacion`, `usuario.basico`, `datos.comunidad` y `datos.miembros`. Pide solo los que uses: una actualización que pide permisos nuevos se desactiva hasta que alguien la revise.
- **Acciones**: los botones de una extensión llevan su prefijo, `data-goblins-accion="saludo:hola"`.
- **Datos**: con `datos.comunidad` usa `goblins.datos.leer/guardar/lista/borrar`; con `datos.miembros`, `goblins.misDatos.leer/guardar/deTodos`. Valores JSON de hasta 10.000 caracteres; todo devuelve promesas.

## 7. Antes de publicar: lista rápida

1. ¿El JSON es válido? Sin comas finales, con comillas dobles y sin comentarios.
2. ¿Los nombres de archivos, componentes, variables e `id` usan solo minúsculas, números, `-` o `_`?
3. ¿Cada `{% si %}`, `{% para %}` y `{% bloque %}` tiene su cierre?
4. ¿Los componentes y los iconos que usas existen?
5. En extensiones: ¿las zonas empiezan por el `id` y pides `pagina.zonas`? ¿Escapas lo que metes en el HTML (nombres, ajustes)?
6. Usa la **vista previa** antes de publicar. Si algo sale mal, vuelve a una publicación anterior: se guardan las 20 últimas.
