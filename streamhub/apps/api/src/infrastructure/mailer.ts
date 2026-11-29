import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import nodemailer from 'nodemailer';
import type { Logger } from 'pino';
import type { AppConfig } from '../config/env.ts';

export type MailMessage = { to: string; subject: string; text: string; html: string };

export type Mailer = { send: (message: MailMessage) => Promise<void> };

/** The mailer chosen by MAIL_TRANSPORT. */
export function createMailer(
  config: Pick<
    AppConfig,
    | 'MAIL_TRANSPORT'
    | 'SES_REGION'
    | 'S3_REGION'
    | 'SMTP_HOST'
    | 'SMTP_PORT'
    | 'SMTP_SECURE'
    | 'SMTP_USER'
    | 'SMTP_PASSWORD'
    | 'MAIL_FROM'
  >,
): Mailer {
  if (config.MAIL_TRANSPORT === 'ses') {
    return createSesMailer(new SESv2Client({ region: config.SES_REGION ?? config.S3_REGION }), {
      from: config.MAIL_FROM,
    });
  }
  return createSmtpMailer(config);
}

type SesSender = Pick<SESv2Client, 'send'>;

/**
 * Amazon SES through its API. Credentials come from the default chain (the
 * instance or task role), never from configuration. The client is injected so
 * tests can check the request without AWS.
 */
export function createSesMailer(client: SesSender, options: { from: string }): Mailer {
  return {
    async send(message) {
      await client.send(
        new SendEmailCommand({
          FromEmailAddress: options.from,
          Destination: { ToAddresses: [message.to] },
          Content: {
            Simple: {
              Subject: { Data: message.subject, Charset: 'UTF-8' },
              Body: {
                Text: { Data: message.text, Charset: 'UTF-8' },
                Html: { Data: message.html, Charset: 'UTF-8' },
              },
            },
          },
        }),
      );
    },
  };
}

/** SMTP mailer: Mailpit locally, or another SMTP relay. */
export function createSmtpMailer(
  config: Pick<
    AppConfig,
    'SMTP_HOST' | 'SMTP_PORT' | 'SMTP_SECURE' | 'SMTP_USER' | 'SMTP_PASSWORD' | 'MAIL_FROM'
  >,
): Mailer {
  const transport = nodemailer.createTransport({
    host: config.SMTP_HOST,
    port: config.SMTP_PORT,
    secure: config.SMTP_SECURE,
    ...(config.SMTP_USER
      ? { auth: { user: config.SMTP_USER, pass: config.SMTP_PASSWORD ?? '' } }
      : {}),
  });
  return {
    async send(message) {
      await transport.sendMail({ from: config.MAIL_FROM, ...message });
    },
  };
}

/** In-memory mailer for tests. */
export function createMemoryMailer() {
  const sent: MailMessage[] = [];
  const mailer: Mailer = {
    send(message) {
      sent.push(message);
      return Promise.resolve();
    },
  };
  return { mailer, sent };
}

/**
 * Sends an email without making the HTTP response wait for SMTP.
 *
 * This is a security property as much as a speed one: "forgot password" must
 * answer equally fast whether or not the account exists. If the response
 * waited for an email that is only sent for real accounts, timing would
 * reveal which emails are registered.
 *
 * Failures are logged, not retried. Phase 6 moves email onto the BullMQ queue
 * for retries and durability.
 */
export function sendInBackground(
  mailer: Mailer,
  message: MailMessage,
  logger: Logger,
  event: string,
): void {
  void mailer.send(message).then(
    () => logger.info({ event: `${event}.sent` }, 'email sent'),
    (err: unknown) => logger.error({ event: `${event}.failed`, err }, 'email delivery failed'),
  );
}
