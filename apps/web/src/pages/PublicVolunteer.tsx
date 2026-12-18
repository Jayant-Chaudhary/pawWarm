import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Award, CheckCircle2, ShieldCheck, ThumbsUp } from 'lucide-react';
import {
  getPublicVolunteer,
  listPublicVolunteers,
  voteVolunteer,
} from '../api/client';
import type { PublicVolunteerProfile } from '../types';

export function PublicVolunteer() {
  const { sub } = useParams<{ sub?: string }>();
  const [volunteers, setVolunteers] = useState<PublicVolunteerProfile[]>([]);
  const [selected, setSelected] = useState<PublicVolunteerProfile | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const run = async () => {
      try {
        if (sub) {
          const single = await getPublicVolunteer(sub);
          setSelected(single);
        } else {
          const list = await listPublicVolunteers();
          setVolunteers(list);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load volunteer proof');
      }
    };
    run();
  }, [sub]);

  const handleVote = async (targetSub: string) => {
    const nextVotes = await voteVolunteer(targetSub);
    if (selected && selected.volunteerSub === targetSub) {
      setSelected({ ...selected, matchVotes: nextVotes });
    }
    setVolunteers((prev) =>
      prev.map((v) =>
        v.volunteerSub === targetSub ? { ...v, matchVotes: nextVotes } : v,
      ),
    );
  };

  if (sub && selected) {
    return (
      <main className="mx-auto max-w-4xl space-y-6 px-4 py-8 sm:px-6">
        <Link
          to="/volunteers"
          className="inline-flex min-h-11 items-center text-sm font-medium text-[#C86D3B]"
        >
          &larr; All verified volunteers
        </Link>

        <section className="rounded-2xl border border-[#E8DFD3] bg-[#FFFDF9] p-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-2xl font-semibold text-[#2B211B]">
                  {selected.firstName}
                </h1>
                {selected.verified && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#3B6E5C]/15 px-3 py-1 text-xs font-medium text-[#3B6E5C]">
                    <ShieldCheck className="h-3.5 w-3.5" />
                    Verified Responder
                  </span>
                )}
              </div>
              <p className="mt-1 text-sm text-[#6B5B51]">
                {selected.completedCount} completed rescues · Public proof only
                (no personal details)
              </p>
            </div>

            <button
              type="button"
              onClick={() => handleVote(selected.volunteerSub)}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#E8DFD3] bg-[#FAF6F0] px-4 text-sm font-medium text-[#2B211B] hover:border-[#C86D3B]"
            >
              <ThumbsUp className="h-4 w-4 text-[#C86D3B]" />
              Match Vote ({selected.matchVotes})
            </button>
          </div>
        </section>

        <section className="space-y-3">
          <h2 className="text-base font-semibold text-[#2B211B]">
            Shelter-Arrival Proof
          </h2>
          {selected.recentRescues.length === 0 ? (
            <p className="rounded-2xl border border-[#E8DFD3] bg-[#FFFDF9] p-5 text-sm text-[#6B5B51]">
              No shelter arrival photos logged yet.
            </p>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              {selected.recentRescues.map((rescue) => (
                <div
                  key={rescue.requestId}
                  className="overflow-hidden rounded-2xl border border-[#E8DFD3] bg-[#FFFDF9]"
                >
                  {rescue.shelterPhotoUrl ? (
                    <img
                      src={rescue.shelterPhotoUrl}
                      alt="Shelter arrival proof (EXIF stripped)"
                      className="h-48 w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-48 items-center justify-center bg-[#FAF6F0] text-xs text-[#6B5B51]">
                      Verified shelter arrival logged
                    </div>
                  )}
                  <div className="flex items-center justify-between px-4 py-3 text-xs text-[#6B5B51]">
                    <span className="inline-flex items-center gap-1 font-medium text-[#3B6E5C]">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Arrived safely
                    </span>
                    <span>{new Date(rescue.completedAt).toLocaleDateString()}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-5xl space-y-6 px-4 py-8 sm:px-6">
      <div>
        <h1 className="text-2xl font-semibold text-[#2B211B]">
          Public Volunteer Proof
        </h1>
        <p className="mt-1 text-sm text-[#6B5B51]">
          First-name responder profiles showcasing verified badges, completed
          rescues, shelter-arrival photos, and community match votes.
        </p>
      </div>

      {error && <p className="text-sm text-[#B5473A]">{error}</p>}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {volunteers.map((v) => (
          <div
            key={v.volunteerSub}
            className="flex flex-col justify-between rounded-2xl border border-[#E8DFD3] bg-[#FFFDF9] p-5"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-lg font-semibold text-[#2B211B]">
                  {v.firstName}
                </h2>
                {v.verified && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#3B6E5C]/15 px-2.5 py-0.5 text-xs font-medium text-[#3B6E5C]">
                    <ShieldCheck className="h-3.5 w-3.5" />
                    Verified
                  </span>
                )}
              </div>
              <p className="mt-2 flex items-center gap-1.5 text-sm text-[#6B5B51]">
                <Award className="h-4 w-4 text-[#C86D3B]" />
                {v.completedCount} completed rescues
              </p>
            </div>

            <div className="mt-5 flex items-center gap-2">
              <Link
                to={`/volunteers/${v.volunteerSub}`}
                className="inline-flex min-h-11 flex-1 items-center justify-center rounded-xl bg-[#C86D3B] px-3 text-xs font-medium text-[#FFFDF9]"
              >
                View Shelter Proof
              </Link>
              <button
                type="button"
                onClick={() => handleVote(v.volunteerSub)}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-[#E8DFD3] bg-[#FAF6F0] px-3 text-xs font-medium text-[#2B211B]"
              >
                <ThumbsUp className="h-3.5 w-3.5 text-[#C86D3B]" />
                {v.matchVotes}
              </button>
            </div>
          </div>
        ))}
      </div>
    </main>
  );
}
