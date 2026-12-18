import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import {
  AdminGetUserCommand,
  AdminUpdateUserAttributesCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import { GetCommand, QueryCommand, ScanCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { emitAuditLog } from '../lib/audit';
import { getCognito, getDdb, keys, tables } from '../lib/ddb';
import { handleError, HttpError, json, parseJsonBody } from '../lib/response';
import { requireAuth, requireRole } from '../middleware/auth';
import { setChatTtlForRequest } from './assignments';
import { createCleanReadUrl } from './media';
import type { RequestItem, RequestStatus } from './requests';

const ADMIN_STATUSES: RequestStatus[] = [
  'FLAGGED',
  'OPEN',
  'ASSIGNED',
  'VERIFIED',
  'RESOLVED',
  'LEFT_EARLY',
];

export async function adminListCasesHandler(event: APIGatewayProxyEventV2) {
  try {
    const auth = requireAuth(event);
    requireRole(auth, 'ADMIN');

    const statusFilter = event.queryStringParameters?.status as RequestStatus | undefined;
    const statuses =
      statusFilter && ADMIN_STATUSES.includes(statusFilter)
        ? [statusFilter]
        : ADMIN_STATUSES;

    const ddb = getDdb();
    const groups = await Promise.all(
      statuses.map((st) =>
        ddb.send(
          new QueryCommand({
            TableName: tables.requests(),
            IndexName: 'GSI1',
            KeyConditionExpression: 'GSI1PK = :pk',
            ExpressionAttributeValues: { ':pk': `STATUS#${st}` },
            ScanIndexForward: false,
            Limit: 50,
          }),
        ),
      ),
    );

    const items = groups.flatMap((g) => (g.Items ?? []) as Array<RequestItem & { flagReason?: string; flaggedAt?: string }>);
    items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

    const cases = await Promise.all(
      items.map(async (item) => ({
        requestId: item.requestId,
        status: item.status,
        handoverEnabled: item.handoverEnabled,
        notes: item.notes,
        lat: item.exactLat,
        lng: item.exactLng,
        requesterFirstName: item.requesterFirstName,
        assignedVolunteerSub: item.assignedVolunteerSub,
        assignedVolunteerFirstName: item.assignedVolunteerFirstName,
        flagReason: item.flagReason,
        flaggedAt: item.flaggedAt,
        dogPhotoUrl: await createCleanReadUrl(item.dogPhotoKey),
        pickupPhotoUrl: await createCleanReadUrl(item.pickupPhotoKey),
        shelterPhotoUrl: await createCleanReadUrl(item.shelterPhotoKey),
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
      })),
    );

    const volunteersRes = await ddb.send(
      new ScanCommand({
        TableName: tables.usersPublic(),
        Limit: 100,
      }),
    );

    return json(200, {
      cases,
      volunteers: (volunteersRes.Items ?? []).map((v) => ({
        volunteerSub: v.volunteerSub,
        firstName: v.firstName,
        verified: Boolean(v.verified),
        completedCount: Number(v.completedCount ?? 0),
        matchVotes: Number(v.matchVotes ?? 0),
      })),
    });
  } catch (err) {
    return handleError(err);
  }
}

export async function adminVerifyVolunteerHandler(event: APIGatewayProxyEventV2) {
  try {
    const auth = requireAuth(event);
    requireRole(auth, 'ADMIN');

    const volunteerSub = event.pathParameters?.sub;
    if (!volunteerSub) {
      throw new HttpError(400, 'Missing volunteer sub', 'MISSING_SUB');
    }

    const body = parseJsonBody<{ verified?: boolean; firstName?: string }>(event);
    if (typeof body.verified !== 'boolean') {
      throw new HttpError(400, 'verified boolean is required', 'INVALID_INPUT');
    }

    const userPoolId = process.env.USER_POOL_ID;
    let resolvedFirstName = body.firstName?.trim().split(/\s+/)[0];

    if (userPoolId) {
      const cognito = getCognito();
      if (!resolvedFirstName) {
        const user = await cognito.send(
          new AdminGetUserCommand({
            UserPoolId: userPoolId,
            Username: volunteerSub,
          }),
        );
        const given = user.UserAttributes?.find((a) => a.Name === 'given_name')?.Value;
        resolvedFirstName = given?.trim().split(/\s+/)[0];
      }

      await cognito.send(
        new AdminUpdateUserAttributesCommand({
          UserPoolId: userPoolId,
          Username: volunteerSub,
          UserAttributes: [
            {
              Name: 'custom:verified_volunteer',
              Value: body.verified ? 'true' : 'false',
            },
          ],
        }),
      );
    }

    const now = new Date().toISOString();
    await getDdb().send(
      new UpdateCommand({
        TableName: tables.usersPublic(),
        Key: keys.volunteerProfile(volunteerSub),
        UpdateExpression:
          'SET volunteerSub = :sub, verified = :ver, updatedAt = :now, firstName = if_not_exists(firstName, :fn) ADD completedCount :zero, matchVotes :zero',
        ExpressionAttributeValues: {
          ':sub': volunteerSub,
          ':ver': body.verified,
          ':now': now,
          ':fn': resolvedFirstName || 'Volunteer',
          ':zero': 0,
        },
      }),
    );

    emitAuditLog({
      action: 'ADMIN_VERIFY_VOLUNTEER',
      actorSub: auth.sub,
      actorRole: 'ADMIN',
      details: { volunteerSub, verified: body.verified },
    });

    return json(200, {
      volunteerSub,
      verified: body.verified,
    });
  } catch (err) {
    return handleError(err);
  }
}

export async function adminResolveCaseHandler(event: APIGatewayProxyEventV2) {
  try {
    const auth = requireAuth(event);
    requireRole(auth, 'ADMIN');

    const requestId = event.pathParameters?.id;
    if (!requestId) {
      throw new HttpError(400, 'Missing request id', 'MISSING_ID');
    }

    const body = parseJsonBody<{
      resolution?: 'RESOLVED' | 'LEFT_EARLY' | 'OPEN';
      resolutionNote?: string;
    }>(event);
    const resolution = body.resolution ?? 'RESOLVED';
    if (!['RESOLVED', 'LEFT_EARLY', 'OPEN'].includes(resolution)) {
      throw new HttpError(400, 'Invalid resolution status', 'INVALID_RESOLUTION');
    }

    const ddb = getDdb();
    const existing = await ddb.send(
      new GetCommand({
        TableName: tables.requests(),
        Key: keys.request(requestId),
      }),
    );
    if (!existing.Item) {
      throw new HttpError(404, 'Case not found', 'NOT_FOUND');
    }

    const now = new Date().toISOString();
    await ddb.send(
      new UpdateCommand({
        TableName: tables.requests(),
        Key: keys.request(requestId),
        UpdateExpression:
          'SET #status = :status, GSI1PK = :gsi1, adminResolutionNote = :note, updatedAt = :now',
        ExpressionAttributeNames: { '#status': 'status' },
        ExpressionAttributeValues: {
          ':status': resolution,
          ':gsi1': `STATUS#${resolution}`,
          ':note': (body.resolutionNote ?? '').trim().slice(0, 500),
          ':now': now,
        },
      }),
    );

    if (resolution === 'RESOLVED' || resolution === 'LEFT_EARLY') {
      await setChatTtlForRequest(requestId, Math.floor(Date.now() / 1000) + 86400);
    }

    emitAuditLog({
      action: 'ADMIN_RESOLVE_CASE',
      actorSub: auth.sub,
      actorRole: 'ADMIN',
      requestId,
      details: { resolution },
    });

    return json(200, { requestId, status: resolution });
  } catch (err) {
    return handleError(err);
  }
}
