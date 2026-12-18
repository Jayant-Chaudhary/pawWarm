import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import {
  GetCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { emitAuditLog } from '../lib/audit';
import { getDdb, keys, tables } from '../lib/ddb';
import { handleError, HttpError, json, parseJsonBody } from '../lib/response';
import { requireAuth, requireRole } from '../middleware/auth';
import { assertCleanObjectExists } from './media';
import type { RequestItem } from './requests';

export interface AssignmentItem {
  PK: string;
  SK: 'ASSIGNMENT';
  GSI2PK: string;
  GSI2SK: string;
  requestId: string;
  requesterSub: string;
  requesterFirstName: string;
  volunteerSub: string;
  volunteerFirstName: string;
  handoverEnabled: boolean;
  acceptedAt: string;
  qrTokenHash?: string;
  qrExpiresAt?: number;
  qrVerifiedAt?: number;
  requesterPhoneConsent: boolean;
  volunteerPhoneConsent: boolean;
  requesterPhone?: string;
  volunteerPhone?: string;
  completedAt?: string;
  leftEarlyAt?: string;
}

export async function setChatTtlForRequest(
  requestId: string,
  expiresAtEpochSeconds: number | null,
): Promise<number> {
  const ddb = getDdb();
  const chatRes = await ddb.send(
    new QueryCommand({
      TableName: tables.chat(),
      KeyConditionExpression: 'PK = :pk',
      ExpressionAttributeValues: {
        ':pk': keys.chatPk(requestId),
      },
      ProjectionExpression: 'PK, SK',
    }),
  );

  const items = chatRes.Items ?? [];
  await Promise.all(
    items.map((msg) =>
      ddb.send(
        new UpdateCommand({
          TableName: tables.chat(),
          Key: { PK: msg.PK, SK: msg.SK },
          ...(expiresAtEpochSeconds !== null
            ? {
                UpdateExpression: 'SET expiresAt = :exp',
                ExpressionAttributeValues: { ':exp': expiresAtEpochSeconds },
              }
            : {
                UpdateExpression: 'REMOVE expiresAt',
              }),
        }),
      ),
    ),
  );
  return items.length;
}

export async function acceptRequestHandler(event: APIGatewayProxyEventV2) {
  try {
    const auth = requireAuth(event);
    const role = requireRole(auth, 'VOLUNTEER');
    const requestId = event.pathParameters?.id;
    if (!requestId) {
      throw new HttpError(400, 'Missing request id', 'MISSING_ID');
    }

    const ddb = getDdb();
    const existing = await ddb.send(
      new GetCommand({
        TableName: tables.requests(),
        Key: keys.request(requestId),
      }),
    );

    const request = existing.Item as RequestItem | undefined;
    if (!request) {
      throw new HttpError(404, 'Request not found', 'NOT_FOUND');
    }
    if (request.requesterSub === auth.sub) {
      throw new HttpError(
        400,
        'Cannot accept your own request',
        'SELF_ACCEPT_FORBIDDEN',
      );
    }
    if (request.status !== 'OPEN') {
      throw new HttpError(
        409,
        'Request has already been accepted or closed',
        'ALREADY_ASSIGNED',
      );
    }

    const now = new Date().toISOString();
    const assignment: AssignmentItem = {
      ...keys.assignment(requestId),
      SK: 'ASSIGNMENT',
      GSI2PK: `VOL#${auth.sub}`,
      GSI2SK: now,
      requestId,
      requesterSub: request.requesterSub,
      requesterFirstName: request.requesterFirstName,
      volunteerSub: auth.sub,
      volunteerFirstName: auth.firstName,
      handoverEnabled: request.handoverEnabled,
      acceptedAt: now,
      requesterPhoneConsent: false,
      volunteerPhoneConsent: false,
    };

    try {
      await ddb.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Update: {
                TableName: tables.requests(),
                Key: keys.request(requestId),
                ConditionExpression:
                  'attribute_exists(PK) AND #status = :open AND requesterSub <> :volSub',
                UpdateExpression:
                  'SET #status = :assigned, GSI1PK = :gsi1, assignedVolunteerSub = :volSub, assignedVolunteerFirstName = :volName, updatedAt = :now',
                ExpressionAttributeNames: {
                  '#status': 'status',
                },
                ExpressionAttributeValues: {
                  ':open': 'OPEN',
                  ':assigned': 'ASSIGNED',
                  ':gsi1': 'STATUS#ASSIGNED',
                  ':volSub': auth.sub,
                  ':volName': auth.firstName,
                  ':now': now,
                },
              },
            },
            {
              Put: {
                TableName: tables.assignments(),
                Item: assignment,
                ConditionExpression: 'attribute_not_exists(PK)',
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
          'Conflict: request was just accepted by another volunteer',
          'ACCEPT_CONFLICT',
        );
      }
      throw err;
    }

    emitAuditLog({
      action: 'CASE_ACCEPTED',
      actorSub: auth.sub,
      actorRole: role,
      requestId,
      details: { handoverEnabled: request.handoverEnabled },
    });

    return json(200, {
      accepted: true,
      requestId,
      status: 'ASSIGNED',
      assignedVolunteerFirstName: auth.firstName,
      exactLat: request.exactLat,
      exactLng: request.exactLng,
    });
  } catch (err) {
    return handleError(err);
  }
}

