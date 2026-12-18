import { Link, useLocation } from 'react-router-dom';
import { HeartHandshake, LogOut, ShieldCheck } from 'lucide-react';
import type { AuthSession } from '../types';

interface TopNavProps {
  session: AuthSession | null;
  onSignOut: () => void;
}

export function TopNav({ session, onSignOut }: TopNavProps) {
  const location = useLocation();
  const primaryRole = session?.groups[0];

  return (
    <header className="sticky top-0 z-30 h-16 border-b border-[#E8DFD3] bg-[#FFFDF9]/95 backdrop-blur-sm">
      <div className="mx-auto flex h-full max-w-7xl items-center justify-between px-4 sm:px-6">
        <Link
          to="/"
          className="flex min-h-11 items-center gap-2.5 text-[#2B211B] transition-opacity hover:opacity-85"
        >
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#C86D3B] text-[#FFFDF9]">
            <HeartHandshake className="h-5 w-5" />
          </span>
          <span className="text-lg font-semibold tracking-tight">PawWarm</span>
        </Link>

        <nav className="flex items-center gap-2 sm:gap-4">
          <Link
            to="/volunteers"
            className={`inline-flex min-h-11 items-center rounded-xl px-3 text-sm font-medium transition-colors ${
              location.pathname.startsWith('/volunteers')
                ? 'bg-[#FAF6F0] text-[#C86D3B]'
                : 'text-[#6B5B51] hover:text-[#2B211B]'
            }`}
          >
            Volunteers
          </Link>

          {session ? (
            <div className="flex items-center gap-2">
              <Link
                to={
                  primaryRole === 'ADMIN'
                    ? '/admin'
                    : primaryRole === 'VOLUNTEER'
                      ? '/volunteer'
                      : '/requester'
                }
                className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-[#E8DFD3] bg-[#FAF6F0] px-3 text-sm font-medium text-[#2B211B] hover:border-[#C86D3B]"
              >
                {session.verifiedVolunteer && (
                  <ShieldCheck className="h-4 w-4 text-[#3B6E5C]" />
                )}
                <span>{session.firstName}</span>
                <span className="hidden text-xs text-[#6B5B51] sm:inline">
                  · {primaryRole ?? 'USER'}
                </span>
              </Link>
              <button
                type="button"
                onClick={onSignOut}
                aria-label="Sign out"
                className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-[#E8DFD3] bg-[#FFFDF9] px-2.5 text-sm text-[#6B5B51] hover:border-[#B5473A] hover:text-[#B5473A]"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <Link
              to="/auth"
              className="inline-flex min-h-11 items-center rounded-xl bg-[#C86D3B] px-4 text-sm font-medium text-[#FFFDF9] transition-colors hover:bg-[#b55e2f]"
            >
              Sign in
            </Link>
          )}
        </nav>
      </div>
    </header>
  );
}
