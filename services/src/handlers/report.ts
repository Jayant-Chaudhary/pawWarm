import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { emitAuditLog } from '../lib/audit';
import { getDdb, keys, tables } from '../lib/ddb';
import { handleError, HttpError, json, parseJsonBody } from '../lib/response';
import { requireAuth } from '../middleware/auth';
import { setChatTtlForRequest } from './assignments';
import type { RequestItem } from './requests';

export async function reportCaseHandler(event: APIGatewayProxyEventV2) {
  try {
    const auth = requireAuth(event);
    const requestId = event.pathParameters?.id;
    if (!requestId) {
      throw new HttpError(400, 'Missing request id', 'MISSING_ID');
    }

    const body = parseJsonBody<{ reason?: string }>(event);
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) : '';
    if (!reason) {
      throw new HttpError(400, 'A report reason is required', 'REASON_REQUIRED');
    }

    const ddb = getDdb();
    const res = await ddb.send(
      new GetCommand({
        TableName: tables.requests(),
        Key: keys.request(requestId),
      }),
    );

    const request = res.Item as RequestItem | undefined;
    if (!request) {
      throw new HttpError(404, 'Request not found', 'NOT_FOUND');
    }

    const isOwner = request.requesterSub === auth.sub;
    const isAssignedVolunteer = request.assignedVolunteerSub === auth.sub;
    if (!isOwner && !isAssignedVolunteer) {
      throw new HttpError(
        403,
        'Only case participants may file a dispute report',
        'FORBIDDEN',
      );
    }

    const now = new Date().toISOString();

    await ddb.send(
      new UpdateCommand({
        TableName: tables.requests(),
        Key: keys.request(requestId),
        UpdateExpression:
          'SET #status = :flagged, GSI1PK = :gsi1, flagReason = :reason, flaggedBySub = :by, flaggedAt = :now, updatedAt = :now',
        ExpressionAttributeNames: { '#status': 'status' },
        ExpressionAttributeValues: {
          ':flagged': 'FLAGGED',
          ':gsi1': 'STATUS#FLAGGED',
          ':reason': reason,
          ':by': auth.sub,
          ':now': now,
        },
      }),
    );

    // Critical retention invariant: remove expiresAt on all chat messages so TTL cannot purge evidence.
    const preservedMessages = await setChatTtlForRequest(requestId, null);

    emitAuditLog({
      action: 'CASE_REPORTED',
      actorSub: auth.sub,
      actorRole: isOwner ? 'REQUESTER' : 'VOLUNTEER',
      requestId,
      details: {
        previousStatus: request.status,
        reason,
        preservedMessages,
      },
    });

    return json(200, {
      requestId,
      status: 'FLAGGED',
      preservedMessages,
    });
  } catch (err) {
    return handleError(err);
  }
}