function formatConsentResponse(assignment: AssignmentItem, callerSub: string) {
  const isRequester = assignment.requesterSub === callerSub;
  const isVolunteer = assignment.volunteerSub === callerSub;
  if (!isRequester && !isVolunteer) {
    throw new HttpError(403, 'Forbidden: not part of this assignment', 'FORBIDDEN');
  }

  const qrSatisfied = !assignment.handoverEnabled || Boolean(assignment.qrVerifiedAt);

  const myConsent = isRequester
    ? assignment.requesterPhoneConsent
    : assignment.volunteerPhoneConsent;
  const counterpartyConsent = isRequester
    ? assignment.volunteerPhoneConsent
    : assignment.requesterPhoneConsent;
  const counterpartyRawPhone = isRequester
    ? assignment.volunteerPhone
    : assignment.requesterPhone;

  // Strict privacy invariant: never expose counterparty phone unless QR verified (when handoverEnabled) AND counterparty consented.
  const counterpartyPhone =
    qrSatisfied && counterpartyConsent && counterpartyRawPhone
      ? counterpartyRawPhone
      : null;

  return {
    requestId: assignment.requestId,
    handoverEnabled: assignment.handoverEnabled,
    qrVerifiedAt: assignment.qrVerifiedAt ?? null,
    unlocked: qrSatisfied,
    myConsent,
    counterpartyConsent,
    counterpartyPhone,
  };
}

export async function getConsentHandler(event: APIGatewayProxyEventV2) {
  try {
    const auth = requireAuth(event);
    const requestId = event.pathParameters?.id;
    if (!requestId) {
      throw new HttpError(400, 'Missing request id', 'MISSING_ID');
    }

    const res = await getDdb().send(
      new GetCommand({
        TableName: tables.assignments(),
        Key: keys.assignment(requestId),
      }),
    );

    const assignment = res.Item as AssignmentItem | undefined;
    if (!assignment) {
      throw new HttpError(404, 'Assignment not found', 'NOT_FOUND');
    }

    return json(200, formatConsentResponse(assignment, auth.sub));
  } catch (err) {
    return handleError(err);
  }
}

