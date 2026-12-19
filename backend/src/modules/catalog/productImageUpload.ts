import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import multer from 'multer';
import type { RequestHandler } from 'express';
import { AppError } from '../../utils/AppError.js';
import { isCloudinaryConfigured, uploadImageBufferToCloudinary } from '../../utils/cloudinary.js';

export const productImagesDirectory = fileURLToPath(new URL('../../../uploads/product-images/', import.meta.url));

export const MAX_PRODUCT_IMAGE_BYTES = 5 * 1024 * 1024;

const imageTypes = {
  'image/jpeg': { extension: 'jpg', signature: (buffer: Buffer) => buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff },
  'image/png': { extension: 'png', signature: (buffer: Buffer) => buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  'image/webp': { extension: 'webp', signature: (buffer: Buffer) => buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP' },
} as const;

export type AllowedImageMime = keyof typeof imageTypes;

export function detectImageMimeFromBuffer(buffer: Buffer): AllowedImageMime | null {
  for (const [mime, spec] of Object.entries(imageTypes) as Array<[AllowedImageMime, (typeof imageTypes)[AllowedImageMime]]>) {
    if (spec.signature(buffer)) return mime;
  }
  return null;
}

export async function validateAndStoreImageBuffer(buffer: Buffer, expectedMime?: string): Promise<string> {
  if (!buffer || buffer.length === 0) {
    throw new AppError(400, 'INVALID_IMAGE', 'Image file is empty.');
  }
  if (buffer.length > MAX_PRODUCT_IMAGE_BYTES) {
    throw new AppError(400, 'IMAGE_TOO_LARGE', 'Image file exceeds the 5 MB limit.');
  }
  const detectedMime = detectImageMimeFromBuffer(buffer);
  if (!detectedMime) {
    throw new AppError(400, 'INVALID_IMAGE', 'The selected file is not a valid JPEG, PNG, or WebP image.');
  }
  if (expectedMime && expectedMime !== detectedMime) {
    const normalizedExpected = expectedMime === 'image/jpg' ? 'image/jpeg' : expectedMime;
    if (normalizedExpected !== detectedMime) {
      throw new AppError(400, 'INVALID_IMAGE', 'Image file content does not match its declared file type.');
    }
  }
  const type = imageTypes[detectedMime];
  if (isCloudinaryConfigured()) {
    return uploadImageBufferToCloudinary(buffer, detectedMime);
  }
  if (process.env.VERCEL) {
    return `data:${detectedMime};base64,${buffer.toString('base64')}`;
  }
  try {
    const filename = `${randomUUID()}.${type.extension}`;
    await mkdir(productImagesDirectory, { recursive: true });
    await writeFile(join(productImagesDirectory, filename), buffer, { flag: 'wx' });
    return `/uploads/product-images/${filename}`;
  } catch {
    return `data:${detectedMime};base64,${buffer.toString('base64')}`;
  }
}

export const receiveProductImage = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PRODUCT_IMAGE_BYTES, files: 1 },
  fileFilter(_req, file, callback) {
    if (!Object.hasOwn(imageTypes, file.mimetype)) {
      callback(new AppError(400, 'UNSUPPORTED_IMAGE_TYPE', 'Choose a JPEG, PNG, or WebP image.'));
      return;
    }
    callback(null, true);
  },
}).single('image');

export const saveProductImage: RequestHandler = async (req, res) => {
  const file = req.file;
  if (!file) throw new AppError(400, 'IMAGE_REQUIRED', 'Choose an image to upload.');
  const imageUrl = await validateAndStoreImageBuffer(file.buffer, file.mimetype);
  res.status(201).json({
    success: true,
    data: { imageUrl },
  });
};
