import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { S3Client } from '@aws-sdk/client-s3';
import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';

let ddbClient = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true },
});
let s3Client = new S3Client({});
let cognitoClient = new CognitoIdentityProviderClient({});

export function getDdb(): DynamoDBDocumentClient {
  return ddbClient;
}

export function setDdbForTest(client: DynamoDBDocumentClient): void {
  ddbClient = client;
}

export function getS3(): S3Client {
  return s3Client;
}

export function setS3ForTest(client: S3Client): void {
  s3Client = client;
}

export function getCognito(): CognitoIdentityProviderClient {
  return cognitoClient;
}

export function setCognitoForTest(client: CognitoIdentityProviderClient): void {
  cognitoClient = client;
}

export const tables = {
  requests: () => process.env.REQUESTS_TABLE ?? 'PawWarmRequests',
  assignments: () => process.env.ASSIGNMENTS_TABLE ?? 'PawWarmAssignments',
  chat: () => process.env.CHAT_TABLE ?? 'PawWarmChatMessages',
  usersPublic: () => process.env.USERS_PUBLIC_TABLE ?? 'PawWarmUsersPublic',
};

export const keys = {
  request: (requestId: string) => ({ PK: `REQ#${requestId}`, SK: 'META' }),
  assignment: (requestId: string) => ({
    PK: `REQ#${requestId}`,
    SK: 'ASSIGNMENT',
  }),
  chatPk: (requestId: string) => `REQ#${requestId}`,
  chatMsg: (tsIso: string, msgId: string) => `MSG#${tsIso}#${msgId}`,
  volunteerProfile: (sub: string) => ({ PK: `VOL#${sub}`, SK: 'PROFILE' }),
};
