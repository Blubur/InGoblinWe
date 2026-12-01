import { Logger } from '@nestjs/common';
import type { AppConfig } from '@goblins/core';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** Envío de correos. enabled: si los correos llegan de verdad a alguien (o al log en desarrollo). */
export interface Mailer {
  readonly enabled: boolean;
  /** Envía; devuelve false si no se pudo (nunca lanza: el que llama decide qué hacer). */
  send(message: MailMessage): Promise<boolean>;
}

/** Resend por su API HTTP (sin dependencias). */
export class ResendMailer implements Mailer {
  readonly enabled = true;
  private readonly logger = new Logger('Correo');

  constructor(
    private readonly apiKey: string,
    private readonly from: string,
  ) {}

  async send(message: MailMessage): Promise<boolean> {
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { authorization: `Bearer ${this.apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({ from: this.from, to: [message.to], subject: message.subject, text: message.text, html: message.html }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) {
        // Sin el destinatario ni la clave en el log.
        this.logger.warn(`Resend respondió ${response.status} al enviar «${message.subject}»`);
        return false;
      }
      return true;
    } catch (error) {
      this.logger.warn(`no se pudo contactar con Resend: ${error instanceof Error ? error.name : 'error'}`);
      return false;
    }
  }
}

/** En desarrollo, sin correo configurado: el correo se escribe en el log (con su enlace). */
export class LogMailer implements Mailer {
  readonly enabled = true;
  private readonly logger = new Logger('Correo (log)');

  async send(message: MailMessage): Promise<boolean> {
    this.logger.log(`Para ${message.to} · ${message.subject}\n${message.text}`);
    return true;
  }
}

/** Sin correo: no se envía nada. */
export class NoMailer implements Mailer {
  readonly enabled = false;

  async send(): Promise<boolean> {
    return false;
  }
}

export function createMailer(config: AppConfig): Mailer {
  if (config.RESEND_API_KEY) {
    if (!config.MAIL_FROM) new Logger('Correo').warn('RESEND_API_KEY sin MAIL_FROM: se usa onboarding@resend.dev (solo llega a tu propia dirección)');
    return new ResendMailer(config.RESEND_API_KEY, config.MAIL_FROM ?? 'Goblins <onboarding@resend.dev>');
  }
  if (config.NODE_ENV !== 'production') return new LogMailer();
  return new NoMailer();
}

/** Si hay que verificar el correo de las cuentas nuevas. */
export function emailVerificationRequired(config: AppConfig, mailer: Mailer): boolean {
  if (config.EMAIL_VERIFICATION === 'off') return false;
  if (config.EMAIL_VERIFICATION === 'required') return true;
  return mailer.enabled;
}

/** Escapa texto para meterlo en el HTML de un correo. */
export function escapeMailHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
