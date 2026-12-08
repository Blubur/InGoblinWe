# Correo, verificación y límites de intentos

## Correo saliente (Resend)

La API envía correos con [Resend](https://resend.com), que tiene un plan gratuito, a través de su API HTTP; no hace falta instalar nada. Variables del servicio de la API (Railway):

| Variable | Valor |
| --- | --- |
| `RESEND_API_KEY` | La clave de Resend (re_…). |
| `MAIL_FROM` | Remitente, por ejemplo `Goblins <no-responder@tudominio.com>`. El dominio tiene que estar verificado en Resend. Sin dominio propio, `onboarding@resend.dev` solo entrega a la dirección de tu cuenta de Resend. |
| `EMAIL_VERIFICATION` | `auto` (por defecto): se pide verificar si hay correo configurado. `required`: siempre. `off`: nunca. |

Sin `RESEND_API_KEY`:
- **En desarrollo**, los correos se escriben en el log de la API, con su enlace.
- **En producción**, no se envían y, con `auto`, no se pide verificar.

## Verificación del correo

- Las cuentas que ya existían al aplicar la migración 0031 cuentan como verificadas.
- Las cuentas nuevas reciben un enlace (`/verificar?token=…`), que vale 48 horas y una sola vez. Hasta abrirlo pueden leer, pero no publicar, escribir mensajes privados, comprar, usar o dar artículos, ni guardar datos de extensiones.
- En el foro sale un aviso con «Enviar otro enlace» (como mucho 3 por hora).
- Al cambiar el correo en «Mi cuenta», el nuevo queda sin verificar y se envía otro enlace.
- El propietario de la plataforma nunca lo necesita.

## Límites de intentos

Se cuentan en el servidor (Redis), por persona o por IP. Al pasarse, la API responde 429 diciendo cuánto hay que esperar. Si Redis no responde, no se bloquea a nadie y se avisa en el log.

| Qué | Límite |
| --- | --- |
| Entrar | 30 cada 15 min por IP y 10 cada 15 min por correo |
| Registrarse | 10 por hora por IP |
| Verificar | 30 por hora por IP; reenviar el enlace, 3 por hora |
| Cambiar contraseña o correo | 10 por hora |
| Temas nuevos | 10 cada 10 min |
| Respuestas | 20 por minuto |
| Mensajes privados | 20 por minuto |
| Compras | 30 por minuto; usar o dar artículos, 30 por minuto |
| Datos de extensiones | 120 por minuto y extensión |

La IP llega del proxy de la web (`x-goblins-client-ip`). La API solo la cree si viene con `PROXY_SHARED_SECRET`; si no, usa la de la conexión. Los límites están en `apps/api/src/common/rate-limit.ts` (`LIMITS`).

## Lista negra e inicios de sesión fallidos

En el panel central › **Seguridad** (solo la propietaria):

- **Inicios de sesión fallidos**: los de las últimas 24 horas, 7 días o 30 días, agrupados por IP y por correo, y los últimos intentos con su motivo (contraseña incorrecta, correo sin cuenta, código de verificación incorrecto, cuenta suspendida o lista negra). Desde una IP se puede bloquear con un clic (30 días). Se guardan 30 días (tabla `login_failures`).
- **Aviso a la cuenta**: con 5 intentos fallidos (contraseña o código) en una hora, a la cuenta le llega un correo para que cambie la contraseña si no ha sido ella. Como mucho uno cada 6 horas. Necesita Resend configurado.
- **Lista negra** (tabla `platform_blocklist`): IPs, rangos CIDR (como mucho /8 en IPv4 y /16 en IPv6), correos completos y dominios enteros (`@dominio.com`, incluye sus subdominios). Lo que esté en la lista no puede registrarse ni iniciar sesión en ninguna comunidad ni en el panel central, ni cambiar su correo a uno bloqueado desde Mi cuenta; «He olvidado mi contraseña» responde igual pero no envía nada. Las entradas pueden caducar solas. Las **cuentas propietarias siempre entran**, aunque su IP esté en la lista. Cada servidor de la API guarda la lista 30 segundos en memoria: un cambio llega al instante al servidor que lo hizo y en 30 segundos como mucho a los demás.

La IP es la misma que la de los límites de intentos: sin `PROXY_SHARED_SECRET` bien puesto en la web y la API, todas las peticiones llegan con la IP del proxy, y bloquearla dejaría fuera a todo el mundo (salvo a las cuentas propietarias).
