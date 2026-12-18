export type UserRole = 'REQUESTER' | 'VOLUNTEER' | 'ADMIN';

export type RequestStatus =
  | 'OPEN'
  | 'ASSIGNED'
  | 'VERIFIED'
  | 'RESOLVED'
  | 'LEFT_EARLY'
  | 'FLAGGED';

export interface AuthSession {
  sub: string;
  firstName: string;
  email: string;
  groups: UserRole[];
  verifiedVolunteer: boolean;
  idToken: string;
  isPreviewMode: boolean;
}

export interface RescueRequest {
  requestId: string;
  status: RequestStatus;
  handoverEnabled: boolean;
  notes: string;
  lat: number;
  lng: number;
  isApproximate: boolean;
  coarseLat: number;
  coarseLng: number;
  requesterFirstName: string;
  assignedVolunteerFirstName?: string;
  assignedVolunteerSub?: string;
  isOwner: boolean;
  isAssignedVolunteer: boolean;
  dogPhotoUrl?: string;
  pickupPhotoUrl?: string;
  shelterPhotoUrl?: string;
  flagReason?: string;
  flaggedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessage {
  messageId: string;
  senderFirstName: string;
  senderRole: 'REQUESTER' | 'VOLUNTEER';
  body: string;
  createdAt: string;
  isMine: boolean;
  hasTtl: boolean;
}

export interface ConsentState {
  requestId: string;
  handoverEnabled: boolean;
  qrVerifiedAt: number | null;
  unlocked: boolean;
  myConsent: boolean;
  counterpartyConsent: boolean;
  counterpartyPhone: string | null;
}

export interface PublicVolunteerProfile {
  volunteerSub: string;
  firstName: string;
  verified: boolean;
  completedCount: number;
  matchVotes: number;
  recentRescues: Array<{
    requestId: string;
    completedAt: string;
    shelterPhotoUrl?: string;
  }>;
}
