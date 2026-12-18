import { randomUUID } from 'node:crypto';
import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { getS3 } from '../lib/ddb';
import { handleError, HttpError, json, parseJsonBody } from '../lib/response';
import { requireAuth } from '../middleware/auth';

const ALLOWED_PURPOSES = new Set(['request', 'pickup', 'shelter'] as const);
const ALLOWED_CONTENT_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

type UploadPurpose = 'request' | 'pickup' | 'shelter';

function getBucket(): string {
  const bucket = process.env.MEDIA_BUCKET;
  if (!bucket) {
    throw new Error('MEDIA_BUCKET environment variable is not configured');
  }
  return bucket;
}

export function isCleanKey(key: unknown, purpose?: UploadPurpose): key is string {
  if (typeof key !== 'string' || !key) return false;
  if (key.includes('..') || key.startsWith('quarantine/')) return false;
  const prefix = purpose ? `clean/${purpose}/` : 'clean/';
  return key.startsWith(prefix) && /^clean\/(request|pickup|shelter)\/[a-zA-Z0-9_-]+\.jpg$/.test(key);
}

export async function assertCleanObjectExists(
  cleanKey: string,
  purpose?: UploadPurpose,
): Promise<void> {
  if (!isCleanKey(cleanKey, purpose)) {
    throw new HttpError(400, 'Invalid sanitized media key', 'INVALID_MEDIA_KEY');
  }
  try {
    await getS3().send(
      new HeadObjectCommand({
        Bucket: getBucket(),
        Key: cleanKey,
      }),
    );
  } catch {
    throw new HttpError(
      400,
      'Uploaded image is still being sanitized or does not exist in clean/',
      'MEDIA_NOT_READY',
    );
  }
}

export async function createCleanReadUrl(
  cleanKey: string | undefined,
  expiresInSeconds = 900,
): Promise<string | undefined> {
  if (!cleanKey || !isCleanKey(cleanKey)) {
    return undefined;
  }
  return getSignedUrl(
    getS3(),
    new GetObjectCommand({
      Bucket: getBucket(),
      Key: cleanKey,
    }),
    { expiresIn: expiresInSeconds },
  );
}

export async function uploadUrlHandler(event: APIGatewayProxyEventV2) {
  try {
    const auth = requireAuth(event);
    const body = parseJsonBody<{ purpose?: string; contentType?: string }>(event);
    const purpose = body.purpose as UploadPurpose;
    const contentType = body.contentType ?? 'image/jpeg';

    if (!ALLOWED_PURPOSES.has(purpose)) {
      throw new HttpError(
        400,
        'purpose must be one of: request, pickup, shelter',
        'INVALID_PURPOSE',
      );
    }
    if (!ALLOWED_CONTENT_TYPES.has(contentType)) {
      throw new HttpError(
        400,
        'contentType must be image/jpeg, image/png, or image/webp',
        'INVALID_CONTENT_TYPE',
      );
    }

    const mediaId = randomUUID();
    const quarantineKey = `quarantine/${purpose}/${mediaId}.jpg`;
    const cleanKey = `clean/${purpose}/${mediaId}.jpg`;

    const uploadUrl = await getSignedUrl(
      getS3(),
      new PutObjectCommand({
        Bucket: getBucket(),
        Key: quarantineKey,
        ContentType: contentType,
        Metadata: {
          uploaderSub: auth.sub,
        },
      }),
      { expiresIn: 300 },
    );

    return json(200, {
      mediaId,
      uploadUrl,
      quarantineKey,
      cleanKey,
      expiresInSeconds: 300,
    });
  } catch (err) {
    return handleError(err);
  }
}
