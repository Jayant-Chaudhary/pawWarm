import { getApiUrl, getCurrentSession, isAwsConfigured } from '../auth/cognito';
import type {
  AuthSession,
  ChatMessage,
  ConsentState,
  PublicVolunteerProfile,
  RescueRequest,
} from '../types';

// ---------------------------------------------------------------------------
// Preview-mode local store (used ONLY when aws-exports.json is unconfigured)
// ---------------------------------------------------------------------------
const PREVIEW_STORE_KEY = 'pawwarm_preview_store_v1';

interface PreviewStore {
  requests: Array<
    RescueRequest & {
      requesterSub: string;
      exactLat: number;
      exactLng: number;
      qrToken?: string;
      qrExpiresAt?: number;
      qrVerifiedAt?: number | null;
      requesterPhoneConsent: boolean;
      volunteerPhoneConsent: boolean;
      requesterPhone?: string;
      volunteerPhone?: string;
    }
  >;
  chats: Record<string, Array<ChatMessage & { senderSub: string }>>;
  volunteers: PublicVolunteerProfile[];
}

function defaultPreviewStore(): PreviewStore {
  const now = new Date().toISOString();
  return {
    requests: [
      {
        requestId: 'demo-winter-101',
        requesterSub: 'preview-requester-meera',
        requesterFirstName: 'Meera',
        status: 'OPEN',
        handoverEnabled: true,
        notes: 'Shivering brown-and-white pup curled near bakery awning, wears frayed red ribbon.',
        lat: 28.6139,
        lng: 77.209,
        exactLat: 28.6139,
        exactLng: 77.209,
        coarseLat: 28.61,
        coarseLng: 77.21,
        isApproximate: false,
        isOwner: false,
        isAssignedVolunteer: false,
        requesterPhoneConsent: false,
        volunteerPhoneConsent: false,
        createdAt: now,
        updatedAt: now,
      },
      {
        requestId: 'demo-winter-102',
        requesterSub: 'preview-requester-kabir',
        requesterFirstName: 'Kabir',
        status: 'OPEN',
        handoverEnabled: false,
        notes: 'Limping older dog resting beside warm metro vent; calm and accepts biscuits.',
        lat: 28.6224,
        lng: 77.2195,
        exactLat: 28.6224,
        exactLng: 77.2195,
        coarseLat: 28.62,
        coarseLng: 77.22,
        isApproximate: false,
        isOwner: false,
        isAssignedVolunteer: false,
        requesterPhoneConsent: false,
        volunteerPhoneConsent: false,
        createdAt: now,
        updatedAt: now,
      },
    ],
    chats: {},
    volunteers: [
      {
        volunteerSub: 'preview-volunteer-rohan',
        firstName: 'Rohan',
        verified: true,
        completedCount: 14,
        matchVotes: 29,
        recentRescues: [
          {
            requestId: 'prev-r-1',
            completedAt: now,
          },
        ],
      },
      {
        volunteerSub: 'preview-volunteer-ananya',
        firstName: 'Ananya',
        verified: true,
        completedCount: 9,
        matchVotes: 18,
        recentRescues: [],
      },
    ],
  };
}

function loadStore(): PreviewStore {
  const raw = localStorage.getItem(PREVIEW_STORE_KEY);
  if (!raw) {
    const init = defaultPreviewStore();
    localStorage.setItem(PREVIEW_STORE_KEY, JSON.stringify(init));
    return init;
  }
  try {
    return JSON.parse(raw) as PreviewStore;
  } catch {
    return defaultPreviewStore();
  }
}

function saveStore(store: PreviewStore): void {
  localStorage.setItem(PREVIEW_STORE_KEY, JSON.stringify(store));
}

