import {
  AuthenticationDetails,
  CognitoUser,
  CognitoUserAttribute,
  CognitoUserPool,
  type CognitoUserSession,
} from 'amazon-cognito-identity-js';
import awsExports from '../aws-exports.json';
import type { AuthSession, UserRole } from '../types';

interface StackExports {
  Region?: string;
  UserPoolId?: string;
  UserPoolClientId?: string;
  ApiUrl?: string;
  MediaBucketName?: string;
}

const stackConfig: StackExports =
  (awsExports as { PawWarmStack?: StackExports }).PawWarmStack ?? {};

export function isAwsConfigured(): boolean {
  return Boolean(
    stackConfig.UserPoolId &&
      stackConfig.UserPoolClientId &&
      stackConfig.ApiUrl,
  );
}

export function getApiUrl(): string {
  return (stackConfig.ApiUrl ?? '').replace(/\/+$/, '');
}

function getPool(): CognitoUserPool {
  return new CognitoUserPool({
    UserPoolId: stackConfig.UserPoolId!,
    ClientId: stackConfig.UserPoolClientId!,
  });
}

function parseSession(session: CognitoUserSession, emailFallback: string): AuthSession {
  const idToken = session.getIdToken().getJwtToken();
  const payload = session.getIdToken().decodePayload() as Record<string, unknown>;
  const rawGroups = payload['cognito:groups'];
  const groups: UserRole[] = Array.isArray(rawGroups)
    ? (rawGroups as UserRole[])
    : [];
  const rawFirst =
    typeof payload.given_name === 'string' && payload.given_name.trim()
      ? payload.given_name.trim().split(/\s+/)[0]
      : 'Friend';

  return {
    sub: String(payload.sub ?? ''),
    firstName: rawFirst,
    email: String(payload.email ?? emailFallback),
    groups,
    verifiedVolunteer: payload['custom:verified_volunteer'] === 'true',
    idToken,
    isPreviewMode: false,
  };
}

const PREVIEW_SESSION_KEY = 'pawwarm_preview_session';

export function signInPreview(role: UserRole, firstName: string, verified = true): AuthSession {
  const cleanFirst = firstName.trim().split(/\s+/)[0] || 'Asha';
  const session: AuthSession = {
    sub: `preview-${role.toLowerCase()}-${cleanFirst.toLowerCase()}`,
    firstName: cleanFirst,
    email: `${cleanFirst.toLowerCase()}@preview.pawwarm`,
    groups: [role],
    verifiedVolunteer: role === 'VOLUNTEER' ? verified : false,
    idToken: `preview-token-${role}`,
    isPreviewMode: true,
  };
  localStorage.setItem(PREVIEW_SESSION_KEY, JSON.stringify(session));
  return session;
}

export async function getCurrentSession(): Promise<AuthSession | null> {
  if (!isAwsConfigured()) {
    const raw = localStorage.getItem(PREVIEW_SESSION_KEY);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as AuthSession;
    } catch {
      return null;
    }
  }

  const user = getPool().getCurrentUser();
  if (!user) return null;

  return new Promise((resolve) => {
    user.getSession((err: Error | null, session: CognitoUserSession | null) => {
      if (err || !session || !session.isValid()) {
        resolve(null);
        return;
      }
      resolve(parseSession(session, user.getUsername()));
    });
  });
}

export async function signInWithCognito(
  email: string,
  password: string,
): Promise<AuthSession> {
  if (!isAwsConfigured()) {
    throw new Error('AWS stack not yet deployed; use Preview Role sign-in below.');
  }

  const user = new CognitoUser({
    Username: email.trim().toLowerCase(),
    Pool: getPool(),
  });
  const details = new AuthenticationDetails({
    Username: email.trim().toLowerCase(),
    Password: password,
  });

  return new Promise((resolve, reject) => {
    user.authenticateUser(details, {
      onSuccess: (session) => resolve(parseSession(session, email)),
      onFailure: (err) => reject(err),
    });
  });
}

export async function signUpWithCognito(params: {
  email: string;
  password: string;
  firstName: string;
  role: 'REQUESTER' | 'VOLUNTEER';
}): Promise<void> {
  if (!isAwsConfigured()) {
    throw new Error('AWS stack not yet deployed; use Preview Role sign-in below.');
  }

  const first = params.firstName.trim().split(/\s+/)[0];
  const attrs = [
    new CognitoUserAttribute({ Name: 'email', Value: params.email.trim().toLowerCase() }),
    new CognitoUserAttribute({ Name: 'given_name', Value: first }),
    new CognitoUserAttribute({ Name: 'custom:requested_role', Value: params.role }),
  ];

  return new Promise((resolve, reject) => {
    getPool().signUp(
      params.email.trim().toLowerCase(),
      params.password,
      attrs,
      [],
      (err) => {
        if (err) {
          reject(err);
          return;
        }
        resolve();
      },
    );
  });
}

export async function confirmSignUpWithCognito(
  email: string,
  code: string,
): Promise<void> {
  const user = new CognitoUser({
    Username: email.trim().toLowerCase(),
    Pool: getPool(),
  });
  return new Promise((resolve, reject) => {
    user.confirmRegistration(code.trim(), true, (err) => {
      if (err) {
        reject(err);
        return;
      }
      resolve();
    });
  });
}

export function signOutCurrentUser(): void {
  localStorage.removeItem(PREVIEW_SESSION_KEY);
  if (isAwsConfigured()) {
    const user = getPool().getCurrentUser();
    user?.signOut();
  }
}
