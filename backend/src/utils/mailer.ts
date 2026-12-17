import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import { env } from '../config/env.js';
import { logger } from './logger.js';

let cachedTransporter: Transporter | null = null;
let cachedCredentialsKey = '';

function getGmailCredentials(): { user: string; pass: string } | null {
  const user = (process.env.PLATFORM_EMAIL ?? env.PLATFORM_EMAIL ?? '').trim();
  const pass = (process.env.PLATFORM_APP_PASS ?? env.PLATFORM_APP_PASS ?? '').trim();
  if (!user || !pass) return null;
  return { user, pass };
}

export function isMailerConfigured(): boolean {
  if (process.env.NODE_ENV === 'test' && process.env.ALLOW_TEST_EMAIL_SMTP !== 'true') {
    return false;
  }
  return getGmailCredentials() !== null;
}

function getTransporter(): { transporter: Transporter; from: string } | null {
  if (!isMailerConfigured()) return null;
  const creds = getGmailCredentials();
  if (!creds) return null;

  const key = `${creds.user}:${creds.pass}`;
  if (!cachedTransporter || cachedCredentialsKey !== key) {
    cachedTransporter = nodemailer.createTransport({
      service: 'gmail',
      auth: {
        user: creds.user,
        pass: creds.pass,
      },
    });
    cachedCredentialsKey = key;
  }

  return {
    transporter: cachedTransporter,
    from: `Quicky <${creds.user}>`,
  };
}

export interface SendMailOptions {
  to: string | string[];
  subject: string;
  text: string;
  html?: string;
}

/**
 * Sends an email via Gmail SMTP and throws if delivery fails.
 * Intended for interactive flows like OTP verification.
 */
export async function sendMailStrict(options: SendMailOptions): Promise<void> {
  const client = getTransporter();
  if (!client) {
    throw new Error('Gmail SMTP is not configured. Set PLATFORM_EMAIL and PLATFORM_APP_PASS in .env.');
  }

  await client.transporter.sendMail({
    from: client.from,
    to: options.to,
    subject: options.subject,
    text: options.text,
    ...(options.html ? { html: options.html } : {}),
  });
}

/**
 * Best-effort email sender for asynchronous order/status notifications.
 * Never throws so database writes and API responses stay resilient.
 */
export async function sendMail(options: SendMailOptions): Promise<boolean> {
  const recipients = Array.isArray(options.to)
    ? options.to.map((e) => e.trim().toLowerCase()).filter(Boolean)
    : [options.to.trim().toLowerCase()].filter(Boolean);
  if (recipients.length === 0) return false;

  const client = getTransporter();
  if (!client) {
    if (env.NODE_ENV !== 'test') {
      logger.debug('Skipping email alert: PLATFORM_EMAIL / PLATFORM_APP_PASS not configured', {
        subject: options.subject,
        recipientCount: recipients.length,
      });
    }
    return false;
  }

  try {
    await client.transporter.sendMail({
      from: client.from,
      to: recipients.join(', '),
      subject: options.subject,
      text: options.text,
      ...(options.html ? { html: options.html } : {}),
    });
    return true;
  } catch (error) {
    logger.warn('Failed to send email via Gmail SMTP', {
      subject: options.subject,
      recipientCount: recipients.length,
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

export function resetMailerForTests(): void {
  cachedTransporter = null;
  cachedCredentialsKey = '';
}
