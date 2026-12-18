import { randomUUID } from 'node:crypto';
import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { GetCommand, PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { emitAuditLog } from '../lib/audit';
import { getDdb, keys, tables } from '../lib/ddb';
import { isValidCoordinates, toCoarseCoordinates } from '../lib/geo';
import { handleError, HttpError, json, parseJsonBody } from '../lib/response';
import { hasRole, requireAuth, requireRole } from '../middleware/auth';
import { assertCleanObjectExists, createCleanReadUrl } from './media';

export type RequestStatus =
  | 'OPEN'
  | 'ASSIGNED'
  | 'VERIFIED'
  | 'RESOLVED'
  | 'LEFT_EARLY'
  | 'FLAGGED';

export interface RequestItem {
  PK: string;
  SK: 'META';
  GSI1PK: string;
  GSI1SK: string;
  requestId: string;
  requesterSub: string;
  requesterFirstName: string;
  status: RequestStatus;
  handoverEnabled: boolean;
  exactLat: number;
  exactLng: number;
  coarseLat: number;
  coarseLng: number;
  notes: string;
  dogPhotoKey?: string;
  pickupPhotoKey?: string;
  shelterPhotoKey?: string;
  assignedVolunteerSub?: string;
  assignedVolunteerFirstName?: string;
  createdAt: string;
  updatedAt: string;
}

const ALL_STATUSES: RequestStatus[] = [
  'OPEN',
  'ASSIGNED',
  'VERIFIED',
  'RESOLVED',
  'LEFT_EARLY',
  'FLAGGED',
];

async function serializeRequestForCaller(
  item: RequestItem,
  callerSub: string,
  isAdmin: boolean,
  isVerifiedVolunteer: boolean,
) {
  const isOwner = item.requesterSub === callerSub;
  const isAssignedVolunteer = item.assignedVolunteerSub === callerSub;
  const canSeeExactLocation =
    isAdmin || isOwner || isAssignedVolunteer || isVerifiedVolunteer;

  const [dogPhotoUrl, pickupPhotoUrl, shelterPhotoUrl] = await Promise.all([
    createCleanReadUrl(item.dogPhotoKey),
    createCleanReadUrl(item.pickupPhotoKey),
    createCleanReadUrl(item.shelterPhotoKey),
  ]);

  return {
    requestId: item.requestId,
    status: item.status,
    handoverEnabled: item.handoverEnabled,
    notes: item.notes,
    lat: canSeeExactLocation ? item.exactLat : item.coarseLat,
    lng: canSeeExactLocation ? item.exactLng : item.coarseLng,
    isApproximate: !canSeeExactLocation,
    coarseLat: item.coarseLat,
    coarseLng: item.coarseLng,
    requesterFirstName: item.requesterFirstName,
    assignedVolunteerFirstName: item.assignedVolunteerFirstName,
    isOwner,
    isAssignedVolunteer,
    dogPhotoUrl,
    pickupPhotoUrl,
    shelterPhotoUrl,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}

export async function createRequestHandler(event: APIGatewayProxyEventV2) {
  try {
    const auth = requireAuth(event);
    const role = requireRole(auth, 'REQUESTER', 'ADMIN');

    const body = parseJsonBody<{
      lat?: number;
      lng?: number;
      handoverEnabled?: boolean;
      notes?: string;
      dogPhotoKey?: string;
    }>(event);

    if (!isValidCoordinates(body.lat, body.lng)) {
      throw new HttpError(400, 'Valid lat and lng coordinates are required', 'INVALID_COORDS');
    }
    const lat = body.lat as number;
    const lng = body.lng as number;
    const handoverEnabled = Boolean(body.handoverEnabled);
    const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : '';

    let dogPhotoKey: string | undefined;
    if (body.dogPhotoKey) {
      await assertCleanObjectExists(body.dogPhotoKey, 'request');
      dogPhotoKey = body.dogPhotoKey;
    }

    const requestId = randomUUID();
    const now = new Date().toISOString();
    const { coarseLat, coarseLng } = toCoarseCoordinates(lat, lng);

    const item: RequestItem = {
      ...keys.request(requestId),
      SK: 'META',
      GSI1PK: 'STATUS#OPEN',
      GSI1SK: now,
      requestId,
      requesterSub: auth.sub,
      requesterFirstName: auth.firstName,
      status: 'OPEN',
      handoverEnabled,
      exactLat: lat,
      exactLng: lng,
      coarseLat,
      coarseLng,
      notes,
      ...(dogPhotoKey ? { dogPhotoKey } : {}),
      createdAt: now,
      updatedAt: now,
    };

    await getDdb().send(
      new PutCommand({
        TableName: tables.requests(),
        Item: item,
        ConditionExpression: 'attribute_not_exists(PK)',
      }),
    );

    emitAuditLog({
      action: 'REQUEST_CREATED',
      actorSub: auth.sub,
      actorRole: role,
      requestId,
      details: { handoverEnabled, hasPhoto: Boolean(dogPhotoKey) },
    });

    const serialized = await serializeRequestForCaller(
      item,
      auth.sub,
      hasRole(auth, 'ADMIN'),
      auth.verifiedVolunteer,
    );
    return json(201, { request: serialized });
  } catch (err) {
    return handleError(err);
  }
}

async function queryByStatus(status: RequestStatus): Promise<RequestItem[]> {
  const res = await getDdb().send(
    new QueryCommand({
      TableName: tables.requests(),
      IndexName: 'GSI1',
      KeyConditionExpression: 'GSI1PK = :pk',
      ExpressionAttributeValues: {
        ':pk': `STATUS#${status}`,
      },
      ScanIndexForward: false,
      Limit: 100,
    }),
  );
  return (res.Items ?? []) as RequestItem[];
}

export async function listRequestsHandler(event: APIGatewayProxyEventV2) {
  try {
    const auth = requireAuth(event);
    const isAdmin = hasRole(auth, 'ADMIN');
    const isVolunteer = hasRole(auth, 'VOLUNTEER');
    const isRequester = hasRole(auth, 'REQUESTER');

    if (!isAdmin && !isVolunteer && !isRequester) {
      throw new HttpError(403, 'Forbidden: user has no recognized PawWarm role', 'FORBIDDEN');
    }

    const statusParam = event.queryStringParameters?.status as RequestStatus | undefined;
    const scopeParam = event.queryStringParameters?.scope;

    let items: RequestItem[] = [];

    if (isAdmin && scopeParam === 'admin') {
      const targetStatuses =
        statusParam && ALL_STATUSES.includes(statusParam)
          ? [statusParam]
          : ALL_STATUSES;
      const groups = await Promise.all(targetStatuses.map(queryByStatus));
      items = groups.flat();
    } else if (isVolunteer && scopeParam !== 'mine') {
      const [openItems, myAssignmentQuery] = await Promise.all([
        queryByStatus('OPEN'),
        getDdb().send(
          new QueryCommand({
            TableName: tables.assignments(),
            IndexName: 'GSI2',
            KeyConditionExpression: 'GSI2PK = :vol',
            ExpressionAttributeValues: {
              ':vol': `VOL#${auth.sub}`,
            },
            ScanIndexForward: false,
            Limit: 50,
          }),
        ),
      ]);

      const assignedIds = (myAssignmentQuery.Items ?? []).map(
        (a) => a.requestId as string,
      );
      const assignedItems = await Promise.all(
        assignedIds.map(async (id) => {
          const r = await getDdb().send(
            new GetCommand({
              TableName: tables.requests(),
              Key: keys.request(id),
            }),
          );
          return r.Item as RequestItem | undefined;
        }),
      );

      const dedup = new Map<string, RequestItem>();
      for (const item of [...openItems, ...assignedItems]) {
        if (item) dedup.set(item.requestId, item);
      }
      items = Array.from(dedup.values());
    } else {
      // Requester "my requests" view across statuses
      const groups = await Promise.all(ALL_STATUSES.map(queryByStatus));
      items = groups.flat().filter((item) => item.requesterSub === auth.sub);
    }

    items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    const serialized = await Promise.all(
      items.map((item) =>
        serializeRequestForCaller(item, auth.sub, isAdmin, auth.verifiedVolunteer),
      ),
    );

    return json(200, { requests: serialized });
  } catch (err) {
    return handleError(err);
  }
}

export async function getRequestHandler(event: APIGatewayProxyEventV2) {
  try {
    const auth = requireAuth(event);
    const requestId = event.pathParameters?.id;
    if (!requestId) {
      throw new HttpError(400, 'Missing request id', 'MISSING_ID');
    }

    const res = await getDdb().send(
      new GetCommand({
        TableName: tables.requests(),
        Key: keys.request(requestId),
      }),
    );

    const item = res.Item as RequestItem | undefined;
    if (!item) {
      throw new HttpError(404, 'Request not found', 'NOT_FOUND');
    }

    const isAdmin = hasRole(auth, 'ADMIN');
    const isOwner = item.requesterSub === auth.sub;
    const isAssigned = item.assignedVolunteerSub === auth.sub;
    const isVolunteerOpen = hasRole(auth, 'VOLUNTEER') && item.status === 'OPEN';

    if (!isAdmin && !isOwner && !isAssigned && !isVolunteerOpen) {
      throw new HttpError(403, 'Forbidden: not authorized for this case', 'FORBIDDEN');
    }

    const serialized = await serializeRequestForCaller(
      item,
      auth.sub,
      isAdmin,
      auth.verifiedVolunteer,
    );

    return json(200, { request: serialized });
  } catch (err) {
    return handleError(err);
  }
}
