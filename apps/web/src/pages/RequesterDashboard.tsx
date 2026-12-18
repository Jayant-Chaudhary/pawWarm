import { useEffect, useState } from 'react';
import { Camera, CheckCircle2, QrCode, Shield, UploadCloud } from 'lucide-react';
import {
  createRequest,
  issueQr,
  leaveEarly,
  listRequests,
  uploadSanitizedPhoto,
} from '../api/client';
import { ChatDrawer } from '../components/ChatDrawer';
import { PinPickerMap } from '../components/PinPickerMap';
import { QrModal } from '../components/QrModal';
import type { RescueRequest } from '../types';

export function RequesterDashboard() {
  const [pin, setPin] = useState({ lat: 28.6139, lng: 77.209 });
  const [handoverEnabled, setHandoverEnabled] = useState(true);
  const [notes, setNotes] = useState('');
  const [photoKey, setPhotoKey] = useState<string | undefined>();
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | undefined>();
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [requests, setRequests] = useState<RescueRequest[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [qrState, setQrState] = useState<{ token: string; expiresAt: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadMine = async () => {
    try {
      const data = await listRequests({ scope: 'mine' });
      setRequests(data);
      if (!selectedId && data[0]) {
        setSelectedId(data[0].requestId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load requests');
    }
  };

  useEffect(() => {
    loadMine();
  }, []);

  const selected = requests.find((r) => r.requestId === selectedId) ?? null;

  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const res = await uploadSanitizedPhoto('request', file);
      setPhotoKey(res.cleanKey);
      setPhotoPreviewUrl(res.previewUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Photo upload failed');
    } finally {
      setUploading(false);
    }
  };

  const handleSubmitReport = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const created = await createRequest({
        lat: pin.lat,
        lng: pin.lng,
        handoverEnabled,
        notes: notes.trim() || 'Stray dog spotted needing warm shelter.',
        dogPhotoKey: photoKey,
        dogPhotoPreviewUrl: photoPreviewUrl,
      });
      setRequests((prev) => [created, ...prev]);
      setSelectedId(created.requestId);
      setNotes('');
      setPhotoKey(undefined);
      setPhotoPreviewUrl(undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit report');
    } finally {
      setSubmitting(false);
    }
  };

  const handleShowQr = async () => {
    if (!selected) return;
    setError(null);
    try {
      const issued = await issueQr(selected.requestId);
      setQrState(issued);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not issue QR');
    }
  };

  const handleLeave = async () => {
    if (!selected) return;
    await leaveEarly(selected.requestId);
    await loadMine();
  };

  return (
    <main className="mx-auto max-w-7xl px-4 py-5 pb-24 sm:px-6 lg:pb-8">
      <div className="grid gap-6 lg:grid-cols-[1.15fr_1fr] lg:items-start">
        {/* Map stays visible alongside drawer on desktop */}
        <div className="space-y-3 lg:sticky lg:top-20">
          <div className="flex items-center justify-between">
            <h1 className="text-lg font-semibold text-[#2B211B]">
              Pin the Dog&apos;s Location
            </h1>
            <span className="text-xs text-[#6B5B51]">
              Exact pin hidden from unverified volunteers
            </span>
          </div>
          <PinPickerMap
            center={selected ? { lat: selected.lat, lng: selected.lng } : pin}
            editable={!selected || selected.status === 'OPEN'}
            onPinChange={(lat, lng) => setPin({ lat, lng })}
          />
        </div>

        {/* Action Drawer */}
        <div className="space-y-5">
          {/* Submit New Report Card */}
          <form
            onSubmit={handleSubmitReport}
            className="space-y-4 rounded-2xl border border-[#E8DFD3] bg-[#FFFDF9] p-5"
          >
            <h2 className="text-base font-semibold text-[#2B211B]">
              New Rescue Report
            </h2>

            <div>
              <label className="block text-xs font-medium text-[#6B5B51]">
                Dog description &amp; landmark cues
              </label>
              <textarea
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g. Small terrier mix curled beside tea stall heater, calm temperament"
                className="mt-1.5 w-full rounded-xl border border-[#E8DFD3] bg-[#FAF6F0] p-3 text-sm text-[#2B211B] focus:border-[#C86D3B] focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E8DFD3] bg-[#FAF6F0] p-3">
              <div>
                <p className="text-sm font-medium text-[#2B211B]">
                  Physical handover QR proof
                </p>
                <p className="text-xs text-[#6B5B51]">
                  Require QR scan at pickup before phone sharing unlocks
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={handoverEnabled}
                onClick={() => setHandoverEnabled((v) => !v)}
                className={`min-h-11 rounded-xl px-4 text-xs font-semibold transition-colors ${
                  handoverEnabled
                    ? 'bg-[#3B6E5C] text-[#FFFDF9]'
                    : 'border border-[#E8DFD3] bg-[#FFFDF9] text-[#6B5B51]'
                }`}
              >
                {handoverEnabled ? 'Handover ON' : 'Handover OFF'}
              </button>
            </div>

            <div>
              <label className="flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-[#E8DFD3] bg-[#FAF6F0] px-4 py-2.5 text-sm font-medium text-[#2B211B] hover:border-[#C86D3B]">
                {uploading ? (
                  <UploadCloud className="h-4 w-4 text-[#C86D3B]" />
                ) : (
                  <Camera className="h-4 w-4 text-[#C86D3B]" />
                )}
                <span>
                  {uploading
                    ? 'Stripping EXIF & GPS...'
                    : photoKey
                      ? 'Sanitized photo ready'
                      : 'Upload dog photo (EXIF/GPS stripped)'}
                </span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handlePhotoSelect}
                  className="hidden"
                />
              </label>
              {photoKey && (
                <p className="mt-1.5 flex items-center gap-1.5 text-xs text-[#3B6E5C]">
                  <Shield className="h-3.5 w-3.5" />
                  Stored in clean/ with GPS metadata removed
                </p>
              )}
            </div>

            {error && <p className="text-xs text-[#B5473A]">{error}</p>}

            <button
              type="submit"
              disabled={submitting || uploading}
              className="hidden min-h-11 w-full items-center justify-center rounded-xl bg-[#C86D3B] px-4 text-sm font-medium text-[#FFFDF9] hover:bg-[#b55e2f] disabled:opacity-50 lg:inline-flex"
            >
              {submitting ? 'Submitting...' : 'Submit Report'}
            </button>
          </form>

          {/* My Active / Past Requests */}
          {requests.length > 0 && (
            <div className="space-y-3 rounded-2xl border border-[#E8DFD3] bg-[#FFFDF9] p-5">
              <h2 className="text-base font-semibold text-[#2B211B]">
                Your Cases
              </h2>
              <div className="space-y-2">
                {requests.map((r) => (
                  <button
                    key={r.requestId}
                    type="button"
                    onClick={() => setSelectedId(r.requestId)}
                    className={`flex min-h-11 w-full items-center justify-between rounded-xl border px-3.5 py-2.5 text-left text-sm transition-colors ${
                      selected?.requestId === r.requestId
                        ? 'border-[#C86D3B] bg-[#FAF6F0]'
                        : 'border-[#E8DFD3] bg-[#FFFDF9]'
                    }`}
                  >
                    <span className="truncate font-medium text-[#2B211B]">
                      {r.notes.slice(0, 44)}
                    </span>
                    <span
                      className={`ml-2 shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${
                        r.status === 'VERIFIED' || r.status === 'RESOLVED'
                          ? 'bg-[#3B6E5C]/15 text-[#3B6E5C]'
                          : r.status === 'FLAGGED'
                            ? 'bg-[#B5473A]/15 text-[#B5473A]'
                            : 'bg-[#C86D3B]/15 text-[#C86D3B]'
                      }`}
                    >
                      {r.status}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Selected Case Coordination */}
          {selected && (selected.status !== 'OPEN') && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#E8DFD3] bg-[#FFFDF9] p-4">
                <div>
                  <p className="text-xs text-[#6B5B51]">Assigned volunteer</p>
                  <p className="text-sm font-semibold text-[#2B211B]">
                    {selected.assignedVolunteerFirstName ?? 'Volunteer'}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {selected.handoverEnabled && selected.status === 'ASSIGNED' && (
                    <button
                      type="button"
                      onClick={handleShowQr}
                      className="hidden min-h-11 items-center gap-1.5 rounded-xl bg-[#3B6E5C] px-4 text-xs font-medium text-[#FFFDF9] lg:inline-flex"
                    >
                      <QrCode className="h-4 w-4" />
                      Show Handover QR
                    </button>
                  )}
                  {selected.status === 'VERIFIED' && (
                    <span className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-[#3B6E5C]/15 px-3 text-xs font-medium text-[#3B6E5C]">
                      <CheckCircle2 className="h-4 w-4" />
                      QR Verified
                    </span>
                  )}
                  {(selected.status === 'ASSIGNED' || selected.status === 'VERIFIED') && (
                    <button
                      type="button"
                      onClick={handleLeave}
                      className="min-h-11 rounded-xl border border-[#E8DFD3] bg-[#FAF6F0] px-3 text-xs font-medium text-[#6B5B51]"
                    >
                      Leave Early
                    </button>
                  )}
                </div>
              </div>

              <ChatDrawer rescue={selected} onCaseUpdated={loadMine} />
            </div>
          )}
        </div>
      </div>

      {/* Sticky mobile (< lg) bottom primary action bar */}
      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-[#E8DFD3] bg-[#FFFDF9]/95 p-3 backdrop-blur-sm lg:hidden">
        {selected && selected.handoverEnabled && selected.status === 'ASSIGNED' ? (
          <button
            type="button"
            onClick={handleShowQr}
            className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#3B6E5C] px-4 text-sm font-medium text-[#FFFDF9]"
          >
            <QrCode className="h-4 w-4" />
            Show Handover QR
          </button>
        ) : (
          <button
            type="button"
            disabled={submitting || uploading}
            onClick={() => handleSubmitReport()}
            className="inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-[#C86D3B] px-4 text-sm font-medium text-[#FFFDF9] disabled:opacity-50"
          >
            {submitting ? 'Submitting...' : 'Submit Report'}
          </button>
        )}
      </div>

      {qrState && (
        <QrModal
          mode="show"
          token={qrState.token}
          expiresAt={qrState.expiresAt}
          onClose={() => {
            setQrState(null);
            loadMine();
          }}
        />
      )}
    </main>
  );
}
