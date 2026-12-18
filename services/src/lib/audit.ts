export interface AuditEvent {
  action:
    | 'REQUEST_CREATED'
    | 'CASE_ACCEPTED'
    | 'QR_ISSUED'
    | 'QR_VERIFIED'
    | 'CONSENT_UPDATED'
    | 'CASE_COMPLETED'
    | 'CASE_LEFT_EARLY'
    | 'CASE_REPORTED'
    | 'ADMIN_VERIFY_VOLUNTEER'
    | 'ADMIN_RESOLVE_CASE'
    | 'MEDIA_SANITIZED';
  actorSub: string;
  actorRole?: string;
  requestId?: string;
  details?: Record<string, unknown>;
}

export function emitAuditLog(event: AuditEvent): void {
  const payload = {
    audit: true,
    timestamp: new Date().toISOString(),
    ...event,
  };
  console.log(JSON.stringify(payload));
}
