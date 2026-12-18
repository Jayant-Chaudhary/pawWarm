import { useEffect, useId, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import { QRCodeSVG } from 'qrcode.react';
import { CheckCircle2, QrCode, X } from 'lucide-react';

interface QrModalProps {
  mode: 'show' | 'scan';
  token?: string;
  expiresAt?: number;
  onVerifyToken?: (token: string) => Promise<void>;
  onClose: () => void;
}

export function QrModal({
  mode,
  token,
  expiresAt,
  onVerifyToken,
  onClose,
}: QrModalProps) {
  const scannerId = useId().replace(/:/g, '');
  const [manualToken, setManualToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);

  useEffect(() => {
    if (mode !== 'scan' || !onVerifyToken) return;
    let active = true;
    const scanner = new Html5Qrcode(scannerId);

    scanner
      .start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 220, height: 220 } },
        async (decodedText) => {
          if (!active) return;
          active = false;
          try {
            await scanner.stop();
          } catch {
            // ignore stop errors
          }
          setBusy(true);
          try {
            await onVerifyToken(decodedText);
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Verification failed');
            setBusy(false);
          }
        },
        () => {
          // ignore per-frame scan misses
        },
      )
      .catch(() => {
        if (active) {
          setCameraError(
            'Camera unavailable here — paste or enter the handover code below.',
          );
        }
      });

    return () => {
      active = false;
      scanner.stop().catch(() => undefined);
    };
  }, [mode, scannerId]);

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualToken.trim() || !onVerifyToken) return;
    setBusy(true);
    setError(null);
    try {
      await onVerifyToken(manualToken.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed');
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#2B211B]/50 p-4 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-2xl border border-[#E8DFD3] bg-[#FFFDF9] p-6 shadow-xl">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <QrCode className="h-5 w-5 text-[#C86D3B]" />
            <h2 className="text-lg font-semibold text-[#2B211B]">
              {mode === 'show' ? 'Handover QR Code' : 'Verify Handover QR'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close QR dialog"
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-[#E8DFD3] text-[#6B5B51] hover:text-[#2B211B]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {mode === 'show' && token ? (
          <div className="mt-5 flex flex-col items-center gap-4 text-center">
            <div className="rounded-2xl border border-[#E8DFD3] bg-white p-4">
              <QRCodeSVG value={token} size={208} fgColor="#2B211B" />
            </div>
            <p className="text-sm text-[#6B5B51]">
              Ask the assigned volunteer to scan this single-use QR at physical
              handover.
              {expiresAt
                ? ` Expires at ${new Date(expiresAt * 1000).toLocaleTimeString()}.`
                : ''}
            </p>
            <div className="w-full rounded-xl border border-[#E8DFD3] bg-[#FAF6F0] px-3 py-2 font-mono text-xs break-all text-[#2B211B]">
              {token}
            </div>
          </div>
        ) : (
          <div className="mt-4 space-y-4">
            <div
              id={scannerId}
              className="overflow-hidden rounded-xl border border-[#E8DFD3] bg-[#FAF6F0]"
            />
            {cameraError && (
              <p className="text-xs text-[#6B5B51]">{cameraError}</p>
            )}
            <form onSubmit={handleManualSubmit} className="space-y-3">
              <label className="block text-xs font-medium text-[#6B5B51]">
                Handover token
              </label>
              <input
                type="text"
                value={manualToken}
                onChange={(e) => setManualToken(e.target.value)}
                placeholder="Paste handover token"
                className="min-h-11 w-full rounded-xl border border-[#E8DFD3] bg-[#FAF6F0] px-3 text-sm text-[#2B211B] focus:border-[#C86D3B] focus:outline-none"
              />
              {error && <p className="text-xs text-[#B5473A]">{error}</p>}
              <button
                type="submit"
                disabled={busy || !manualToken.trim()}
                className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#3B6E5C] px-4 text-sm font-medium text-[#FFFDF9] disabled:opacity-50"
              >
                <CheckCircle2 className="h-4 w-4" />
                {busy ? 'Verifying...' : 'Confirm Physical Handover'}
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
