import { createHash } from 'node:crypto';
import { env } from '../config/env.js';
import { AppError } from './AppError.js';
import { logger } from './logger.js';

interface CloudinaryCredentials {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  folder: string;
}

function clean(value: string | undefined): string {
  return (value ?? '').trim();
}

function parseCloudinaryUrl(rawUrl: string): { cloudName: string; apiKey: string; apiSecret: string } | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'cloudinary:') return null;
    const cloudName = parsed.hostname.trim();
    const apiKey = decodeURIComponent(parsed.username).trim();
    const apiSecret = decodeURIComponent(parsed.password).trim();
    if (!cloudName || !apiKey || !apiSecret) return null;
    return { cloudName, apiKey, apiSecret };
  } catch {
    return null;
  }
}

function resolveCloudinaryCredentials(): CloudinaryCredentials | null {
  const folder = clean(process.env.CLOUDINARY_FOLDER ?? env.CLOUDINARY_FOLDER) || 'quicky/products';

  const cloudName = clean(process.env.CLOUDINARY_CLOUD_NAME ?? env.CLOUDINARY_CLOUD_NAME);
  const apiKey = clean(process.env.CLOUDINARY_API_KEY ?? env.CLOUDINARY_API_KEY);
  const apiSecret = clean(process.env.CLOUDINARY_API_SECRET ?? env.CLOUDINARY_API_SECRET);

  if (cloudName && apiKey && apiSecret) {
    return { cloudName, apiKey, apiSecret, folder };
  }

  const rawUrl = clean(process.env.CLOUDINARY_URL ?? env.CLOUDINARY_URL);
  if (rawUrl) {
    const parsed = parseCloudinaryUrl(rawUrl);
    if (parsed) {
      return { ...parsed, folder };
    }
  }

  return null;
}

export function isCloudinaryConfigured(): boolean {
  if (process.env.NODE_ENV === 'test' && process.env.ALLOW_TEST_CLOUDINARY !== 'true') {
    return false;
  }
  return resolveCloudinaryCredentials() !== null;
}

function signCloudinaryParams(params: Record<string, string>, apiSecret: string): string {
  const toSign = Object.keys(params)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join('&');
  return createHash('sha1').update(`${toSign}${apiSecret}`).digest('hex');
}

const INCOMING_IMAGE_TRANSFORMATION = 'c_limit,w_1200,h_1200,q_auto:eco,f_webp';

export async function uploadImageBufferToCloudinary(
  buffer: Buffer,
  mimeType: string,
  folderOverride?: string,
): Promise<string> {
  const creds = resolveCloudinaryCredentials();
  if (!creds) {
    throw new AppError(503, 'CLOUDINARY_NOT_CONFIGURED', 'Cloudinary credentials are not configured.');
  }

  const folder = clean(folderOverride) || creds.folder;
  const timestamp = String(Math.floor(Date.now() / 1000));
  const transformation = INCOMING_IMAGE_TRANSFORMATION;
  const signature = signCloudinaryParams({ folder, timestamp, transformation }, creds.apiSecret);

  const form = new FormData();
  form.append('file', `data:${mimeType};base64,${buffer.toString('base64')}`);
  form.append('api_key', creds.apiKey);
  form.append('timestamp', timestamp);
  form.append('folder', folder);
  form.append('transformation', transformation);
  form.append('signature', signature);

  const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(creds.cloudName)}/image/upload`;

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      body: form,
    });
  } catch (error) {
    logger.warn('Cloudinary image upload network error', {
      error: error instanceof Error ? error.message : String(error),
    });
    throw new AppError(502, 'IMAGE_UPLOAD_FAILED', 'Unable to upload image right now. Please try again.');
  }

  const payload = (await response.json().catch(() => null)) as
    | { secure_url?: unknown; error?: { message?: unknown } }
    | null;

  if (!response.ok || typeof payload?.secure_url !== 'string' || !payload.secure_url.startsWith('https://')) {
    const providerMessage = typeof payload?.error?.message === 'string' ? payload.error.message : `HTTP ${response.status}`;
    logger.warn('Cloudinary image upload rejected', {
      status: response.status,
      providerMessage,
    });
    throw new AppError(502, 'IMAGE_UPLOAD_FAILED', 'Image upload failed. Please try again.');
  }

  return payload.secure_url;
}
