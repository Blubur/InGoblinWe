# Guía del administrador de un foro en Goblins

Dec 3, 2026

Cuando el propietario de la plataforma crea tu comunidad y te nombra administrador, puedes hacerlo todo en ella. Tu foro vive en su propia dirección (`<slug>.<dominio>`), con sus miembros, permisos y diseño, aunque cada persona usa una sola cuenta para toda la plataforma.

## 1. Primeros pasos

1. **Entra** en la dirección de tu comunidad con tu email y contraseña de Goblins. La sesión es por foro: hay que iniciarla en cada uno.
2. **Crea la estructura** desde la portada: categorías, y dentro foros y subforos. Puedes renombrarlos y bloquearlos (nadie publica). En Administración › Escritorio › Estructura cambias el orden, arrastrando ⠿ o escribiendo el número, y los borras con **Borrar**, solo si están vacíos.
3. **Invita a la gente** con el enlace `https://<slug>.<dominio>/register`. Quien ya tenga cuenta en Goblins se une con su mismo email y contraseña. No hay invitados: todo lo que hay dentro solo lo ven los miembros.
4. **Abre Administración** (`/admin`). El Escritorio resume la estructura, los reportes abiertos y el registro de acciones del equipo, y la barra lateral lleva a cada sección.

## 2. Acceso, grupos y permisos

- **Visibilidad** de cada categoría, foro o tema: *público* (todos los miembros), *privado visible* (aparece en la lista pero no se puede entrar) o *privado secreto* (ni siquiera aparece). Se fija desde la página de cada elemento.
- **Grupos** (`/admin/groups`): manuales, *temporales* (la pertenencia caduca en una fecha) o *automáticos* (entra quien llega a un mínimo de mensajes o de días en la comunidad).
- **Permisos** (`/admin/permissions`): reglas que conceden o niegan un permiso a un grupo o a una persona, en toda la comunidad, una categoría, un foro o un tema. Gana la regla del nivel más cercano; la de una persona gana a la de su grupo, y entre grupos, negar gana a permitir.
- **Por defecto** un miembro puede leer, crear temas, responder y tirar dados; nada más.
- **Delegar**: dar a un grupo herramientas de Administración (grupos, permisos, moderación, personalización, publicar, prefijos, campos, extensiones, dados, puntos) crea roles a medida, como «Diseño» o «Moderación». Cuidado con *publicar la personalización* y *extensiones*: lo que se activa lo ven todos.
- **Moderador de un foro** es quien tiene permiso para borrar en ese foro: atiende sus reportes y oculta mensajes.

## 3. Contenido y herramientas de rol

- **Temas**: fijar, bloquear, mover a otro foro, dividir, fusionar y borrar (**Borrar tema**, arriba en la página del tema; se lleva todas sus respuestas y no se puede deshacer). Puedes editar y borrar cualquier mensaje; las ediciones guardan historial.
- **Prefijos** (`/admin/prefijos`): etiquetas de color para los temas, como \[Abierta\] o \[Trama\].
- **Perfil** (`/admin/campos`), con dos pestañas:
  - **Secciones**: qué tiene el perfil de tus miembros, en qué orden y quién ve cada sección (todos los miembros, solo la moderación, solo la persona o los grupos que elijas). Además de las de siempre puedes añadir los últimos temas y mensajes, los personajes, bloques de texto libre que cada miembro escribe desde su perfil y varias secciones de campos para agruparlos (p. ej. «Rol» y «Contacto»). La persona y la administración ven siempre todo su perfil, y lo que alguien no puede ver tampoco le sale en el miniperfil ni en Miembros.
  - **Campos**: para la cuenta o para las fichas de personaje. Tipos: texto corto o largo, selección, número, enlace y enlace con icono. Los de la cuenta se colocan en una sección de campos.
- **Dados** (`/admin/dados`): las tiradas se hacen en el servidor al publicar (`1d20`, `2d6+3`, `4d6k3`, `1d%`) y quedan en un registro que no se puede alterar. Puedes crear dados propios con caras de texto y usarlos como `1d[nombre]`.
- **Puntos y tienda** (`/admin/economia`): nombre de la moneda, puntos por mensaje, tope diario, mínimo de caracteres y puntos distintos en algunos foros; rangos; artículos con existencias, límite por persona, a la venta o solo para entregar, y si se pueden usar. También ajustas saldos, entregas o retiras artículos y consultas los movimientos. Viene desactivado: actívalo en Ajustes cuando la tienda esté lista.
  - **Ruleta** (pestaña de Puntos y tienda): cada miembro gira una vez cada 24 horas, contadas desde su último giro, y el artículo que le toca entra en su inventario. Se abre con el botón redondo de la esquina, donde también se ven los últimos giros de todos. Puedes empezar con 24 objetos de ejemplo o poner los tuyos. Para retirar un objeto usado: Saldos y entregas, con una cantidad negativa.

## 4. Moderación (`/moderacion`)

- **Reportes** de mensajes, perfiles y mensajes privados, con motivos que tú defines. Opcional: ocultar un mensaje automáticamente al llegar a cierto número de reportes, y avisar a los moderadores en la campana.
- **Sanciones**: advertir, silenciar (puede leer pero no participar) o expulsar, de forma temporal o permanente. La persona recibe un aviso.
- **Filtro de palabras**: cada palabra se censura o bloquea el mensaje.
- **Historial** de acciones de moderación, que no se borra desde el foro.

## 5. Aspecto del foro

- **Personalización** (`/admin/personalizacion`): estilos (CSS o SCSS), scripts, plantillas de cabecera, pie, portada, barra lateral, foro, tema y mensaje, y páginas propias que se abren en `/p/<nombre>`.
- Las plantillas usan Liquid con etiquetas en español (`{{ comunidad.nombre }}`, `{% si %}…{% finsi %}`), admiten variables propias y una librería CSS a elegir (Bootstrap, Tailwind, Pico…).
- **Flujo seguro**: vista previa, publicar (se guardan las 20 últimas publicaciones y puedes volver a cualquiera), historial de versiones de cada archivo y exportar o importar todo. El diseño nunca afecta a Administración, así que no puedes quedarte sin acceso por un error de CSS o JS.
- **Extensiones** (`/admin/extensiones`): instala un paquete `.json` o escribe una desde el editor. Quedan desactivadas hasta que las activas, corren aisladas y solo pueden hacer lo que piden sus permisos. Si una actualización pide permisos nuevos, se desactiva hasta que la revises.

## 6. Conviene saber

- Hay límites para evitar abusos: por persona, 10 temas cada 10 minutos y 20 respuestas por minuto.
- Si la plataforma tiene correo configurado, las cuentas nuevas deben verificar su email antes de publicar.
- Cada miembro crea sus personajes en tu comunidad; dos personajes no pueden llamarse igual.
- Suspender o reactivar la comunidad solo lo puede hacer el propietario de la plataforma.
