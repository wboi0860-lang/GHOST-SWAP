import crypto from 'node:crypto';
import { DeleteObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

const ALLOWED_IMAGE_MIME_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

const ALLOWED_KYC_MIME_TYPES: Record<string, string> = {
  ...ALLOWED_IMAGE_MIME_TYPES,
  'video/webm': 'webm',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
};

const MAX_UPLOAD_BYTES = 8 * 1024 * 1024; // 8 MB per photo
const MAX_KYC_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB per live face video
export const IMAGE_TTL_DAYS = 15;
export const IMAGE_TTL_MS = IMAGE_TTL_DAYS * 24 * 60 * 60 * 1000;

export function sanitizeOwnerSegment(ghostId: string): string {
  return ghostId.toUpperCase().replace(/[^A-Z0-9_-]/g, '');
}

function normalizeMimeType(raw: string): string {
  const base = raw.split(';')[0]?.trim().toLowerCase() || '';
  return base === 'image/jpg' ? 'image/jpeg' : base;
}

interface R2Config {
  endpoint: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  publicBase: string;
  missing: string[];
}

function readR2Config(): R2Config {
  const rawAccount = (
    process.env['R2_ACCOUNT_ID'] ||
    process.env['CLOUDFLARE_R2_ACCOUNT_ID'] ||
    process.env['CLOUDFLARE_ACCOUNT_ID'] ||
    ''
  )
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\.r2\.cloudflarestorage\.com.*$/i, '')
    .replace(/\/+$/, '');

  const rawEndpoint = (
    process.env['R2_ENDPOINT'] ||
    process.env['CLOUDFLARE_R2_ENDPOINT'] ||
    ''
  )
    .trim()
    .replace(/\/+$/, '');

  const endpoint = rawEndpoint
    ? rawEndpoint.startsWith('http')
      ? rawEndpoint
      : `https://${rawEndpoint}`
    : rawAccount
      ? `https://${rawAccount}.r2.cloudflarestorage.com`
      : '';

  const accessKeyId = (
    process.env['R2_ACCESS_KEY_ID'] ||
    process.env['CLOUDFLARE_R2_ACCESS_KEY_ID'] ||
    ''
  ).trim();

  const secretAccessKey = (
    process.env['R2_SECRET_ACCESS_KEY'] ||
    process.env['CLOUDFLARE_R2_SECRET_ACCESS_KEY'] ||
    ''
  ).trim();

  const bucket = (
    process.env['R2_BUCKET_NAME'] ||
    process.env['R2_BUCKET'] ||
    process.env['CLOUDFLARE_R2_BUCKET_NAME'] ||
    process.env['CLOUDFLARE_R2_BUCKET'] ||
    ''
  ).trim();

  const rawPublic = (
    process.env['R2_PUBLIC_URL'] ||
    process.env['CLOUDFLARE_R2_PUBLIC_URL'] ||
    process.env['R2_PUBLIC_BASE_URL'] ||
    ''
  )
    .trim()
    .replace(/\/+$/, '');

  const publicBase = rawPublic
    ? rawPublic.startsWith('http://') || rawPublic.startsWith('https://')
      ? rawPublic
      : `https://${rawPublic}`
    : '';

  const missing: string[] = [];
  if (!endpoint) missing.push('R2_ACCOUNT_ID');
  if (!accessKeyId) missing.push('R2_ACCESS_KEY_ID');
  if (!secretAccessKey) missing.push('R2_SECRET_ACCESS_KEY');
  if (!bucket) missing.push('R2_BUCKET_NAME');
  if (!publicBase) missing.push('R2_PUBLIC_URL');

  return { endpoint, accessKeyId, secretAccessKey, bucket, publicBase, missing };
}

export function isCloudflareR2Configured(): boolean {
  return readR2Config().missing.length === 0;
}

let cachedClientKey = '';
let cachedS3Client: S3Client | null = null;

function getR2Client(): { client: S3Client; config: R2Config } {
  const cfg = readR2Config();
  if (cfg.missing.length > 0) {
    throw new Error(
      `Cloudflare R2 is not configured. Missing env var(s): ${cfg.missing.join(', ')}.`,
    );
  }
  const nextKey = `${cfg.endpoint}|${cfg.accessKeyId}|${cfg.secretAccessKey}`;
  if (!cachedS3Client || cachedClientKey !== nextKey) {
    cachedClientKey = nextKey;
    cachedS3Client = new S3Client({
      region: 'auto',
      endpoint: cfg.endpoint,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      credentials: {
        accessKeyId: cfg.accessKeyId,
        secretAccessKey: cfg.secretAccessKey,
      },
    });
  }
  return { client: cachedS3Client, config: cfg };
}

