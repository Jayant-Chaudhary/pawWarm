import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { GetCommand, ScanCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { getDdb, keys, tables } from '../lib/ddb';
import { handleError, HttpError, json } from '../lib/response';
import { createCleanReadUrl } from './media';

interface PublicVolunteerRecord {
  volunteerSub: string;
  firstName: string;
  verified?: boolean;
  completedCount?: number;
  matchVotes?: number;
  recentRescues?: Array<{
    requestId: string;
    shelterPhotoKey?: string;
    completedAt: string;
  }>;
}

async function serializePublicVolunteer(v: PublicVolunteerRecord) {
  const rescues = await Promise.all(
    (v.recentRescues ?? []).map(async (r) => ({
      requestId: r.requestId,
      completedAt: r.completedAt,
      shelterPhotoUrl: await createCleanReadUrl(r.shelterPhotoKey),
    })),
  );

  return {
    volunteerSub: v.volunteerSub,
    firstName: v.firstName,
    verified: Boolean(v.verified),
    completedCount: Number(v.completedCount ?? 0),
    matchVotes: Number(v.matchVotes ?? 0),
    recentRescues: rescues,
  };
}

export async function listPublicVolunteersHandler() {
  try {
    const res = await getDdb().send(
      new ScanCommand({
        TableName: tables.usersPublic(),
        Limit: 100,
      }),
    );

    const items = (res.Items ?? []) as PublicVolunteerRecord[];
    items.sort((a, b) => Number(b.completedCount ?? 0) - Number(a.completedCount ?? 0));

    const volunteers = await Promise.all(items.map(serializePublicVolunteer));
    return json(200, { volunteers });
  } catch (err) {
    return handleError(err);
  }
}

export async function getPublicVolunteerHandler(event: APIGatewayProxyEventV2) {
  try {
    const sub = event.pathParameters?.sub;
    if (!sub) {
      throw new HttpError(400, 'Missing volunteer id', 'MISSING_SUB');
    }

    const res = await getDdb().send(
      new GetCommand({
        TableName: tables.usersPublic(),
        Key: keys.volunteerProfile(sub),
      }),
    );

    const item = res.Item as PublicVolunteerRecord | undefined;
    if (!item) {
      throw new HttpError(404, 'Volunteer profile not found', 'NOT_FOUND');
    }

    return json(200, { volunteer: await serializePublicVolunteer(item) });
  } catch (err) {
    return handleError(err);
  }
}

export async function voteVolunteerHandler(event: APIGatewayProxyEventV2) {
  try {
    const sub = event.pathParameters?.sub;
    if (!sub) {
      throw new HttpError(400, 'Missing volunteer id', 'MISSING_SUB');
    }

    const res = await getDdb().send(
      new UpdateCommand({
        TableName: tables.usersPublic(),
        Key: keys.volunteerProfile(sub),
        ConditionExpression: 'attribute_exists(PK)',
        UpdateExpression: 'ADD matchVotes :one',
        ExpressionAttributeValues: { ':one': 1 },
        ReturnValues: 'ALL_NEW',
      }),
    );

    const item = res.Attributes as PublicVolunteerRecord;
    return json(200, {
      volunteerSub: item.volunteerSub,
      matchVotes: Number(item.matchVotes ?? 0),
    });
  } catch (err: unknown) {
    if ((err as { name?: string })?.name === 'ConditionalCheckFailedException') {
      return json(404, { error: 'Volunteer profile not found' });
    }
    return handleError(err);
  }
}
