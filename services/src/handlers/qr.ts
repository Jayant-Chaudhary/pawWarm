import { createHash, randomBytes } from 'node:crypto';
import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import {
  GetCommand,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { emitAuditLog } from '../lib/audit';
import { getDdb, keys, tables } from '../lib/ddb';
import { handleError, HttpError, json, parseJsonBody } from '../lib/response';
import { requireAuth, requireRole } from '../middleware/auth';
import type { AssignmentItem } from './assignments';
import type { RequestItem } from './requests';

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export async function issueQrHandler(event: APIGatewayProxyEventV2) {
  try {
    const auth = requireAuth(event);
    const requestId = event.pathParameters?.id;
    if (!requestId) {
      throw new HttpError(400, 'Missing request id', 'MISSING_ID');
    }

    const ddb = getDdb();
    const [reqRes, assignRes] = await Promise.all([
      ddb.send(
        new GetCommand({
          TableName: tables.requests(),
          Key: keys.request(requestId),
        }),
      ),
      ddb.send(
        new GetCommand({
          TableName: tables.assignments(),
          Key: keys.assignment(requestId),
        }),
      ),
    ]);

    const request = reqRes.Item as RequestItem | undefined;
    const assignment = assignRes.Item as AssignmentItem | undefined;

    if (!request || !assignment) {
      throw new HttpError(404, 'Case or assignment not found', 'NOT_FOUND');
    }
    if (request.requesterSub !== auth.sub) {
      throw new HttpError(403, 'Only the requester can issue a handover QR', 'FORBIDDEN');
    }
    if (!request.handoverEnabled) {
      throw new HttpError(400, 'Physical handover is disabled for this request', 'HANDOVER_DISABLED');
    }
    if (request.status !== 'ASSIGNED' || assignment.qrVerifiedAt) {
      throw new HttpError(409, 'Handover QR can only be issued while ASSIGNED', 'INVALID_STATE');
    }

    const token = randomBytes(24).toString('hex');
    const tokenHash = hashToken(token);
    const expiresAt = Math.floor(Date.now() / 1000) + 300;

    await ddb.send(
      new UpdateCommand({
        TableName: tables.assignments(),
        Key: keys.assignment(requestId),
        ConditionExpression:
          'requesterSub = :sub AND attribute_not_exists(qrVerifiedAt)',
        UpdateExpression: 'SET qrTokenHash = :hash, qrExpiresAt = :exp',
        ExpressionAttributeValues: {
          ':sub': auth.sub,
          ':hash': tokenHash,
          ':exp': expiresAt,
        },
      }),
    );

    emitAuditLog({
      action: 'QR_ISSUED',
      actorSub: auth.sub,
      actorRole: 'REQUESTER',
      requestId,
      details: { expiresAt },
    });

    return json(200, {
      requestId,
      token,
      expiresAt,
      ttlSeconds: 300,
    });
  } catch (err) {
    return handleError(err);
  }
}

export async function verifyQrHandler(event: APIGatewayProxyEventV2) {
  try {
    const auth = requireAuth(event);
    requireRole(auth, 'VOLUNTEER');
    const requestId = event.pathParameters?.id;
    if (!requestId) {
      throw new HttpError(400, 'Missing request id', 'MISSING_ID');
    }

    const body = parseJsonBody<{ token?: string }>(event);
    const token = typeof body.token === 'string' ? body.token.trim() : '';
    if (!token) {
      throw new HttpError(400, 'QR token is required', 'MISSING_TOKEN');
    }

    const tokenHash = hashToken(token);
    const nowEpoch = Math.floor(Date.now() / 1000);
    const nowIso = new Date().toISOString();

    try {
      await getDdb().send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Update: {
                TableName: tables.assignments(),
                Key: keys.assignment(requestId),
                ConditionExpression:
                  'volunteerSub = :vol AND qrTokenHash = :hash AND qrExpiresAt > :now AND attribute_not_exists(qrVerifiedAt)',
                UpdateExpression: 'SET qrVerifiedAt = :now REMOVE qrTokenHash',
                ExpressionAttributeValues: {
                  ':vol': auth.sub,
                  ':hash': tokenHash,
                  ':now': nowEpoch,
                },
              },
            },
            {
              Update: {
                TableName: tables.requests(),
                Key: keys.request(requestId),
                ConditionExpression: '#status = :assigned',
                UpdateExpression:
                  'SET #status = :verified, GSI1PK = :gsi1, updatedAt = :iso',
                ExpressionAttributeNames: { '#status': 'status' },
                ExpressionAttributeValues: {
                  ':assigned': 'ASSIGNED',
                  ':verified': 'VERIFIED',
                  ':gsi1': 'STATUS#VERIFIED',
                  ':iso': nowIso,
                },
              },
            },
          ],
        }),
      );
    } catch (err: unknown) {
      const name = (err as { name?: string })?.name;
      if (name === 'TransactionCanceledException') {
        throw new HttpError(
          409,
          'QR code is invalid, expired, already used, or not assigned to you',
          'QR_VERIFY_FAILED',
        );
      }
      throw err;
    }

    emitAuditLog({
      action: 'QR_VERIFIED',
      actorSub: auth.sub,
      actorRole: 'VOLUNTEER',
      requestId,
      details: { qrVerifiedAt: nowEpoch },
    });

    return json(200, {
      requestId,
      status: 'VERIFIED',
      qrVerifiedAt: nowEpoch,
    });
  } catch (err) {
    return handleError(err);
  }
}