export async function updateConsentHandler(event: APIGatewayProxyEventV2) {
  try {
    const auth = requireAuth(event);
    const requestId = event.pathParameters?.id;
    if (!requestId) {
      throw new HttpError(400, 'Missing request id', 'MISSING_ID');
    }

    const body = parseJsonBody<{ sharePhone?: boolean; phoneNumber?: string }>(event);
    if (typeof body.sharePhone !== 'boolean') {
      throw new HttpError(400, 'sharePhone boolean is required', 'INVALID_INPUT');
    }

    const ddb = getDdb();
    const res = await ddb.send(
      new GetCommand({
        TableName: tables.assignments(),
        Key: keys.assignment(requestId),
      }),
    );

    const assignment = res.Item as AssignmentItem | undefined;
    if (!assignment) {
      throw new HttpError(404, 'Assignment not found', 'NOT_FOUND');
    }

    const isRequester = assignment.requesterSub === auth.sub;
    const isVolunteer = assignment.volunteerSub === auth.sub;
    if (!isRequester && !isVolunteer) {
      throw new HttpError(403, 'Forbidden: not part of this assignment', 'FORBIDDEN');
    }

    if (assignment.handoverEnabled && !assignment.qrVerifiedAt) {
      throw new HttpError(
        409,
        'Phone sharing unlocks only after QR handover verification',
        'QR_VERIFICATION_REQUIRED',
      );
    }

    const sanitizedPhone =
      typeof body.phoneNumber === 'string' ? body.phoneNumber.trim() : undefined;
    if (body.sharePhone) {
      const candidate =
        sanitizedPhone ||
        (isRequester ? assignment.requesterPhone : assignment.volunteerPhone);
      if (!candidate || !/^\+?[0-9\s\-()]{7,20}$/.test(candidate)) {
        throw new HttpError(
          400,
          'A valid phoneNumber is required when enabling phone sharing',
          'INVALID_PHONE',
        );
      }
    }

    const consentAttr = isRequester
      ? 'requesterPhoneConsent'
      : 'volunteerPhoneConsent';
    const phoneAttr = isRequester ? 'requesterPhone' : 'volunteerPhone';

    const updateExprParts = [`${consentAttr} = :consent`];
    const exprValues: Record<string, unknown> = { ':consent': body.sharePhone };

    if (body.sharePhone && sanitizedPhone) {
      updateExprParts.push(`${phoneAttr} = :phone`);
      exprValues[':phone'] = sanitizedPhone;
    }

    const updated = await ddb.send(
      new UpdateCommand({
        TableName: tables.assignments(),
        Key: keys.assignment(requestId),
        UpdateExpression: `SET ${updateExprParts.join(', ')}`,
        ExpressionAttributeValues: exprValues,
        ReturnValues: 'ALL_NEW',
      }),
    );

    emitAuditLog({
      action: 'CONSENT_UPDATED',
      actorSub: auth.sub,
      actorRole: isRequester ? 'REQUESTER' : 'VOLUNTEER',
      requestId,
      details: { sharePhone: body.sharePhone },
    });

    return json(
      200,
      formatConsentResponse(updated.Attributes as AssignmentItem, auth.sub),
    );
  } catch (err) {
    return handleError(err);
  }
}

