import { useEffect, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  MapPin,
  QrCode,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import {
  acceptRequest,
  completeCase,
  leaveEarly,
  listRequests,
  uploadSanitizedPhoto,
  verifyQr,
} from '../api/client';
import { ChatDrawer } from '../components/ChatDrawer';
import { PinPickerMap } from '../components/PinPickerMap';
import { QrModal } from '../components/QrModal';
import type { AuthSession, RescueRequest } from '../types';

interface VolunteerDashboardProps {
  session: AuthSession | null;
}

export function VolunteerDashboard({ session }: VolunteerDashboardProps) {
  const [cases, setCases] = useState<RescueRequest[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [scanOpen, setScanOpen] = useState(false);
  const [pickupMedia, setPickupMedia] = useState<{ key: string; url?: string } | null>(null);
  const [shelterMedia, setShelterMedia] = useState<{ key: string; url?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadCases = async () => {
    try {
      const data = await listRequests();
      setCases(data);
      if (!selectedId && data[0]) {
        setSelectedId(data[0].requestId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load cases');
    }
  };

  useEffect(() => {
    loadCases();
  }, []);

  const selected = cases.find((c) => c.requestId === selectedId) ?? cases[0] ?? null;

  const handleAccept = async () => {
    if (!selected) return;
    setBusy(true);
    setError(null);
    try {
      await acceptRequest(selected.requestId);
      await loadCases();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not accept case');
    } finally {
      setBusy(false);
    }
  };

  const handleQrVerify = async (token: string) => {
    if (!selected) return;
    await verifyQr(selected.requestId, token);
    setScanOpen(false);
    await loadCases();
  };

  const handlePhotoUpload = async (
    purpose: 'pickup' | 'shelter',
    file: File,
  ) => {
    setBusy(true);
    setError(null);
    try {
      const res = await uploadSanitizedPhoto(purpose, file);
      if (purpose === 'pickup') {
        setPickupMedia({ key: res.cleanKey, url: res.previewUrl });
      } else {
        setShelterMedia({ key: res.cleanKey, url: res.previewUrl });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setBusy(false);
    }
  };

  const handleComplete = async () => {
    if (!selected || !pickupMedia || !shelterMedia) {
      setError('Upload both pickup and shelter arrival photos first.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await completeCase(selected.requestId, {
        pickupPhotoKey: pickupMedia.key,
        shelterPhotoKey: shelterMedia.key,
        pickupPreviewUrl: pickupMedia.url,
        shelterPreviewUrl: shelterMedia.url,
      });
      setPickupMedia(null);
      setShelterMedia(null);
      await loadCases();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Completion failed');
    } finally {
      setBusy(false);
    }
  };

  const canComplete =
    selected &&
    selected.isAssignedVolunteer &&
    (selected.status === 'VERIFIED' ||
      (selected.status === 'ASSIGNED' && !selected.handoverEnabled));

  return (
    <main className="mx-auto max-w-7xl px-4 py-5 pb-24 sm:px-6 lg:pb-8">
      <div className="grid gap-6 lg:grid-cols-[1.15fr_1fr] lg:items-start">
        {/* Map */}
        <div className="space-y-3 lg:sticky lg:top-20">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h1 className="text-lg font-semibold text-[#2B211B]">
              Winter Rescue Cases
            </h1>
            {session?.verifiedVolunteer ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#3B6E5C]/15 px-3 py-1 text-xs font-medium text-[#3B6E5C]">
                <ShieldCheck className="h-3.5 w-3.5" />
                Verified Volunteer
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#C86D3B]/15 px-3 py-1 text-xs font-medium text-[#C86D3B]">
                <ShieldAlert className="h-3.5 w-3.5" />
                Coarse pins until verified or assigned
              </span>
            )}
          </div>

          <PinPickerMap
            center={
              selected
                ? { lat: selected.lat, lng: selected.lng }
                : { lat: 28.6139, lng: 77.209 }
            }
            pins={cases.map((c) => ({
              id: c.requestId,
              lat: c.lat,
              lng: c.lng,
              label: c.requesterFirstName,
              isApproximate: c.isApproximate,
              isSelected: c.requestId === selected?.requestId,
              status: c.status,
            }))}
            onSelectPin={(id) => setSelectedId(id)}
          />
        </div>

        {/* Case Drawer */}
        <div className="space-y-4">
          <div className="space-y-2 rounded-2xl border border-[#E8DFD3] bg-[#FFFDF9] p-4">
            <h2 className="text-sm font-semibold text-[#2B211B]">
              Nearby &amp; Assigned Cases ({cases.length})
            </h2>
            {cases.length === 0 ? (
              <p className="text-sm text-[#6B5B51]">No open cases right now.</p>
            ) : (
              <div className="space-y-2">
                {cases.map((c) => (
                  <button
                    key={c.requestId}
                    type="button"
                    onClick={() => setSelectedId(c.requestId)}
                    className={`flex min-h-11 w-full items-center justify-between rounded-xl border px-3.5 py-2.5 text-left ${
                      selected?.requestId === c.requestId
                        ? 'border-[#C86D3B] bg-[#FAF6F0]'
                        : 'border-[#E8DFD3] bg-[#FFFDF9]'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-[#2B211B]">
                        {c.notes}
                      </p>
                      <p className="mt-0.5 flex items-center gap-1 text-xs text-[#6B5B51]">
                        <MapPin className="h-3 w-3" />
                        {c.isApproximate ? 'Approximate zone' : 'Exact pin'} ·{' '}
                        {c.requesterFirstName}
                      </p>
                    </div>
                    <span className="ml-2 shrink-0 rounded-full bg-[#FAF6F0] px-2.5 py-0.5 text-xs font-medium text-[#2B211B]">
                      {c.status}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {selected && (
            <div className="space-y-4 rounded-2xl border border-[#E8DFD3] bg-[#FFFDF9] p-5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-xs text-[#6B5B51]">
                    Reported by {selected.requesterFirstName}
                  </p>
                  <p className="mt-1 text-sm text-[#2B211B]">{selected.notes}</p>
                </div>
                <span className="rounded-full bg-[#FAF6F0] px-2.5 py-1 text-xs font-medium text-[#2B211B]">
                  {selected.handoverEnabled ? 'QR handover' : 'Direct rescue'}
                </span>
              </div>

              {selected.dogPhotoUrl && (
                <img
                  src={selected.dogPhotoUrl}
                  alt="Reported dog (EXIF stripped)"
                  className="h-44 w-full rounded-xl border border-[#E8DFD3] object-cover"
                />
              )}

              {error && <p className="text-xs text-[#B5473A]">{error}</p>}

              {selected.status === 'OPEN' && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleAccept}
                  className="hidden min-h-11 w-full items-center justify-center rounded-xl bg-[#C86D3B] px-4 text-sm font-medium text-[#FFFDF9] disabled:opacity-50 lg:inline-flex"
                >
                  {busy ? 'Accepting...' : 'Accept Case'}
                </button>
              )}

              {selected.isAssignedVolunteer &&
                selected.handoverEnabled &&
                selected.status === 'ASSIGNED' && (
                  <button
                    type="button"
                    onClick={() => setScanOpen(true)}
                    className="hidden min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#3B6E5C] px-4 text-sm font-medium text-[#FFFDF9] lg:inline-flex"
                  >
                    <QrCode className="h-4 w-4" />
                    Scan Requester QR Code
                  </button>
                )}

              {canComplete && (
                <div className="space-y-3 rounded-xl border border-[#E8DFD3] bg-[#FAF6F0] p-3.5">
                  <p className="text-xs font-semibold text-[#2B211B]">
                    Upload Pickup &amp; Shelter Arrival Proof
                  </p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <label className="flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[#E8DFD3] bg-[#FFFDF9] px-3 text-xs font-medium text-[#2B211B]">
                      <Camera className="h-3.5 w-3.5 text-[#C86D3B]" />
                      {pickupMedia ? 'Pickup ready' : 'Pickup photo'}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handlePhotoUpload('pickup', f);
                        }}
                        className="hidden"
                      />
                    </label>
                    <label className="flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[#E8DFD3] bg-[#FFFDF9] px-3 text-xs font-medium text-[#2B211B]">
                      <Camera className="h-3.5 w-3.5 text-[#3B6E5C]" />
                      {shelterMedia ? 'Shelter ready' : 'Shelter arrival photo'}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handlePhotoUpload('shelter', f);
                        }}
                        className="hidden"
                      />
                    </label>
                  </div>
                  <button
                    type="button"
                    disabled={busy || !pickupMedia || !shelterMedia}
                    onClick={handleComplete}
                    className="hidden min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#3B6E5C] px-4 text-sm font-medium text-[#FFFDF9] disabled:opacity-50 lg:inline-flex"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    Complete Rescue &amp; Start 24h TTL
                  </button>
                </div>
              )}

              {selected.isAssignedVolunteer &&
                (selected.status === 'ASSIGNED' || selected.status === 'VERIFIED') && (
                  <button
                    type="button"
                    onClick={async () => {
                      await leaveEarly(selected.requestId);
                      await loadCases();
                    }}
                    className="min-h-11 w-full rounded-xl border border-[#E8DFD3] bg-[#FAF6F0] px-4 text-xs font-medium text-[#6B5B51]"
                  >
                    Leave Case Early (24h chat expiry)
                  </button>
                )}
            </div>
          )}

          {selected && selected.isAssignedVolunteer && selected.status !== 'OPEN' && (
            <ChatDrawer rescue={selected} onCaseUpdated={loadCases} />
          )}
        </div>
      </div>

      {/* Sticky mobile (< lg) bottom primary action bar */}
      {selected && (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-[#E8DFD3] bg-[#FFFDF9]/95 p-3 backdrop-blur-sm lg:hidden">
          {selected.status === 'OPEN' ? (
            <button
              type="button"
              disabled={busy}
              onClick={handleAccept}
              className="min-h-11 w-full rounded-xl bg-[#C86D3B] px-4 text-sm font-medium text-[#FFFDF9]"
            >
              {busy ? 'Accepting...' : 'Accept Case'}
            </button>
          ) : selected.isAssignedVolunteer &&
            selected.handoverEnabled &&
            selected.status === 'ASSIGNED' ? (
            <button
              type="button"
              onClick={() => setScanOpen(true)}
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#3B6E5C] px-4 text-sm font-medium text-[#FFFDF9]"
            >
              <QrCode className="h-4 w-4" />
              Scan QR
            </button>
          ) : canComplete ? (
            <button
              type="button"
              disabled={busy || !pickupMedia || !shelterMedia}
              onClick={handleComplete}
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#3B6E5C] px-4 text-sm font-medium text-[#FFFDF9] disabled:opacity-50"
            >
              <CheckCircle2 className="h-4 w-4" />
              Complete Rescue
            </button>
          ) : null}
        </div>
      )}

      {scanOpen && (
        <QrModal
          mode="scan"
          onVerifyToken={handleQrVerify}
          onClose={() => setScanOpen(false)}
        />
      )}
    </main>
  );
}
