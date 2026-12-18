import assert from 'node:assert/strict';
import test from 'node:test';
import { S3Client } from '@aws-sdk/client-s3';
import sharp from 'sharp';
import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import {
  acceptRequestHandler,
  completeCaseHandler,
  getConsentHandler,
  updateConsentHandler,
} from '../src/handlers/assignments';
import { isCleanKey, uploadUrlHandler } from '../src/handlers/media';
import { issueQrHandler, verifyQrHandler } from '../src/handlers/qr';
import { reportCaseHandler } from '../src/handlers/report';
import { listRequestsHandler } from '../src/handlers/requests';
import { sanitizeImageBuffer } from '../src/handlers/sanitizer';
import { setDdbForTest, setS3ForTest } from '../src/lib/ddb';
import { parseGroupsClaim, requireAuth } from '../src/middleware/auth';

function makeEvent(overrides: {
  sub?: string;
  givenName?: string;
  groups?: unknown;
  verifiedVolunteer?: string;
  body?: unknown;
  pathParameters?: Record<string, string>;
  queryStringParameters?: Record<string, string>;
  omitAuth?: boolean;
}): APIGatewayProxyEventV2 {
  const claims = overrides.omitAuth
    ? undefined
    : {
        sub: overrides.sub ?? 'user-1',
        given_name: overrides.givenName ?? 'Asha',
        'cognito:groups': overrides.groups ?? ['REQUESTER'],
        'custom:verified_volunteer': overrides.verifiedVolunteer ?? 'false',
      };

  return {
    version: '2.0',
    routeKey: '$default',
    rawPath: '/',
    rawQueryString: '',
    headers: {},
    requestContext: {
      accountId: '123456789012',
      apiId: 'api',
      domainName: 'example.com',
      domainPrefix: 'api',
      http: {
        method: 'POST',
        path: '/',
        protocol: 'HTTP/1.1',
        sourceIp: '127.0.0.1',
        userAgent: 'test',
      },
      requestId: 'req-1',
      routeKey: '$default',
      stage: '$default',
      time: '',
      timeEpoch: Date.now(),
      ...(claims ? { authorizer: { jwt: { claims } } } : {}),
    } as unknown as APIGatewayProxyEventV2['requestContext'],
    pathParameters: overrides.pathParameters,
    queryStringParameters: overrides.queryStringParameters,
    body: overrides.body ? JSON.stringify(overrides.body) : undefined,
    isBase64Encoded: false,
  };
}

test('sanitizer strips EXIF and GPS metadata completely', async () => {
  const taggedJpeg = await sharp({
    create: {
      width: 64,
      height: 64,
      channels: 3,
      background: { r: 200, g: 109, b: 59 },
    },
  })
    .jpeg()
    .withMetadata({
      exif: {
        IFD0: { Make: 'PixelPhone', Model: 'PixelTest' },
        IFD3: {
          GPSLatitudeRef: 'N',
          GPSLatitude: '28/1 36/1 50/1',
          GPSLongitudeRef: 'E',
          GPSLongitude: '77/1 12/1 32/1',
        },
      },
    })
    .toBuffer();

  const beforeMeta = await sharp(taggedJpeg).metadata();
  assert.ok(beforeMeta.exif && beforeMeta.exif.length > 0, 'Input should contain EXIF');

  const cleanJpeg = await sanitizeImageBuffer(taggedJpeg);
  const afterMeta = await sharp(cleanJpeg).metadata();

  assert.equal(afterMeta.format, 'jpeg');
  assert.equal(afterMeta.width, 64);
  assert.equal(afterMeta.exif, undefined, 'Sanitized output must strip EXIF/GPS');
  assert.equal(afterMeta.xmp, undefined, 'Sanitized output must strip XMP');
  assert.equal(afterMeta.iptc, undefined, 'Sanitized output must strip IPTC');
});

test('auth middleware parses groups and enforces first-name-only', () => {
  assert.deepEqual(parseGroupsClaim('[VOLUNTEER ADMIN]'), ['VOLUNTEER', 'ADMIN']);
  assert.deepEqual(parseGroupsClaim(['REQUESTER']), ['REQUESTER']);

  const ctx = requireAuth(
    makeEvent({
      sub: 'sub-99',
      givenName: 'Rohan Sharma',
      groups: '[VOLUNTEER]',
      verifiedVolunteer: 'true',
    }),
  );
  assert.equal(ctx.firstName, 'Rohan');
  assert.equal(ctx.verifiedVolunteer, true);
  assert.deepEqual(ctx.groups, ['VOLUNTEER']);

  assert.throws(() => requireAuth(makeEvent({ omitAuth: true })));
});