export async function completeCaseHandler(event: APIGatewayProxyEventV2) {
  try {
    const auth = requireAuth(event);
    requireRole(auth, 'VOLUNTEER');
    const requestId = event.pathParameters?.id;
    if (!requestId) {
      throw new HttpError(400, 'Missing request id', 'MISSING_ID');
    }

    const body = parseJsonBody<{
      pickupPhotoKey?: string;
      shelterPhotoKey?: string;
    }>(event);

    if (!body.pickupPhotoKey || !body.shelterPhotoKey) {
      throw new HttpError(
        400,
        'Both pickupPhotoKey and shelterPhotoKey from clean/ are required',
        'PHOTOS_REQUIRED',
      );
    }

    await Promise.all([
      assertCleanObjectExists(body.pickupPhotoKey, 'pickup'),
      assertCleanObjectExists(body.shelterPhotoKey, 'shelter'),
    ]);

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
    if (assignment.volunteerSub !== auth.sub) {
      throw new HttpError(403, 'Only the assigned volunteer can complete this case', 'FORBIDDEN');
    }
    if (request.status === 'FLAGGED') {
      throw new HttpError(409, 'Case is FLAGGED under dispute hold', 'CASE_FLAGGED');
    }
    if (request.status === 'RESOLVED' || request.status === 'LEFT_EARLY') {
      throw new HttpError(409, 'Case is already closed', 'ALREADY_CLOSED');
    }
    if (request.handoverEnabled && !assignment.qrVerifiedAt) {
      throw new HttpError(
        409,
        'QR verification is required before completing a handover-enabled case',
        'QR_VERIFICATION_REQUIRED',
      );
    }

    const now = new Date().toISOString();
    const ttlExpiresAt = Math.floor(Date.now() / 1000) + 86400;

    await Promise.all([
      ddb.send(
        new UpdateCommand({
          TableName: tables.requests(),
          Key: keys.request(requestId),
          UpdateExpression:
            'SET #status = :resolved, GSI1PK = :gsi1, pickupPhotoKey = :pickup, shelterPhotoKey = :shelter, updatedAt = :now',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: {
            ':resolved': 'RESOLVED',
            ':gsi1': 'STATUS#RESOLVED',
            ':pickup': body.pickupPhotoKey,
            ':shelter': body.shelterPhotoKey,
            ':now': now,
          },
        }),
      ),
      ddb.send(
        new UpdateCommand({
          TableName: tables.assignments(),
          Key: keys.assignment(requestId),
          UpdateExpression: 'SET completedAt = :now',
          ExpressionAttributeValues: { ':now': now },
        }),
      ),
      setChatTtlForRequest(requestId, ttlExpiresAt),
    ]);

    // Update public volunteer proof record
    const existingProfile = await ddb.send(
      new GetCommand({
        TableName: tables.usersPublic(),
        Key: keys.volunteerProfile(auth.sub),
      }),
    );
    const prevRecent =
      (existingProfile.Item?.recentRescues as Array<{
        requestId: string;
        shelterPhotoKey: string;
        completedAt: string;
      }>) ?? [];
    const nextRecent = [
      {
        requestId,
        shelterPhotoKey: body.shelterPhotoKey,
        completedAt: now,
      },
      ...prevRecent.filter((r) => r.requestId !== requestId),
    ].slice(0, 10);

    await ddb.send(
      new UpdateCommand({
        TableName: tables.usersPublic(),
        Key: keys.volunteerProfile(auth.sub),
        UpdateExpression:
          'SET volunteerSub = :sub, firstName = :fn, verified = :ver, recentRescues = :recent, updatedAt = :now ADD completedCount :one, matchVotes :zero',
        ExpressionAttributeValues: {
          ':sub': auth.sub,
          ':fn': auth.firstName,
          ':ver': auth.verifiedVolunteer,
          ':recent': nextRecent,
          ':now': now,
          ':one': 1,
          ':zero': 0,
        },
      }),
    );

    emitAuditLog({
      action: 'CASE_COMPLETED',
      actorSub: auth.sub,
      actorRole: 'VOLUNTEER',
      requestId,
      details: { chatTtlExpiresAt: ttlExpiresAt },
    });

    return json(200, {
      requestId,
      status: 'RESOLVED',
      chatExpiresAt: ttlExpiresAt,
    });
  } catch (err) {
    return handleError(err);
  }
}

export async function leaveEarlyHandler(event: APIGatewayProxyEventV2) {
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

    const isOwner = assignment.requesterSub === auth.sub;
    const isVolunteer = assignment.volunteerSub === auth.sub;
    if (!isOwner && !isVolunteer) {
      throw new HttpError(403, 'Forbidden: not part of this assignment', 'FORBIDDEN');
    }
    if (request.status === 'FLAGGED' || request.status === 'RESOLVED') {
      throw new HttpError(409, 'Case cannot transition to LEFT_EARLY', 'INVALID_STATE');
    }

    const now = new Date().toISOString();
    const ttlExpiresAt = Math.floor(Date.now() / 1000) + 86400;

    await Promise.all([
      ddb.send(
        new UpdateCommand({
          TableName: tables.requests(),
          Key: keys.request(requestId),
          UpdateExpression:
            'SET #status = :leftEarly, GSI1PK = :gsi1, updatedAt = :now',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: {
            ':leftEarly': 'LEFT_EARLY',
            ':gsi1': 'STATUS#LEFT_EARLY',
            ':now': now,
          },
        }),
      ),
      ddb.send(
        new UpdateCommand({
          TableName: tables.assignments(),
          Key: keys.assignment(requestId),
          UpdateExpression: 'SET leftEarlyAt = :now',
          ExpressionAttributeValues: { ':now': now },
        }),
      ),
      setChatTtlForRequest(requestId, ttlExpiresAt),
    ]);

    emitAuditLog({
      action: 'CASE_LEFT_EARLY',
      actorSub: auth.sub,
      actorRole: isOwner ? 'REQUESTER' : 'VOLUNTEER',
      requestId,
      details: { chatTtlExpiresAt: ttlExpiresAt },
    });

    return json(200, {
      requestId,
      status: 'LEFT_EARLY',
      chatExpiresAt: ttlExpiresAt,
    });
  } catch (err) {
    return handleError(err);
  }
}
