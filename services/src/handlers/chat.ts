import { randomUUID } from 'node:crypto';
import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { GetCommand, PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { getDdb, keys, tables } from '../lib/ddb';
import { handleError, HttpError, json, parseJsonBody } from '../lib/response';
import { hasRole, requireAuth } from '../middleware/auth';
import type { RequestItem } from './requests';

export interface ChatMessageItem {
  PK: string;
  SK: string;
  requestId: string;
  messageId: string;
  senderSub: string;
  senderFirstName: string;
  senderRole: 'REQUESTER' | 'VOLUNTEER';
  body: string;
  createdAt: string;
  expiresAt?: number;
}

const ACTIVE_CHAT_STATUSES = new Set(['ASSIGNED', 'VERIFIED']);

export async function getChatHandler(event: APIGatewayProxyEventV2) {
  try {
    const auth = requireAuth(event);
    const requestId = event.pathParameters?.id;
    if (!requestId) {
      throw new HttpError(400, 'Missing request id', 'MISSING_ID');
    }

    const ddb = getDdb();
    const reqRes = await ddb.send(
      new GetCommand({
        TableName: tables.requests(),
        Key: keys.request(requestId),
      }),
    );

    const request = reqRes.Item as RequestItem | undefined;
    if (!request) {
      throw new HttpError(404, 'Request not found', 'NOT_FOUND');
    }

    const isAdmin = hasRole(auth, 'ADMIN');
    const isOwner = request.requesterSub === auth.sub;
    const isVolunteer = request.assignedVolunteerSub === auth.sub;

    if (!isAdmin && !isOwner && !isVolunteer) {
      throw new HttpError(403, 'Forbidden: not authorized for case chat', 'FORBIDDEN');
    }

    const chatRes = await ddb.send(
      new QueryCommand({
        TableName: tables.chat(),
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
        ExpressionAttributeValues: {
          ':pk': keys.chatPk(requestId),
          ':prefix': 'MSG#',
        },
        ScanIndexForward: true,
        Limit: 200,
      }),
    );

    const messages = ((chatRes.Items ?? []) as ChatMessageItem[]).map((m) => ({
      messageId: m.messageId,
      senderFirstName: m.senderFirstName,
      senderRole: m.senderRole,
      body: m.body,
      createdAt: m.createdAt,
      isMine: m.senderSub === auth.sub,
      hasTtl: typeof m.expiresAt === 'number',
    }));

    return json(200, {
      requestId,
      status: request.status,
      isReadOnly: !ACTIVE_CHAT_STATUSES.has(request.status),
      messages,
    });
  } catch (err) {
    return handleError(err);
  }
}

export async function postChatHandler(event: APIGatewayProxyEventV2) {
  try {
    const auth = requireAuth(event);
    const requestId = event.pathParameters?.id;
    if (!requestId) {
      throw new HttpError(400, 'Missing request id', 'MISSING_ID');
    }

    const body = parseJsonBody<{ body?: string }>(event);
    const text = typeof body.body === 'string' ? body.body.trim() : '';
    if (!text || text.length > 1000) {
      throw new HttpError(
        400,
        'Message body must be between 1 and 1000 characters',
        'INVALID_MESSAGE',
      );
    }

    const ddb = getDdb();
    const reqRes = await ddb.send(
      new GetCommand({
        TableName: tables.requests(),
        Key: keys.request(requestId),
      }),
    );

    const request = reqRes.Item as RequestItem | undefined;
    if (!request) {
      throw new HttpError(404, 'Request not found', 'NOT_FOUND');
    }

    const isOwner = request.requesterSub === auth.sub;
    const isVolunteer = request.assignedVolunteerSub === auth.sub;
    if (!isOwner && !isVolunteer) {
      throw new HttpError(
        403,
        'Only the requester or assigned volunteer can send messages',
        'FORBIDDEN',
      );
    }

    if (!ACTIVE_CHAT_STATUSES.has(request.status)) {
      throw new HttpError(
        409,
        `Chat is read-only while case status is ${request.status}`,
        'CHAT_READ_ONLY',
      );
    }

    const now = new Date().toISOString();
    const messageId = randomUUID();
    const senderRole = isOwner ? 'REQUESTER' : 'VOLUNTEER';

    const item: ChatMessageItem = {
      PK: keys.chatPk(requestId),
      SK: keys.chatMsg(now, messageId),
      requestId,
      messageId,
      senderSub: auth.sub,
      senderFirstName: auth.firstName,
      senderRole,
      body: text,
      createdAt: now,
    };

    await ddb.send(
      new PutCommand({
        TableName: tables.chat(),
        Item: item,
      }),
    );

    return json(201, {
      message: {
        messageId,
        senderFirstName: auth.firstName,
        senderRole,
        body: text,
        createdAt: now,
        isMine: true,
        hasTtl: false,
      },
    });
  } catch (err) {
    return handleError(err);
  }
}
