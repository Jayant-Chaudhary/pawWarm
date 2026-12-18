import { Link } from 'react-router-dom';
import { ArrowRight, Heart, Shield, Sparkles, UserCheck } from 'lucide-react';
import type { AuthSession } from '../types';

interface LandingProps {
  session: AuthSession | null;
}

export function Landing({ session }: LandingProps) {
  const entryCards = [
    {
      title: 'Help Requester',
      description:
        'Pin a stray dog on the map, share an EXIF-stripped photo, and coordinate safely by first name.',
      to: session?.groups.includes('REQUESTER') ? '/requester' : '/auth?role=REQUESTER',
      cta: 'Report a dog in need',
      icon: Heart,
      accent: 'bg-[#C86D3B] text-[#FFFDF9]',
    },
    {
      title: 'Volunteer',
      description:
        'Browse nearby cases, accept without conflicts, verify physical handovers by QR, and log shelter arrival.',
      to: session?.groups.includes('VOLUNTEER') ? '/volunteer' : '/auth?role=VOLUNTEER',
      cta: 'Respond to cases',
      icon: UserCheck,
      accent: 'bg-[#3B6E5C] text-[#FFFDF9]',
    },
    {
      title: 'Admin',
      description:
        'Review flagged disputes with preserved transcripts, verify volunteers, and monitor winter rescues.',
      to: session?.groups.includes('ADMIN') ? '/admin' : '/auth?role=ADMIN',
      cta: 'Open admin desk',
      icon: Shield,
      accent: 'border border-[#E8DFD3] bg-[#FAF6F0] text-[#2B211B]',
    },
  ];

  return (
    <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:py-14">
      <section className="max-w-2xl space-y-4">
        <div className="inline-flex items-center gap-2 rounded-full border border-[#E8DFD3] bg-[#FFFDF9] px-3.5 py-1.5 text-xs font-medium text-[#6B5B51]">
          <Sparkles className="h-3.5 w-3.5 text-[#C86D3B]" />
          Privacy-first winter stray dog rescue
        </div>
        <h1 className="text-3xl font-semibold tracking-tight text-[#2B211B] sm:text-4xl">
          Calm rescue coordination without exposing personal details.
        </h1>
        <p className="text-base leading-relaxed text-[#6B5B51]">
          Explicit map pins, EXIF-stripped photos, first-name coordination chat,
          single-use QR handovers, and verified shelter arrivals.
        </p>
      </section>

      <section className="mt-10 grid gap-5 md:grid-cols-3">
        {entryCards.map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.title}
              className="flex flex-col justify-between rounded-2xl border border-[#E8DFD3] bg-[#FFFDF9] p-6"
            >
              <div>
                <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#E8DFD3] bg-[#FAF6F0] text-[#C86D3B]">
                  <Icon className="h-5 w-5" />
                </div>
                <h2 className="mt-4 text-lg font-semibold text-[#2B211B]">
                  {card.title}
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-[#6B5B51]">
                  {card.description}
                </p>
              </div>
              <Link
                to={card.to}
                className={`mt-6 inline-flex min-h-11 items-center justify-between rounded-xl px-4 text-sm font-medium transition-opacity hover:opacity-90 ${card.accent}`}
              >
                <span>{card.cta}</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          );
        })}
      </section>
    </main>
  );
}
