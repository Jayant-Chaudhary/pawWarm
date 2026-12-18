import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, ShieldCheck } from 'lucide-react';
import {
  adminFetchDashboard,
  adminResolveCase,
  adminVerifyVolunteer,
  getChat,
} from '../api/client';
import type { ChatMessage, RescueRequest } from '../types';

export function AdminDashboard() {
  const [cases, setCases] = useState<RescueRequest[]>([]);
  const [volunteers, setVolunteers] = useState<
    Array<{
      volunteerSub: string;
      firstName: string;
      verified: boolean;
      completedCount: number;
      matchVotes: number;
    }>
  >([]);
  const [transcript, setTranscript] = useState<{
    requestId: string;
    messages: ChatMessage[];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    try {
      const data = await adminFetchDashboard();
      setCases(data.cases);
      setVolunteers(data.volunteers);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Admin load failed');
    }
  };

  useEffect(() => {
    load();
  }, []);

  const inspectTranscript = async (requestId: string) => {
    const data = await getChat(requestId);
    setTranscript({ requestId, messages: data.messages });
  };

  return (
    <main className="mx-auto max-w-6xl space-y-8 px-4 py-8 sm:px-6">
      <div>
        <h1 className="text-2xl font-semibold text-[#2B211B]">
          PawWarm Admin Desk
        </h1>
        <p className="mt-1 text-sm text-[#6B5B51]">
          Review flagged cases with preserved transcripts and verify responders.
        </p>
      </div>

      {error && <p className="text-sm text-[#B5473A]">{error}</p>}

      <section className="space-y-3">
        <h2 className="text-base font-semibold text-[#2B211B]">
          Volunteer Verification
        </h2>
        <div className="grid gap-3 md:grid-cols-2">
          {volunteers.map((v) => (
            <div
              key={v.volunteerSub}
              className="flex items-center justify-between gap-3 rounded-2xl border border-[#E8DFD3] bg-[#FFFDF9] p-4"
            >
              <div>
                <p className="flex items-center gap-1.5 text-sm font-semibold text-[#2B211B]">
                  {v.firstName}
                  {v.verified && <ShieldCheck className="h-4 w-4 text-[#3B6E5C]" />}
                </p>
                <p className="text-xs text-[#6B5B51]">
                  {v.completedCount} completed rescues · {v.matchVotes} votes
                </p>
              </div>
              <button
                type="button"
                onClick={async () => {
                  await adminVerifyVolunteer(v.volunteerSub, !v.verified);
                  await load();
                }}
                className={`min-h-11 rounded-xl px-4 text-xs font-medium ${
                  v.verified
                    ? 'border border-[#E8DFD3] bg-[#FAF6F0] text-[#6B5B51]'
                    : 'bg-[#3B6E5C] text-[#FFFDF9]'
                }`}
              >
                {v.verified ? 'Revoke Verification' : 'Verify Volunteer'}
              </button>
            </div>
          ))}
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-base font-semibold text-[#2B211B]">
          Cases &amp; Dispute Holds
        </h2>
        <div className="space-y-3">
          {cases.map((c) => (
            <div
              key={c.requestId}
              className="space-y-3 rounded-2xl border border-[#E8DFD3] bg-[#FFFDF9] p-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ${
                        c.status === 'FLAGGED'
                          ? 'bg-[#B5473A]/15 text-[#B5473A]'
                          : 'bg-[#FAF6F0] text-[#2B211B]'
                      }`}
                    >
                      {c.status === 'FLAGGED' && (
                        <AlertTriangle className="h-3 w-3" />
                      )}
                      {c.status}
                    </span>
                    <span className="text-xs text-[#6B5B51]">
                      Requester: {c.requesterFirstName}
                      {c.assignedVolunteerFirstName
                        ? ` · Volunteer: ${c.assignedVolunteerFirstName}`
                        : ''}
                    </span>
                  </div>
                  <p className="mt-2 text-sm text-[#2B211B]">{c.notes}</p>
                  {c.flagReason && (
                    <p className="mt-1 text-xs text-[#B5473A]">
                      Flag reason: {c.flagReason}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => inspectTranscript(c.requestId)}
                    className="min-h-11 rounded-xl border border-[#E8DFD3] bg-[#FAF6F0] px-3 text-xs font-medium text-[#2B211B]"
                  >
                    View Chat Evidence
                  </button>
                  {c.status === 'FLAGGED' && (
                    <button
                      type="button"
                      onClick={async () => {
                        await adminResolveCase(
                          c.requestId,
                          'RESOLVED',
                          'Reviewed and cleared by admin',
                        );
                        await load();
                      }}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-[#3B6E5C] px-3 text-xs font-medium text-[#FFFDF9]"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Resolve Hold
                    </button>
                  )}
                </div>
              </div>

              {transcript?.requestId === c.requestId && (
                <div className="rounded-xl border border-[#E8DFD3] bg-[#FAF6F0] p-3 text-xs">
                  <p className="font-semibold text-[#2B211B]">
                    Preserved Transcript ({transcript.messages.length} messages)
                  </p>
                  <div className="mt-2 space-y-1">
                    {transcript.messages.map((m) => (
                      <p key={m.messageId} className="text-[#6B5B51]">
                        <strong className="text-[#2B211B]">
                          {m.senderFirstName}:
                        </strong>{' '}
                        {m.body}
                      </p>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
