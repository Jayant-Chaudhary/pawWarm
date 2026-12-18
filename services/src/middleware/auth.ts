import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { HttpError } from '../lib/response';

export type UserRole = 'REQUESTER' | 'VOLUNTEER' | 'ADMIN';

export interface AuthContext {
  sub: string;
  firstName: string;
  groups: UserRole[];
  verifiedVolunteer: boolean;
}

type JwtClaims = Record<string, unknown>;

function extractClaims(event: APIGatewayProxyEventV2): JwtClaims | undefined {
  const authorizer = (
    event.requestContext as unknown as {
      authorizer?: { jwt?: { claims?: JwtClaims } };
    }
  )?.authorizer;
  return authorizer?.jwt?.claims;
}

export function parseGroupsClaim(raw: unknown): UserRole[] {
  const valid = new Set<UserRole>(['REQUESTER', 'VOLUNTEER', 'ADMIN']);
  let tokens: string[] = [];

  if (Array.isArray(raw)) {
    tokens = raw.map((item) => String(item).trim());
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      tokens = trimmed
        .slice(1, -1)
        .split(/[\s,]+/)
        .map((s) => s.replace(/^["']|["']$/g, '').trim());
    } else if (trimmed.length > 0) {
      tokens = trimmed.split(/[\s,]+/).map((s) => s.trim());
    }
  }

  return tokens.filter((t): t is UserRole => valid.has(t as UserRole));
}

/**
 * Extracts caller identity (`sub`), first name (`given_name`), and Cognito
 * groups strictly from verified API Gateway HTTP API JWT claims.
 */
export function requireAuth(event: APIGatewayProxyEventV2): AuthContext {
  const claims = extractClaims(event);
  if (!claims || typeof claims.sub !== 'string' || !claims.sub.trim()) {
    throw new HttpError(401, 'Unauthorized: missing verified JWT claims', 'UNAUTHORIZED');
  }

  const rawGivenName =
    typeof claims.given_name === 'string' && claims.given_name.trim()
      ? claims.given_name.trim()
      : 'Friend';
  // Enforce first-name-only display even if someone entered spaces in given_name
  const firstName = rawGivenName.split(/\s+/)[0];

  const groups = parseGroupsClaim(claims['cognito:groups']);
  const verifiedVolunteer =
    claims['custom:verified_volunteer'] === 'true' ||
    claims['custom:verified_volunteer'] === true;

  return {
    sub: claims.sub,
    firstName,
    groups,
    verifiedVolunteer,
  };
}

export function requireRole(
  ctx: AuthContext,
  ...allowed: UserRole[]
): UserRole {
  const match = allowed.find((role) => ctx.groups.includes(role));
  if (!match) {
    throw new HttpError(
      403,
      `Forbidden: requires one of [${allowed.join(', ')}]`,
      'FORBIDDEN',
    );
  }
  return match;
}

export function hasRole(ctx: AuthContext, role: UserRole): boolean {
  return ctx.groups.includes(role);
}
