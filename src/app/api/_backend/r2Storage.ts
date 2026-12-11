import { getCloudflareContextObject } from './env';

export interface R2BucketBinding {
  put(key: string, value: ReadableStream | ArrayBuffer | ArrayBufferView | string, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
  get(key: string): Promise<{ body?: ReadableStream; httpMetadata?: { contentType?: string } } | null>;
  delete(key: string): Promise<void>;
}

export function getR2Bucket(): R2BucketBinding | null {
  const env = getCloudflareContextObject()?.env;
  if (!env) return null;
  for (const val of Object.values(env)) {
    if (val && typeof val === 'object' && typeof (val as R2BucketBinding).put === 'function' && typeof (val as R2BucketBinding).get === 'function') {
      return val as R2BucketBinding;
    }
  }
  const named = env['R2_BUCKET'] || env['EDUMANAGE_BUCKET'] || env['BUCKET'];
  if (named && typeof named === 'object' && typeof (named as R2BucketBinding).put === 'function') {
    return named as R2BucketBinding;
  }
  return null;
}

export async function uploadImageToR2(
  dataUrlOrBase64: string,
  prefix = 'uploads'
): Promise<string> {
  const trimmed = dataUrlOrBase64.trim();
  if (!trimmed) return '';

  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith('/')) {
    return trimmed;
  }

  let mimeType = 'image/png';
  let base64Data = trimmed;

  const match = trimmed.match(/^data:(image\/[a-zA-Z0-9.+-]+)(?:;[^,]*)?;base64,(.+)$/);
  if (match) {
    mimeType = match[1].toLowerCase();
    base64Data = match[2];
  }

  let binaryString = '';
  try {
    binaryString = atob(base64Data);
  } catch {
    return trimmed;
  }

  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }

  const ext = mimeType.includes('svg')
    ? 'svg'
    : mimeType.includes('icon')
      ? 'ico'
      : mimeType.includes('jpeg') || mimeType.includes('jpg')
        ? 'jpg'
        : mimeType.includes('webp')
          ? 'webp'
          : mimeType.includes('gif')
            ? 'gif'
            : 'png';
  const randomStr = Math.random().toString(36);
  const randomSuffix = randomStr.slice(2, 8);
  const fileName = `${prefix}/${Date.now()}-${randomSuffix}.${ext}`;

  const bucket = getR2Bucket();
  if (bucket) {
    try {
      await bucket.put(fileName, bytes, {
        httpMetadata: { contentType: mimeType },
      });
      return `/api/storage/${fileName}`;
    } catch (err) {
      console.error('R2 upload failed, falling back to data URL:', err);
    }
  }

  return trimmed;
}
