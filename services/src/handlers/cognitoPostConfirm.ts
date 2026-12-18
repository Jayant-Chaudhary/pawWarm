import type { PostConfirmationTriggerEvent } from 'aws-lambda';
import {
  AdminAddUserToGroupCommand,
  AdminUpdateUserAttributesCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { getCognito, getDdb, keys, tables } from '../lib/ddb';

export async function postConfirmationHandler(
  event: PostConfirmationTriggerEvent,
): Promise<PostConfirmationTriggerEvent> {
  if (event.triggerSource !== 'PostConfirmation_ConfirmSignUp') {
    return event;
  }

  const requestedRole = event.request.userAttributes['custom:requested_role'];
  const groupName = requestedRole === 'VOLUNTEER' ? 'VOLUNTEER' : 'REQUESTER';
  const firstName =
    (event.request.userAttributes.given_name ?? 'Friend').trim().split(/\s+/)[0];
  const sub = event.request.userAttributes.sub ?? event.userName;

  const cognito = getCognito();

  await Promise.all([
    cognito.send(
      new AdminAddUserToGroupCommand({
        UserPoolId: event.userPoolId,
        Username: event.userName,
        GroupName: groupName,
      }),
    ),
    cognito.send(
      new AdminUpdateUserAttributesCommand({
        UserPoolId: event.userPoolId,
        Username: event.userName,
        UserAttributes: [
          {
            Name: 'custom:verified_volunteer',
            Value: 'false',
          },
        ],
      }),
    ),
  ]);

  if (groupName === 'VOLUNTEER' && sub) {
    await getDdb().send(
      new UpdateCommand({
        TableName: tables.usersPublic(),
        Key: keys.volunteerProfile(sub),
        UpdateExpression:
          'SET volunteerSub = :sub, firstName = :fn, verified = :ver, updatedAt = :now ADD completedCount :zero, matchVotes :zero',
        ExpressionAttributeValues: {
          ':sub': sub,
          ':fn': firstName,
          ':ver': false,
          ':now': new Date().toISOString(),
          ':zero': 0,
        },
      }),
    );
  }

  return event;
}
