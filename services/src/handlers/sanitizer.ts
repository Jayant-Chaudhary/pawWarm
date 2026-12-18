import type { S3Event } from 'aws-lambda';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import sharp from 'sharp';
import { emitAuditLog } from '../lib/audit';
import { getS3 } from '../lib/ddb';

/**
 * Strips all EXIF, GPS, IPTC, and XMP metadata while preserving visual
 * orientation by rotating first and re-encoding to JPEG without metadata.
 */
export async function sanitizeImageBuffer(input: Buffer): Promise<Buffer> {
  return sharp(input).rotate().jpeg({ quality: 82 }).toBuffer();
}

async function streamToBuffer(body: unknown): Promise<Buffer> {
  if (!body) {
    throw new Error('Empty S3 object body');
  }
  const readable = body as { transformToByteArray?: () => Promise<Uint8Array> } & AsyncIterable<Uint8Array>;
  if (typeof readable.transformToByteArray === 'function') {
    const arr = await readable.transformToByteArray();
    return Buffer.from(arr);
  }
  const chunks: Buffer[] = [];
  for await (const chunk of readable) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

export async function sanitizerHandler(event: S3Event): Promise<void> {
  const s3 = getS3();

  for (const record of event.Records) {
    const bucket = record.s3.bucket.name;
    const rawKey = decodeURIComponent(record.s3.object.key.replace(/\+/g, ' '));

    if (!rawKey.startsWith('quarantine/')) {
      continue;
    }

    const cleanKey = rawKey.replace(/^quarantine\//, 'clean/').replace(/\.[^.]+$/, '.jpg');

    const obj = await s3.send(
      new GetObjectCommand({
        Bucket: bucket,
        Key: rawKey,
      }),
    );

    const inputBuffer = await streamToBuffer(obj.Body);
    const sanitizedBuffer = await sanitizeImageBuffer(inputBuffer);

    await s3.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: cleanKey,
        Body: sanitizedBuffer,
        ContentType: 'image/jpeg',
        ServerSideEncryption: 'AES256',
      }),
    );

    // Best-effort cleanup; S3 lifecycle rule also expires quarantine/ after 1 day.
    await s3
      .send(
        new DeleteObjectCommand({
          Bucket: bucket,
          Key: rawKey,
        }),
      )
      .catch((err) => console.warn('Quarantine delete warning:', err));

    emitAuditLog({
      action: 'MEDIA_SANITIZED',
      actorSub: obj.Metadata?.uploadersub ?? 'system',
      details: {
        quarantineKey: rawKey,
        cleanKey,
        bytesIn: inputBuffer.length,
        bytesOut: sanitizedBuffer.length,
      },
    });
  }
}
