import { SendEmailCommand } from '@aws-sdk/client-sesv2';
import { describe, expect, it, vi } from 'vitest';
import { createMailer, createSesMailer } from '../../src/infrastructure/mailer.ts';

const message = {
  to: 'student@example.com',
  subject: 'Your invitation',
  text: 'Plain body',
  html: '<p>HTML body</p>',
};

describe('SES mailer', () => {
  it('sends one SendEmail request with both bodies and the configured sender', async () => {
    const send = vi.fn().mockResolvedValue({ MessageId: 'm-1' });
    const mailer = createSesMailer({ send } as never, { from: 'StreamHub <no-reply@example.com>' });

    await mailer.send(message);

    expect(send).toHaveBeenCalledTimes(1);
    const command = send.mock.calls[0]?.[0] as SendEmailCommand;
    expect(command).toBeInstanceOf(SendEmailCommand);
    expect(command.input).toEqual({
      FromEmailAddress: 'StreamHub <no-reply@example.com>',
      Destination: { ToAddresses: ['student@example.com'] },
      Content: {
        Simple: {
          Subject: { Data: 'Your invitation', Charset: 'UTF-8' },
          Body: {
            Text: { Data: 'Plain body', Charset: 'UTF-8' },
            Html: { Data: '<p>HTML body</p>', Charset: 'UTF-8' },
          },
        },
      },
    });
  });

  it('rejects when SES rejects, so the caller logs the failure', async () => {
    const send = vi.fn().mockRejectedValue(new Error('MessageRejected'));
    const mailer = createSesMailer({ send } as never, { from: 'no-reply@example.com' });
    await expect(mailer.send(message)).rejects.toThrow('MessageRejected');
  });
});

describe('createMailer', () => {
  const base = {
    SES_REGION: undefined,
    S3_REGION: 'eu-west-1',
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: 1025,
    SMTP_SECURE: false,
    SMTP_USER: undefined,
    SMTP_PASSWORD: undefined,
    MAIL_FROM: 'StreamHub <no-reply@example.com>',
  };

  it('builds a mailer for both transports without contacting anything', () => {
    expect(typeof createMailer({ ...base, MAIL_TRANSPORT: 'smtp' }).send).toBe('function');
    expect(typeof createMailer({ ...base, MAIL_TRANSPORT: 'ses' }).send).toBe('function');
  });
});