test('isCleanKey rejects quarantine/ and path traversal', () => {
  assert.equal(isCleanKey('clean/request/abc-123.jpg', 'request'), true);
  assert.equal(isCleanKey('quarantine/request/abc-123.jpg'), false);
  assert.equal(isCleanKey('clean/request/../quarantine/abc.jpg'), false);
});

test('media upload-url issues quarantine PUT URL only', async () => {
  process.env.MEDIA_BUCKET = 'pawwarm-test-bucket';
  setS3ForTest(
    new S3Client({
      region: 'us-east-1',
      credentials: {
        accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
        secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
      },
    }),
  );

  const res = await uploadUrlHandler(
    makeEvent({ body: { purpose: 'request', contentType: 'image/jpeg' } }),
  );
  assert.equal(res.statusCode, 200);
  const parsed = JSON.parse(res.body!);
  assert.match(parsed.quarantineKey, /^quarantine\/request\/.+\.jpg$/);
  assert.match(parsed.cleanKey, /^clean\/request\/.+\.jpg$/);
  assert.match(parsed.uploadUrl, /\/quarantine\/request\//);
  assert.match(parsed.uploadUrl, /x-id=PutObject/);
});

test('GET /requests gates exact coordinates for unverified volunteers and hides PII', async () => {
  process.env.MEDIA_BUCKET = 'pawwarm-test-bucket';
  setS3ForTest({
    config: {
      region: async () => 'us-east-1',
      credentials: async () => ({
        accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
        secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
      }),
    },
    send: async () => ({}),
  } as never);

  setDdbForTest({
    send: async (cmd: { input?: { IndexName?: string } }) => {
      if (cmd.input?.IndexName === 'GSI1') {
        return {
          Items: [
            {
              PK: 'REQ#req-1',
              SK: 'META',
              requestId: 'req-1',
              requesterSub: 'req-owner',
              requesterFirstName: 'Meera',
              status: 'OPEN',
              handoverEnabled: true,
              exactLat: 28.613945,
              exactLng: 77.209021,
              coarseLat: 28.61,
              coarseLng: 77.21,
              notes: 'Near bakery',
              createdAt: '2026-12-18T10:00:00.000Z',
              updatedAt: '2026-12-18T10:00:00.000Z',
            },
          ],
        };
      }
      return { Items: [] };
    },
  } as never);

  const unverifiedRes = await listRequestsHandler(
    makeEvent({
      sub: 'vol-unverified',
      groups: ['VOLUNTEER'],
      verifiedVolunteer: 'false',
    }),
  );
  assert.equal(unverifiedRes.statusCode, 200);
  const unverifiedBody = JSON.parse(unverifiedRes.body!);
  assert.equal(unverifiedBody.requests[0].isApproximate, true);
  assert.equal(unverifiedBody.requests[0].lat, 28.61);
  assert.equal(unverifiedBody.requests[0].exactLat, undefined);
  assert.equal(unverifiedBody.requests[0].phone, undefined);

  const verifiedRes = await listRequestsHandler(
    makeEvent({
      sub: 'vol-verified',
      groups: ['VOLUNTEER'],
      verifiedVolunteer: 'true',
    }),
  );
  const verifiedBody = JSON.parse(verifiedRes.body!);
  assert.equal(verifiedBody.requests[0].isApproximate, false);
  assert.equal(verifiedBody.requests[0].lat, 28.613945);
});

test('double accept conflict returns 409', async () => {
  setDdbForTest({
    send: async (cmd: { constructor?: { name?: string } }) => {
      if (cmd.constructor?.name === 'GetCommand') {
        return {
          Item: {
            PK: 'REQ#req-1',
            SK: 'META',
            requestId: 'req-1',
            requesterSub: 'owner-1',
            requesterFirstName: 'Meera',
            status: 'OPEN',
            handoverEnabled: true,
            exactLat: 28.61,
            exactLng: 77.21,
          },
        };
      }
      const conflictErr = new Error('TransactionCanceledException');
      conflictErr.name = 'TransactionCanceledException';
      throw conflictErr;
    },
  } as never);

  const res = await acceptRequestHandler(
    makeEvent({
      sub: 'vol-2',
      groups: ['VOLUNTEER'],
      pathParameters: { id: 'req-1' },
    }),
  );
  assert.equal(res.statusCode, 409);
});

test('phone consent stays locked until QR verified, and QR replay is rejected', async () => {
  let assignmentState: Record<string, unknown> = {
    PK: 'REQ#req-1',
    SK: 'ASSIGNMENT',
    requestId: 'req-1',
    requesterSub: 'owner-1',
    requesterFirstName: 'Meera',
    volunteerSub: 'vol-1',
    volunteerFirstName: 'Rohan',
    handoverEnabled: true,
    requesterPhoneConsent: false,
    volunteerPhoneConsent: false,
    requesterPhone: '+919876543210',
  };
  let requestStatus = 'ASSIGNED';

  setDdbForTest({
    send: async (cmd: {
      constructor?: { name?: string };
      input?: {
        TableName?: string;
        ExpressionAttributeValues?: Record<string, unknown>;
        TransactItems?: Array<{
          Update?: { ExpressionAttributeValues?: Record<string, unknown> };
        }>;
      };
    }) => {
      const name = cmd.constructor?.name;
      if (name === 'GetCommand') {
        if (cmd.input?.TableName === 'PawWarmRequests') {
          return {
            Item: {
              PK: 'REQ#req-1',
              SK: 'META',
              requestId: 'req-1',
              requesterSub: 'owner-1',
              status: requestStatus,
              handoverEnabled: true,
            },
          };
        }
        return { Item: assignmentState };
      }
      if (name === 'UpdateCommand') {
        const vals = cmd.input?.ExpressionAttributeValues ?? {};
        if (vals[':hash']) {
          assignmentState.qrTokenHash = vals[':hash'];
          assignmentState.qrExpiresAt = vals[':exp'];
        }
        if (typeof vals[':consent'] === 'boolean') {
          assignmentState.volunteerPhoneConsent = vals[':consent'];
          if (vals[':phone']) assignmentState.volunteerPhone = vals[':phone'];
        }
        return { Attributes: assignmentState };
      }
      if (name === 'TransactWriteCommand') {
        const qrVals =
          cmd.input?.TransactItems?.[0]?.Update?.ExpressionAttributeValues ?? {};
        if (
          assignmentState.qrVerifiedAt ||
          assignmentState.qrTokenHash !== qrVals[':hash']
        ) {
          const err = new Error('TransactionCanceledException');
          err.name = 'TransactionCanceledException';
          throw err;
        }
        assignmentState.qrVerifiedAt = qrVals[':now'];
        delete assignmentState.qrTokenHash;
        requestStatus = 'VERIFIED';
        return {};
      }
      return {};
    },
  } as never);

  // 1. Before QR verification: consent GET returns null phone & unlocked=false
  const beforeConsent = await getConsentHandler(
    makeEvent({
      sub: 'vol-1',
      groups: ['VOLUNTEER'],
      pathParameters: { id: 'req-1' },
    }),
  );
  assert.equal(beforeConsent.statusCode, 200);
  assert.equal(JSON.parse(beforeConsent.body!).counterpartyPhone, null);
  assert.equal(JSON.parse(beforeConsent.body!).unlocked, false);

  // 2. Before QR verification: consent POST is blocked (409)
  const blockedConsent = await updateConsentHandler(
    makeEvent({
      sub: 'vol-1',
      groups: ['VOLUNTEER'],
      pathParameters: { id: 'req-1' },
      body: { sharePhone: true, phoneNumber: '+919999988888' },
    }),
  );
  assert.equal(blockedConsent.statusCode, 409);

  // 3. Issue QR as requester
  const issued = await issueQrHandler(
    makeEvent({
      sub: 'owner-1',
      groups: ['REQUESTER'],
      pathParameters: { id: 'req-1' },
    }),
  );
  assert.equal(issued.statusCode, 200);
  const { token } = JSON.parse(issued.body!);

  // 4. Verify QR once -> 200
  const verified = await verifyQrHandler(
    makeEvent({
      sub: 'vol-1',
      groups: ['VOLUNTEER'],
      pathParameters: { id: 'req-1' },
      body: { token },
    }),
  );
  assert.equal(verified.statusCode, 200);

  // 5. Replay same QR token -> 409
  const replay = await verifyQrHandler(
    makeEvent({
      sub: 'vol-1',
      groups: ['VOLUNTEER'],
      pathParameters: { id: 'req-1' },
      body: { token },
    }),
  );
  assert.equal(replay.statusCode, 409);

  // 6. Consent now unlocks and returns phone only if counterparty consented
  assignmentState.requesterPhoneConsent = true;
  const afterConsent = await updateConsentHandler(
    makeEvent({
      sub: 'vol-1',
      groups: ['VOLUNTEER'],
      pathParameters: { id: 'req-1' },
      body: { sharePhone: true, phoneNumber: '+919999988888' },
    }),
  );
  assert.equal(afterConsent.statusCode, 200);
  const afterBody = JSON.parse(afterConsent.body!);
  assert.equal(afterBody.unlocked, true);
  assert.equal(afterBody.counterpartyPhone, '+919876543210');
});

test('complete sets 24h chat TTL and report removes expiresAt (dispute hold)', async () => {
  process.env.MEDIA_BUCKET = 'pawwarm-test-bucket';
  setS3ForTest({ send: async () => ({}) } as never);

  const updates: Array<{ table: string; expr: string; expVal?: unknown }> = [];
  setDdbForTest({
    send: async (cmd: {
      constructor?: { name?: string };
      input?: {
        TableName?: string;
        UpdateExpression?: string;
        ExpressionAttributeValues?: Record<string, unknown>;
      };
    }) => {
      const name = cmd.constructor?.name;
      if (name === 'GetCommand') {
        if (cmd.input?.TableName === 'PawWarmRequests') {
          return {
            Item: {
              PK: 'REQ#req-1',
              SK: 'META',
              requestId: 'req-1',
              requesterSub: 'owner-1',
              assignedVolunteerSub: 'vol-1',
              status: 'VERIFIED',
              handoverEnabled: true,
            },
          };
        }
        if (cmd.input?.TableName === 'PawWarmAssignments') {
          return {
            Item: {
              PK: 'REQ#req-1',
              SK: 'ASSIGNMENT',
              volunteerSub: 'vol-1',
              qrVerifiedAt: 1700000000,
            },
          };
        }
        return { Item: undefined };
      }
      if (name === 'QueryCommand') {
        return {
          Items: [
            { PK: 'REQ#req-1', SK: 'MSG#1' },
            { PK: 'REQ#req-1', SK: 'MSG#2' },
          ],
        };
      }
      if (name === 'UpdateCommand') {
        updates.push({
          table: cmd.input?.TableName ?? '',
          expr: cmd.input?.UpdateExpression ?? '',
          expVal: cmd.input?.ExpressionAttributeValues?.[':exp'],
        });
        return {};
      }
      return {};
    },
  } as never);

  const completeRes = await completeCaseHandler(
    makeEvent({
      sub: 'vol-1',
      groups: ['VOLUNTEER'],
      pathParameters: { id: 'req-1' },
      body: {
        pickupPhotoKey: 'clean/pickup/photo1.jpg',
        shelterPhotoKey: 'clean/shelter/photo2.jpg',
      },
    }),
  );
  assert.equal(completeRes.statusCode, 200);
  const ttlUpdates = updates.filter((u) => u.table === 'PawWarmChatMessages');
  assert.equal(ttlUpdates.length, 2);
  assert.ok(ttlUpdates.every((u) => u.expr === 'SET expiresAt = :exp'));

  updates.length = 0;
  const reportRes = await reportCaseHandler(
    makeEvent({
      sub: 'owner-1',
      groups: ['REQUESTER'],
      pathParameters: { id: 'req-1' },
      body: { reason: 'Dog mismatch at handover' },
    }),
  );
  assert.equal(reportRes.statusCode, 200);
  const holdUpdates = updates.filter((u) => u.table === 'PawWarmChatMessages');
  assert.equal(holdUpdates.length, 2);
  assert.ok(holdUpdates.every((u) => u.expr === 'REMOVE expiresAt'));
});
