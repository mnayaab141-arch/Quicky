import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import { env } from '../config/env.js';
import { logger } from './logger.js';

export type MailCategory = 'otp' | 'orders' | 'support' | 'partners' | 'admin';

const transporterCache = new Map<string, Transporter>();

function readEnv(key: string, fallback?: string): string {
  const raw = (process.env[key] ?? fallback ?? '').trim();
  return raw;
}

function cleanPassword(raw: string): string {
  // App Passwords (Google / Zoho) may be pasted with spaces between character groups
  return raw.replace(/\s+/g, '');
}

function resolveSmtpHost(authUser: string): string {
  const explicit = readEnv('SMTP_HOST', env.SMTP_HOST);
  if (explicit) return explicit;
  const lower = authUser.toLowerCase();
  if (lower.endsWith('@gmail.com') || lower.endsWith('@googlemail.com')) {
    return 'smtp.gmail.com';
  }
  return 'smtp.zoho.in';
}

function resolveSmtpPort(): number {
  const raw = process.env.SMTP_PORT;
  if (raw) {
    const parsed = Number.parseInt(raw.trim(), 10);
    if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 65_535) return parsed;
  }
  return env.SMTP_PORT ?? 465;
}

interface CategorySenderConfig {
  displayName: string;
  fromEnvKey: string;
  fromFallback?: string | undefined;
  passEnvKey: string;
  passFallback?: string | undefined;
  defaultReplyTo: string;
}

function getCategoryConfig(category: MailCategory): CategorySenderConfig {
  const supportEmail = readEnv('QUICKY_SUPPORT_EMAIL', env.QUICKY_SUPPORT_EMAIL) || 'support@quickyhub.in';
  switch (category) {
    case 'otp':
      return {
        displayName: 'Quicky',
        fromEnvKey: 'SMTP_FROM_NOREPLY',
        fromFallback: env.SMTP_FROM_NOREPLY,
        passEnvKey: 'SMTP_PASS_NOREPLY',
        passFallback: env.SMTP_PASS_NOREPLY,
        defaultReplyTo: supportEmail,
      };
    case 'orders':
      return {
        displayName: 'Quicky Orders',
        fromEnvKey: 'SMTP_FROM_ORDERS',
        fromFallback: env.SMTP_FROM_ORDERS,
        passEnvKey: 'SMTP_PASS_ORDERS',
        passFallback: env.SMTP_PASS_ORDERS,
        defaultReplyTo: supportEmail,
      };
    case 'support':
      return {
        displayName: 'Quicky Support',
        fromEnvKey: 'SMTP_FROM_SUPPORT',
        fromFallback: env.SMTP_FROM_SUPPORT,
        passEnvKey: 'SMTP_PASS_SUPPORT',
        passFallback: env.SMTP_PASS_SUPPORT,
        defaultReplyTo: supportEmail,
      };
    case 'partners':
      return {
        displayName: 'Quicky Partners',
        fromEnvKey: 'SMTP_FROM_PARTNERS',
        fromFallback: env.SMTP_FROM_PARTNERS,
        passEnvKey: 'SMTP_PASS_PARTNERS',
        passFallback: env.SMTP_PASS_PARTNERS,
        defaultReplyTo: readEnv('SMTP_FROM_PARTNERS', env.SMTP_FROM_PARTNERS) || 'partners@quickyhub.in',
      };
    case 'admin':
      return {
        displayName: 'Quicky Admin',
        fromEnvKey: 'SMTP_FROM_ADMIN',
        fromFallback: env.SMTP_FROM_ADMIN,
        passEnvKey: 'SMTP_PASS_ADMIN',
        passFallback: env.SMTP_PASS_ADMIN,
        defaultReplyTo: readEnv('SMTP_FROM_ADMIN', env.SMTP_FROM_ADMIN) || 'admin@quickyhub.in',
      };
  }
}

interface ResolvedMailClient {
  transporter: Transporter;
  from: string;
  replyTo: string;
  host: string;
}

function resolveMailClient(category: MailCategory = 'support'): ResolvedMailClient | null {
  const baseUser = readEnv('PLATFORM_EMAIL', env.PLATFORM_EMAIL);
  const basePass = cleanPassword(readEnv('PLATFORM_APP_PASS', env.PLATFORM_APP_PASS));

  const cfg = getCategoryConfig(category);
  const categoryFrom = readEnv(cfg.fromEnvKey, cfg.fromFallback);
  const categoryPass = cleanPassword(readEnv(cfg.passEnvKey, cfg.passFallback));

  // If a dedicated mailbox password is provided for this category, authenticate as that mailbox directly.
  // Otherwise authenticate as PLATFORM_EMAIL and send using the category's alias (or PLATFORM_EMAIL fallback).
  const hasDedicatedAuth = Boolean(categoryFrom && categoryPass);
  const authUser = hasDedicatedAuth ? categoryFrom : baseUser;
  const authPass = hasDedicatedAuth ? categoryPass : basePass;

  if (!authUser || !authPass) return null;

  const fromEmail = categoryFrom || authUser;
  const host = resolveSmtpHost(authUser);
  const port = resolveSmtpPort();
  const secure = port === 465;

  const cacheKey = `${host}:${port}:${authUser}:${authPass}`;
  let transporter = transporterCache.get(cacheKey);
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host,
      port,
      secure,
      auth: {
        user: authUser,
        pass: authPass,
      },
    });
    transporterCache.set(cacheKey, transporter);
  }

  return {
    transporter,
    from: `${cfg.displayName} <${fromEmail}>`,
    replyTo: cfg.defaultReplyTo || fromEmail,
    host,
  };
}

export function isMailerConfigured(category: MailCategory = 'otp'): boolean {
  if (process.env.NODE_ENV === 'test' && process.env.ALLOW_TEST_EMAIL_SMTP !== 'true') {
    return false;
  }
  return resolveMailClient(category) !== null;
}

export interface SendMailOptions {
  to: string | string[];
  subject: string;
  text: string;
  html?: string;
  category?: MailCategory;
  replyTo?: string;
}

/**
 * Sends an email via configured SMTP (Zoho Mail / Gmail) and throws if delivery fails.
 * Intended for interactive flows like OTP verification.
 */
export async function sendMailStrict(options: SendMailOptions): Promise<void> {
  const category = options.category ?? 'otp';
  const client = resolveMailClient(category);
  if (!client || !isMailerConfigured(category)) {
    throw new Error('Email SMTP is not configured. Set PLATFORM_EMAIL and PLATFORM_APP_PASS in environment variables.');
  }

  await client.transporter.sendMail({
    from: client.from,
    replyTo: options.replyTo ?? client.replyTo,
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

  const category = options.category ?? 'support';
  const client = isMailerConfigured(category) ? resolveMailClient(category) : null;
  if (!client) {
    if (env.NODE_ENV !== 'test') {
      logger.debug('Skipping email alert: SMTP credentials not configured', {
        category,
        subject: options.subject,
        recipientCount: recipients.length,
      });
    }
    return false;
  }

  try {
    await client.transporter.sendMail({
      from: client.from,
      replyTo: options.replyTo ?? client.replyTo,
      to: recipients.join(', '),
      subject: options.subject,
      text: options.text,
      ...(options.html ? { html: options.html } : {}),
    });
    return true;
  } catch (error) {
    logger.warn('Failed to send email via SMTP', {
      host: client.host,
      category,
      subject: options.subject,
      recipientCount: recipients.length,
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

export function resetMailerForTests(): void {
  transporterCache.clear();
}
