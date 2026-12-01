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