export async function uploadPhotoToCloudflareR2(
  ghostId: string,
  body: Buffer,
  contentType: string,
  kind: 'item' | 'avatar' | 'chat' = 'item',
): Promise<{
  publicUrl: string;
  key: string;
  contentType: string;
  expiresAt: string;
}> {
  const normalizedType = normalizeMimeType(contentType);
  const ext = ALLOWED_IMAGE_MIME_TYPES[normalizedType];
  if (!ext) {
    throw new Error('Only JPEG, PNG, and WebP images are supported.');
  }
  if (!Buffer.isBuffer(body) || body.length === 0 || body.length > MAX_UPLOAD_BYTES) {
    throw new Error('Photo must be between 1 byte and 8 MB.');
  }

  const { client, config } = getR2Client();
  const safeGhost = sanitizeOwnerSegment(ghostId);
  const folder = kind === 'avatar' ? 'avatars' : kind === 'chat' ? 'chat' : 'items';
  const objectKey = `${folder}/${safeGhost}/${crypto.randomUUID()}.${ext}`;

  try {
    await client.send(
      new PutObjectCommand({
        Bucket: config.bucket,
        Key: objectKey,
        Body: body,
        ContentType: normalizedType,
      }),
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Cloudflare R2 upload failed: ${msg}`);
  }

  return {
    publicUrl: `${config.publicBase}/${objectKey}`,
    key: objectKey,
    contentType: normalizedType,
    expiresAt: new Date(Date.now() + IMAGE_TTL_MS).toISOString(),
  };
}

export async function uploadKycMediaToCloudflareR2(
  ghostId: string,
  body: Buffer,
  contentType: string,
  kind: 'id_document' | 'face_video',
): Promise<{
  publicUrl: string;
  key: string;
  contentType: string;
}> {
  const normalizedType = normalizeMimeType(contentType);
  const ext = ALLOWED_KYC_MIME_TYPES[normalizedType];
  if (!ext) {
    throw new Error(
      'Unsupported verification file type. Use JPEG/PNG/WebP for ID or WebM/MP4 for face video.',
    );
  }
  if (!Buffer.isBuffer(body) || body.length === 0 || body.length > MAX_KYC_UPLOAD_BYTES) {
    throw new Error('Verification media must be between 1 byte and 25 MB.');
  }

  const { client, config } = getR2Client();
  const safeGhost = sanitizeOwnerSegment(ghostId);
  const objectKey = `kyc/${safeGhost}/${kind}-${crypto.randomUUID()}.${ext}`;

  try {
    await client.send(
      new PutObjectCommand({
        Bucket: config.bucket,
        Key: objectKey,
        Body: body,
        ContentType: normalizedType,
      }),
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Cloudflare R2 upload failed: ${msg}`);
  }

  return {
    publicUrl: `${config.publicBase}/${objectKey}`,
    key: objectKey,
    contentType: normalizedType,
  };
}

export async function deletePhotoObjectByUrl(publicUrl: string): Promise<void> {
  if (!publicUrl || typeof publicUrl !== 'string') return;
  const cfg = readR2Config();
  if (cfg.missing.length > 0 || !cfg.publicBase) {
    console.error(
      'Cloudflare R2 delete skipped — missing R2 config:',
      cfg.missing.join(', '),
      'url:',
      publicUrl,
    );
    return;
  }

  let key = '';
  const trimmed = publicUrl.trim();
  if (trimmed.startsWith(`${cfg.publicBase}/`)) {
    key = trimmed.slice(cfg.publicBase.length + 1);
  } else {
    try {
      const parsed = new URL(trimmed);
      const baseParsed = new URL(cfg.publicBase);
      if (parsed.hostname === baseParsed.hostname) {
        key = parsed.pathname.replace(/^\/+/, '');
      }
    } catch {
      return;
    }
  }

  key = key.split('?')[0]?.split('#')[0] || '';
  try {
    key = decodeURIComponent(key);
  } catch {
    // Keep raw key if malformed percent-encoding
  }
  if (!key) return;

  try {
    const { client } = getR2Client();
    await client.send(new DeleteObjectCommand({ Bucket: cfg.bucket, Key: key }));
  } catch (err) {
    console.error('Failed to delete R2 object:', { key, url: publicUrl, err });
  }
}
