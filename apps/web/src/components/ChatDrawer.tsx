import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Lock,
  MessageCircle,
  Phone,
  Send,
  ShieldCheck,
} from 'lucide-react';
import {
  getChat,
  getConsent,
  reportCase,
  sendChatMessage,
  updateConsent,
} from '../api/client';
import type { ChatMessage, ConsentState, RescueRequest } from '../types';

interface ChatDrawerProps {
  rescue: RescueRequest;
  onCaseUpdated: () => void;
}

export function ChatDrawer({ rescue, onCaseUpdated }: ChatDrawerProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isReadOnly, setIsReadOnly] = useState(false);
  const [draft, setDraft] = useState('');
  const [consent, setConsent] = useState<ConsentState | null>(null);
  const [phoneInput, setPhoneInput] = useState('');
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadData = async () => {
    try {
      const [chatData, consentData] = await Promise.all([
        getChat(rescue.requestId),
        getConsent(rescue.requestId).catch(() => null),
      ]);
      setMessages(chatData.messages);
      setIsReadOnly(chatData.isReadOnly);
      setConsent(consentData);
    } catch {
      // Ignore while unassigned
    }
  };

  useEffect(() => {
    loadData();
    const timer = setInterval(loadData, 5000);
    return () => clearInterval(timer);
  }, [rescue.requestId, rescue.status]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const msg = await sendChatMessage(rescue.requestId, draft.trim());
      setMessages((prev) => [...prev, msg]);
      setDraft('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send message');
    } finally {
      setBusy(false);
    }
  };

  const handleConsentToggle = async (nextShare: boolean) => {
    setError(null);
    try {
      const next = await updateConsent(
        rescue.requestId,
        nextShare,
        nextShare ? phoneInput.trim() : undefined,
      );
      setConsent(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update consent');
    }
  };

  const handleReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportReason.trim()) return;
    setError(null);
    try {
      await reportCase(rescue.requestId, reportReason.trim());
      setReportOpen(false);
      setReportReason('');
      onCaseUpdated();
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit report');
    }
  };

  return (
    <div className="space-y-4 rounded-2xl border border-[#E8DFD3] bg-[#FFFDF9] p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <MessageCircle className="h-4 w-4 text-[#C86D3B]" />
          <h3 className="text-sm font-semibold text-[#2B211B]">
            First-Name Coordination Chat
          </h3>
        </div>
        {rescue.status === 'FLAGGED' ? (
          <span className="rounded-full bg-[#B5473A]/10 px-2.5 py-0.5 text-xs font-medium text-[#B5473A]">
            Hold active (TTL removed)
          </span>
        ) : rescue.status === 'RESOLVED' || rescue.status === 'LEFT_EARLY' ? (
          <span className="rounded-full bg-[#6B5B51]/10 px-2.5 py-0.5 text-xs font-medium text-[#6B5B51]">
            24h retention window
          </span>
        ) : (
          <span className="rounded-full bg-[#3B6E5C]/10 px-2.5 py-0.5 text-xs font-medium text-[#3B6E5C]">
            First names only
          </span>
        )}
      </div>

      <div className="max-h-56 space-y-2 overflow-y-auto rounded-xl border border-[#E8DFD3] bg-[#FAF6F0] p-3">
        {messages.length === 0 ? (
          <p className="text-xs text-[#6B5B51]">
            No messages yet. Real surnames and phone numbers stay hidden here.
          </p>
        ) : (
          messages.map((m) => (
            <div
              key={m.messageId}
              className={`flex flex-col ${m.isMine ? 'items-end' : 'items-start'}`}
            >
              <span className="mb-0.5 text-[11px] text-[#6B5B51]">
                {m.senderFirstName} · {m.senderRole.toLowerCase()}
              </span>
              <div
                className={`max-w-[85%] rounded-xl px-3 py-2 text-sm ${
                  m.isMine
                    ? 'bg-[#C86D3B] text-[#FFFDF9]'
                    : 'border border-[#E8DFD3] bg-[#FFFDF9] text-[#2B211B]'
                }`}
              >
                {m.body}
              </div>
            </div>
          ))
        )}
      </div>

      {!isReadOnly && (
        <form onSubmit={handleSend} className="flex gap-2">
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Coordinate landmark or arrival..."
            className="min-h-11 flex-1 rounded-xl border border-[#E8DFD3] bg-[#FAF6F0] px-3 text-sm text-[#2B211B] focus:border-[#C86D3B] focus:outline-none"
          />
          <button
            type="submit"
            disabled={busy || !draft.trim()}
            aria-label="Send message"
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl bg-[#C86D3B] px-3 text-[#FFFDF9] disabled:opacity-50"
          >
            <Send className="h-4 w-4" />
          </button>
        </form>
      )}

      {/* Optional Post-Verification Phone Sharing Consent */}
      {consent && (
        <div className="rounded-xl border border-[#E8DFD3] bg-[#FAF6F0] p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-medium text-[#2B211B]">
              {consent.unlocked ? (
                <ShieldCheck className="h-4 w-4 text-[#3B6E5C]" />
              ) : (
                <Lock className="h-4 w-4 text-[#6B5B51]" />
              )}
              <span>Optional Phone Sharing</span>
            </div>
            <span className="text-[11px] text-[#6B5B51]">
              {consent.unlocked ? 'Unlocked' : 'Locked until QR verified'}
            </span>
          </div>

          {consent.unlocked ? (
            <div className="mt-2.5 space-y-2">
              {!consent.myConsent && (
                <input
                  type="tel"
                  value={phoneInput}
                  onChange={(e) => setPhoneInput(e.target.value)}
                  placeholder="Optional phone number to share"
                  className="min-h-11 w-full rounded-xl border border-[#E8DFD3] bg-[#FFFDF9] px-3 text-sm text-[#2B211B]"
                />
              )}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => handleConsentToggle(!consent.myConsent)}
                  className={`inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3 text-xs font-medium ${
                    consent.myConsent
                      ? 'border border-[#3B6E5C] bg-[#3B6E5C]/10 text-[#3B6E5C]'
                      : 'border border-[#E8DFD3] bg-[#FFFDF9] text-[#2B211B]'
                  }`}
                >
                  <Phone className="h-3.5 w-3.5" />
                  {consent.myConsent ? 'Sharing my number (tap to revoke)' : 'Share my phone'}
                </button>
                {consent.counterpartyPhone && (
                  <span className="rounded-lg bg-[#3B6E5C]/10 px-2.5 py-1.5 text-xs font-medium text-[#3B6E5C]">
                    Partner phone: {consent.counterpartyPhone}
                  </span>
                )}
              </div>
            </div>
          ) : (
            <p className="mt-1.5 text-xs text-[#6B5B51]">
              Phone sharing stays locked until physical QR handover is verified.
            </p>
          )}
        </div>
      )}

      {/* Report / Dispute Hold */}
      {rescue.status !== 'FLAGGED' && (
        <div>
          {!reportOpen ? (
            <button
              type="button"
              onClick={() => setReportOpen(true)}
              className="inline-flex min-h-11 items-center gap-1.5 text-xs font-medium text-[#B5473A] hover:underline"
            >
              <AlertTriangle className="h-3.5 w-3.5" />
              Report an issue (preserves chat evidence)
            </button>
          ) : (
            <form onSubmit={handleReport} className="space-y-2 rounded-xl border border-[#B5473A]/30 bg-[#B5473A]/5 p-3">
              <textarea
                rows={2}
                value={reportReason}
                onChange={(e) => setReportReason(e.target.value)}
                placeholder="Describe what happened..."
                className="w-full rounded-xl border border-[#E8DFD3] bg-[#FFFDF9] p-2.5 text-sm text-[#2B211B]"
              />
              <div className="flex gap-2">
                <button
                  type="submit"
                  className="min-h-11 rounded-xl bg-[#B5473A] px-3 text-xs font-medium text-[#FFFDF9]"
                >
                  Submit Flag &amp; Hold Chat
                </button>
                <button
                  type="button"
                  onClick={() => setReportOpen(false)}
                  className="min-h-11 rounded-xl border border-[#E8DFD3] bg-[#FFFDF9] px-3 text-xs text-[#6B5B51]"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {error && <p className="text-xs text-[#B5473A]">{error}</p>}
    </div>
  );
}