function projectRequest(
  item: PreviewStore['requests'][number],
  session: AuthSession | null,
): RescueRequest {
  const isAdmin = session?.groups.includes('ADMIN') ?? false;
  const isOwner = Boolean(session && item.requesterSub === session.sub);
  const isAssignedVolunteer = Boolean(
    session && item.assignedVolunteerSub === session.sub,
  );
  const canSeeExact =
    isAdmin ||
    isOwner ||
    isAssignedVolunteer ||
    Boolean(session?.verifiedVolunteer);

  return {
    requestId: item.requestId,
    status: item.status,
    handoverEnabled: item.handoverEnabled,
    notes: item.notes,
    lat: canSeeExact ? item.exactLat : item.coarseLat,
    lng: canSeeExact ? item.exactLng : item.coarseLng,
    isApproximate: !canSeeExact,
    coarseLat: item.coarseLat,
    coarseLng: item.coarseLng,
    requesterFirstName: item.requesterFirstName,
    assignedVolunteerFirstName: item.assignedVolunteerFirstName,
    assignedVolunteerSub: isAdmin ? item.assignedVolunteerSub : undefined,
    isOwner,
    isAssignedVolunteer,
    dogPhotoUrl: item.dogPhotoUrl,
    pickupPhotoUrl: item.pickupPhotoUrl,
    shelterPhotoUrl: item.shelterPhotoUrl,
    flagReason: item.flagReason,
    flaggedAt: item.flaggedAt,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}

// ---------------------------------------------------------------------------
// HTTP helper
// ---------------------------------------------------------------------------
async function apiFetch<T>(
  path: string,
  options: RequestInit & { requireAuth?: boolean } = {},
): Promise<T> {
  const session = await getCurrentSession();
  const headers = new Headers(options.headers);
  headers.set('content-type', 'application/json');

  if (options.requireAuth !== false) {
    if (!session) {
      throw new Error('Please sign in first.');
    }
    headers.set('authorization', `Bearer ${session.idToken}`);
  }

  const res = await fetch(`${getApiUrl()}${path}`, {
    ...options,
    headers,
  });

  const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

// ---------------------------------------------------------------------------
// Public API Client Functions
// ---------------------------------------------------------------------------
export async function uploadSanitizedPhoto(
  purpose: 'request' | 'pickup' | 'shelter',
  file: File,
): Promise<{ cleanKey: string; previewUrl?: string }> {
  if (!isAwsConfigured()) {
    // Strip EXIF in preview via canvas re-encode to JPEG data URL
    const bitmap = await createImageBitmap(file);
    const canvas = document.createElement('canvas');
    canvas.width = Math.min(bitmap.width, 1024);
    canvas.height = Math.round((bitmap.height / bitmap.width) * canvas.width);
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const previewUrl = canvas.toDataURL('image/jpeg', 0.82);
    return {
      cleanKey: `clean/${purpose}/preview-${crypto.randomUUID()}.jpg`,
      previewUrl,
    };
  }

  const meta = await apiFetch<{
    uploadUrl: string;
    cleanKey: string;
  }>('/media/upload-url', {
    method: 'POST',
    body: JSON.stringify({
      purpose,
      contentType: file.type || 'image/jpeg',
    }),
  });

  const putRes = await fetch(meta.uploadUrl, {
    method: 'PUT',
    headers: { 'content-type': file.type || 'image/jpeg' },
    body: file,
  });
  if (!putRes.ok) {
    throw new Error('Photo upload to S3 quarantine failed');
  }

  // Brief wait for S3 -> sanitizerLambda -> clean/ completion
  await new Promise((r) => setTimeout(r, 1500));
  return { cleanKey: meta.cleanKey };
}

export async function listRequests(params?: {
  scope?: 'mine' | 'admin';
  status?: string;
}): Promise<RescueRequest[]> {
  if (!isAwsConfigured()) {
    const session = await getCurrentSession();
    const store = loadStore();
    return store.requests
      .filter((r) => {
        if (params?.scope === 'mine') return session && r.requesterSub === session.sub;
        if (params?.scope === 'admin') {
          return !params.status || r.status === params.status;
        }
        return r.status === 'OPEN' || (session && r.assignedVolunteerSub === session.sub);
      })
      .map((r) => projectRequest(r, session));
  }

  const qs = new URLSearchParams();
  if (params?.scope) qs.set('scope', params.scope);
  if (params?.status) qs.set('status', params.status);
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  const data = await apiFetch<{ requests: RescueRequest[] }>(`/requests${suffix}`);
  return data.requests;
}

export async function createRequest(payload: {
  lat: number;
  lng: number;
  handoverEnabled: boolean;
  notes: string;
  dogPhotoKey?: string;
  dogPhotoPreviewUrl?: string;
}): Promise<RescueRequest> {
  if (!isAwsConfigured()) {
    const session = await getCurrentSession();
    if (!session) throw new Error('Sign in required');
    const store = loadStore();
    const now = new Date().toISOString();
    const coarseLat = Math.round(payload.lat * 100) / 100;
    const coarseLng = Math.round(payload.lng * 100) / 100;
    const item: PreviewStore['requests'][number] = {
      requestId: crypto.randomUUID(),
      requesterSub: session.sub,
      requesterFirstName: session.firstName,
      status: 'OPEN',
      handoverEnabled: payload.handoverEnabled,
      notes: payload.notes,
      lat: payload.lat,
      lng: payload.lng,
      exactLat: payload.lat,
      exactLng: payload.lng,
      coarseLat,
      coarseLng,
      isApproximate: false,
      isOwner: true,
      isAssignedVolunteer: false,
      dogPhotoUrl: payload.dogPhotoPreviewUrl,
      requesterPhoneConsent: false,
      volunteerPhoneConsent: false,
      createdAt: now,
      updatedAt: now,
    };
    store.requests.unshift(item);
    saveStore(store);
    return projectRequest(item, session);
  }

  const data = await apiFetch<{ request: RescueRequest }>('/requests', {
    method: 'POST',
    body: JSON.stringify({
      lat: payload.lat,
      lng: payload.lng,
      handoverEnabled: payload.handoverEnabled,
      notes: payload.notes,
      dogPhotoKey: payload.dogPhotoKey,
    }),
  });
  return data.request;
}

export async function acceptRequest(requestId: string): Promise<void> {
  if (!isAwsConfigured()) {
    const session = await getCurrentSession();
    if (!session) throw new Error('Sign in required');
    const store = loadStore();
    const req = store.requests.find((r) => r.requestId === requestId);
    if (!req) throw new Error('Request not found');
    if (req.status !== 'OPEN') throw new Error('Conflict: already accepted');
    if (req.requesterSub === session.sub) throw new Error('Cannot accept own request');
    req.status = 'ASSIGNED';
    req.assignedVolunteerSub = session.sub;
    req.assignedVolunteerFirstName = session.firstName;
    req.updatedAt = new Date().toISOString();
    saveStore(store);
    return;
  }

  await apiFetch(`/requests/${requestId}/accept`, { method: 'POST', body: '{}' });
}

export async function getChat(requestId: string): Promise<{
  messages: ChatMessage[];
  isReadOnly: boolean;
}> {
  if (!isAwsConfigured()) {
    const session = await getCurrentSession();
    const store = loadStore();
    const req = store.requests.find((r) => r.requestId === requestId);
    const msgs = (store.chats[requestId] ?? []).map((m) => ({
      ...m,
      isMine: Boolean(session && m.senderSub === session.sub),
    }));
    const active = req && (req.status === 'ASSIGNED' || req.status === 'VERIFIED');
    return { messages: msgs, isReadOnly: !active };
  }

  return apiFetch<{ messages: ChatMessage[]; isReadOnly: boolean }>(
    `/requests/${requestId}/chat`,
  );
}

export async function sendChatMessage(
  requestId: string,
  body: string,
): Promise<ChatMessage> {
  if (!isAwsConfigured()) {
    const session = await getCurrentSession();
    if (!session) throw new Error('Sign in required');
    const store = loadStore();
    const req = store.requests.find((r) => r.requestId === requestId);
    if (!req || (req.status !== 'ASSIGNED' && req.status !== 'VERIFIED')) {
      throw new Error('Chat is read-only');
    }
    const msg = {
      messageId: crypto.randomUUID(),
      senderSub: session.sub,
      senderFirstName: session.firstName,
      senderRole: (req.requesterSub === session.sub
        ? 'REQUESTER'
        : 'VOLUNTEER') as 'REQUESTER' | 'VOLUNTEER',
      body,
      createdAt: new Date().toISOString(),
      isMine: true,
      hasTtl: false,
    };
    store.chats[requestId] = [...(store.chats[requestId] ?? []), msg];
    saveStore(store);
    return msg;
  }

  const data = await apiFetch<{ message: ChatMessage }>(
    `/requests/${requestId}/chat`,
    {
      method: 'POST',
      body: JSON.stringify({ body }),
    },
  );
  return data.message;
}

export async function issueQr(
  requestId: string,
): Promise<{ token: string; expiresAt: number }> {
  if (!isAwsConfigured()) {
    const store = loadStore();
    const req = store.requests.find((r) => r.requestId === requestId);
    if (!req) throw new Error('Request not found');
    const token = crypto.randomUUID().replace(/-/g, '');
    req.qrToken = token;
    req.qrExpiresAt = Math.floor(Date.now() / 1000) + 300;
    saveStore(store);
    return { token, expiresAt: req.qrExpiresAt };
  }

  return apiFetch<{ token: string; expiresAt: number }>(
    `/requests/${requestId}/qr/issue`,
    { method: 'POST', body: '{}' },
  );
}

export async function verifyQr(requestId: string, token: string): Promise<void> {
  if (!isAwsConfigured()) {
    const store = loadStore();
    const req = store.requests.find((r) => r.requestId === requestId);
    if (!req) throw new Error('Request not found');
    if (!req.qrToken || req.qrToken !== token.trim() || req.qrVerifiedAt) {
      throw new Error('QR code invalid, expired, or already used');
    }
    req.qrVerifiedAt = Math.floor(Date.now() / 1000);
    req.qrToken = undefined;
    req.status = 'VERIFIED';
    req.updatedAt = new Date().toISOString();
    saveStore(store);
    return;
  }

  await apiFetch(`/requests/${requestId}/qr/verify`, {
    method: 'POST',
    body: JSON.stringify({ token }),
  });
}

export async function getConsent(requestId: string): Promise<ConsentState> {
  if (!isAwsConfigured()) {
    const session = await getCurrentSession();
    const store = loadStore();
    const req = store.requests.find((r) => r.requestId === requestId);
    if (!req || !session) throw new Error('Assignment not found');
    const isReq = req.requesterSub === session.sub;
    const qrSatisfied = !req.handoverEnabled || Boolean(req.qrVerifiedAt);
    const counterpartyConsent = isReq
      ? req.volunteerPhoneConsent
      : req.requesterPhoneConsent;
    const counterpartyRaw = isReq ? req.volunteerPhone : req.requesterPhone;

    return {
      requestId,
      handoverEnabled: req.handoverEnabled,
      qrVerifiedAt: req.qrVerifiedAt ?? null,
      unlocked: qrSatisfied,
      myConsent: isReq ? req.requesterPhoneConsent : req.volunteerPhoneConsent,
      counterpartyConsent,
      counterpartyPhone:
        qrSatisfied && counterpartyConsent && counterpartyRaw ? counterpartyRaw : null,
    };
  }

  return apiFetch<ConsentState>(`/requests/${requestId}/consent`);
}

export async function updateConsent(
  requestId: string,
  sharePhone: boolean,
  phoneNumber?: string,
): Promise<ConsentState> {
  if (!isAwsConfigured()) {
    const session = await getCurrentSession();
    const store = loadStore();
    const req = store.requests.find((r) => r.requestId === requestId);
    if (!req || !session) throw new Error('Assignment not found');
    if (req.handoverEnabled && !req.qrVerifiedAt) {
      throw new Error('QR verification required before phone sharing');
    }
    const isReq = req.requesterSub === session.sub;
    if (isReq) {
      req.requesterPhoneConsent = sharePhone;
      if (phoneNumber) req.requesterPhone = phoneNumber;
    } else {
      req.volunteerPhoneConsent = sharePhone;
      if (phoneNumber) req.volunteerPhone = phoneNumber;
    }
    saveStore(store);
    return getConsent(requestId);
  }

  return apiFetch<ConsentState>(`/requests/${requestId}/consent`, {
    method: 'POST',
    body: JSON.stringify({ sharePhone, phoneNumber }),
  });
}

export async function completeCase(
  requestId: string,
  payload: {
    pickupPhotoKey: string;
    shelterPhotoKey: string;
    pickupPreviewUrl?: string;
    shelterPreviewUrl?: string;
  },
): Promise<void> {
  if (!isAwsConfigured()) {
    const session = await getCurrentSession();
    const store = loadStore();
    const req = store.requests.find((r) => r.requestId === requestId);
    if (!req || !session) throw new Error('Request not found');
    if (req.handoverEnabled && !req.qrVerifiedAt) {
      throw new Error('Verify QR handover before completing');
    }
    const now = new Date().toISOString();
    req.status = 'RESOLVED';
    req.pickupPhotoUrl = payload.pickupPreviewUrl;
    req.shelterPhotoUrl = payload.shelterPreviewUrl;
    req.updatedAt = now;
    store.chats[requestId] = (store.chats[requestId] ?? []).map((m) => ({
      ...m,
      hasTtl: true,
    }));

    const vol = store.volunteers.find((v) => v.volunteerSub === session.sub);
    if (vol) {
      vol.completedCount += 1;
      vol.recentRescues.unshift({
        requestId,
        completedAt: now,
        shelterPhotoUrl: payload.shelterPreviewUrl,
      });
    } else {
      store.volunteers.unshift({
        volunteerSub: session.sub,
        firstName: session.firstName,
        verified: session.verifiedVolunteer,
        completedCount: 1,
        matchVotes: 0,
        recentRescues: [
          {
            requestId,
            completedAt: now,
            shelterPhotoUrl: payload.shelterPreviewUrl,
          },
        ],
      });
    }
    saveStore(store);
    return;
  }

  await apiFetch(`/requests/${requestId}/complete`, {
    method: 'POST',
    body: JSON.stringify({
      pickupPhotoKey: payload.pickupPhotoKey,
      shelterPhotoKey: payload.shelterPhotoKey,
    }),
  });
}

export async function leaveEarly(requestId: string): Promise<void> {
  if (!isAwsConfigured()) {
    const store = loadStore();
    const req = store.requests.find((r) => r.requestId === requestId);
    if (!req) throw new Error('Request not found');
    req.status = 'LEFT_EARLY';
    req.updatedAt = new Date().toISOString();
    store.chats[requestId] = (store.chats[requestId] ?? []).map((m) => ({
      ...m,
      hasTtl: true,
    }));
    saveStore(store);
    return;
  }

  await apiFetch(`/requests/${requestId}/leave`, { method: 'POST', body: '{}' });
}

export async function reportCase(
  requestId: string,
  reason: string,
): Promise<void> {
  if (!isAwsConfigured()) {
    const store = loadStore();
    const req = store.requests.find((r) => r.requestId === requestId);
    if (!req) throw new Error('Request not found');
    req.status = 'FLAGGED';
    req.flagReason = reason;
    req.flaggedAt = new Date().toISOString();
    req.updatedAt = req.flaggedAt;
    store.chats[requestId] = (store.chats[requestId] ?? []).map((m) => ({
      ...m,
      hasTtl: false,
    }));
    saveStore(store);
    return;
  }

  await apiFetch(`/requests/${requestId}/report`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  });
}

export async function adminFetchDashboard(): Promise<{
  cases: RescueRequest[];
  volunteers: Array<{
    volunteerSub: string;
    firstName: string;
    verified: boolean;
    completedCount: number;
    matchVotes: number;
  }>;
}> {
  if (!isAwsConfigured()) {
    const session = await getCurrentSession();
    const store = loadStore();
    return {
      cases: store.requests.map((r) => projectRequest(r, session)),
      volunteers: store.volunteers.map((v) => ({
        volunteerSub: v.volunteerSub,
        firstName: v.firstName,
        verified: v.verified,
        completedCount: v.completedCount,
        matchVotes: v.matchVotes,
      })),
    };
  }

  return apiFetch('/admin/cases');
}

export async function adminVerifyVolunteer(
  sub: string,
  verified: boolean,
): Promise<void> {
  if (!isAwsConfigured()) {
    const store = loadStore();
    const v = store.volunteers.find((item) => item.volunteerSub === sub);
    if (v) v.verified = verified;
    saveStore(store);
    return;
  }

  await apiFetch(`/admin/volunteers/${sub}/verify`, {
    method: 'POST',
    body: JSON.stringify({ verified }),
  });
}

export async function adminResolveCase(
  requestId: string,
  resolution: 'RESOLVED' | 'LEFT_EARLY' | 'OPEN',
  resolutionNote: string,
): Promise<void> {
  if (!isAwsConfigured()) {
    const store = loadStore();
    const req = store.requests.find((r) => r.requestId === requestId);
    if (req) {
      req.status = resolution;
      req.updatedAt = new Date().toISOString();
      saveStore(store);
    }
    return;
  }

  await apiFetch(`/admin/cases/${requestId}/resolve`, {
    method: 'POST',
    body: JSON.stringify({ resolution, resolutionNote }),
  });
}

export async function listPublicVolunteers(): Promise<PublicVolunteerProfile[]> {
  if (!isAwsConfigured()) {
    return loadStore().volunteers;
  }
  const data = await apiFetch<{ volunteers: PublicVolunteerProfile[] }>(
    '/volunteers',
    { requireAuth: false },
  );
  return data.volunteers;
}

export async function getPublicVolunteer(
  sub: string,
): Promise<PublicVolunteerProfile> {
  if (!isAwsConfigured()) {
    const v = loadStore().volunteers.find((item) => item.volunteerSub === sub);
    if (!v) throw new Error('Volunteer profile not found');
    return v;
  }
  const data = await apiFetch<{ volunteer: PublicVolunteerProfile }>(
    `/volunteers/${sub}`,
    { requireAuth: false },
  );
  return data.volunteer;
}

export async function voteVolunteer(sub: string): Promise<number> {
  if (!isAwsConfigured()) {
    const store = loadStore();
    const v = store.volunteers.find((item) => item.volunteerSub === sub);
    if (!v) throw new Error('Volunteer profile not found');
    v.matchVotes += 1;
    saveStore(store);
    return v.matchVotes;
  }
  const data = await apiFetch<{ matchVotes: number }>(
    `/volunteers/${sub}/vote`,
    {
      method: 'POST',
      body: '{}',
      requireAuth: false,
    },
  );
  return data.matchVotes;
}
