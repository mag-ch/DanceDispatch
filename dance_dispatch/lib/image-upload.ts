import sharp from 'sharp';

export const ACCEPTED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

const IMAGE_FORMATS: Record<string, { extension: string; contentType: string }> = {
  jpeg: { extension: 'jpg', contentType: 'image/jpeg' },
  png: { extension: 'png', contentType: 'image/png' },
  webp: { extension: 'webp', contentType: 'image/webp' },
  gif: { extension: 'gif', contentType: 'image/gif' },
};

export class InvalidUploadImageError extends Error {
  constructor(public readonly reason: 'unreadable' | 'unsupported', cause?: unknown) {
    super(reason, { cause });
  }
}

export async function compressUploadedImage(file: File, maxDimension: number, enforceMaxDimension = false) {
  const original = Buffer.from(await file.arrayBuffer());
  const image = sharp(original, { animated: true, limitInputPixels: 40_000_000 });
  let metadata: sharp.Metadata;
  try {
    metadata = await image.metadata();
  } catch (error) {
    throw new InvalidUploadImageError('unreadable', error);
  }

  const originalFormat = metadata.format && IMAGE_FORMATS[metadata.format];
  if (!originalFormat) {
    throw new InvalidUploadImageError('unsupported');
  }
  const height = metadata.pageHeight ?? metadata.height;
  if (!metadata.width || !height) {
    throw new InvalidUploadImageError('unreadable');
  }

  const compressed = await image
    .rotate()
    .resize({ width: maxDimension, height: maxDimension, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 75, effort: 4 })
    .toBuffer();
  const needsResize = enforceMaxDimension && (metadata.width > maxDimension || height > maxDimension);
  const useCompressed = needsResize || compressed.length < original.length;
  return {
    data: useCompressed ? compressed : original,
    ...(useCompressed ? IMAGE_FORMATS.webp : originalFormat),
  };
}

export function sanitizeImageFileName(fileName: string, extension: string, fallback: string): string {
  const baseName = fileName.replace(/\.[^.]+$/, '').toLowerCase();
  const safeBaseName = baseName.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return `${safeBaseName || fallback}.${extension}`;
}
