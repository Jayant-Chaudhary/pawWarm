import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import {
  confirmSignUpWithCognito,
  isAwsConfigured,
  signInPreview,
  signInWithCognito,
  signUpWithCognito,
} from '../auth/cognito';
import type { AuthSession, UserRole } from '../types';

interface AuthPageProps {
  onAuthenticated: (session: AuthSession) => void;
}

export function AuthPage({ onAuthenticated }: AuthPageProps) {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const awsReady = isAwsConfigured();

  const initialRole = (searchParams.get('role') as UserRole) || 'REQUESTER';
  const [mode, setMode] = useState<'signin' | 'signup' | 'confirm'>('signin');
  const [role, setRole] = useState<'REQUESTER' | 'VOLUNTEER'>(
    initialRole === 'VOLUNTEER' ? 'VOLUNTEER' : 'REQUESTER',
  );
  const [firstName, setFirstName] = useState('Asha');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const routeForRole = (r: UserRole) =>
    r === 'ADMIN' ? '/admin' : r === 'VOLUNTEER' ? '/volunteer' : '/requester';

  const handleCognitoSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === 'signin') {
        const session = await signInWithCognito(email, password);
        onAuthenticated(session);
        navigate(routeForRole(session.groups[0] ?? 'REQUESTER'));
      } else if (mode === 'signup') {
        await signUpWithCognito({ email, password, firstName, role });
        setMode('confirm');
      } else {
        await confirmSignUpWithCognito(email, code);
        const session = await signInWithCognito(email, password);
        onAuthenticated(session);
        navigate(routeForRole(session.groups[0] ?? role));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setBusy(false);
    }
  };

  const handlePreviewSignIn = (
    previewRole: UserRole,
    verified = true,
  ) => {
    const session = signInPreview(previewRole, firstName || 'Asha', verified);
    onAuthenticated(session);
    navigate(routeForRole(previewRole));
  };

  return (
    <main className="mx-auto max-w-md px-4 py-10 sm:px-6">
      <div className="rounded-2xl border border-[#E8DFD3] bg-[#FFFDF9] p-6">
        <h1 className="text-xl font-semibold text-[#2B211B]">
          {awsReady ? 'Sign in to PawWarm' : 'PawWarm Local Preview'}
        </h1>
        <p className="mt-1.5 text-sm text-[#6B5B51]">
          {awsReady
            ? 'Only your first name is shared in active rescue chats.'
            : 'AWS stack outputs are not populated yet. Pick a role below to test the full responsive workflow locally.'}
        </p>

        {!awsReady ? (
          <div className="mt-5 space-y-4">
            <div>
              <label className="block text-xs font-medium text-[#6B5B51]">
                First name (shown in chat)
              </label>
              <input
                type="text"
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                placeholder="e.g. Asha"
                className="mt-1.5 min-h-11 w-full rounded-xl border border-[#E8DFD3] bg-[#FAF6F0] px-3 text-sm text-[#2B211B]"
              />
            </div>

            <div className="grid gap-2.5">
              <button
                type="button"
                onClick={() => handlePreviewSignIn('REQUESTER')}
                className="min-h-11 w-full rounded-xl bg-[#C86D3B] px-4 text-sm font-medium text-[#FFFDF9]"
              >
                Continue as Help Requester
              </button>
              <button
                type="button"
                onClick={() => handlePreviewSignIn('VOLUNTEER', true)}
                className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#3B6E5C] px-4 text-sm font-medium text-[#FFFDF9]"
              >
                <ShieldCheck className="h-4 w-4" />
                Continue as Verified Volunteer
              </button>
              <button
                type="button"
                onClick={() => handlePreviewSignIn('VOLUNTEER', false)}
                className="min-h-11 w-full rounded-xl border border-[#E8DFD3] bg-[#FAF6F0] px-4 text-sm font-medium text-[#2B211B]"
              >
                Continue as Unverified Volunteer (Coarse Pins)
              </button>
              <button
                type="button"
                onClick={() => handlePreviewSignIn('ADMIN')}
                className="min-h-11 w-full rounded-xl border border-[#E8DFD3] bg-[#FFFDF9] px-4 text-sm font-medium text-[#6B5B51]"
              >
                Continue as Admin
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleCognitoSubmit} className="mt-5 space-y-4">
            <div className="flex gap-2 rounded-xl border border-[#E8DFD3] bg-[#FAF6F0] p-1">
              <button
                type="button"
                onClick={() => setMode('signin')}
                className={`min-h-11 flex-1 rounded-lg text-sm font-medium ${
                  mode === 'signin'
                    ? 'bg-[#FFFDF9] text-[#2B211B] shadow-2xs'
                    : 'text-[#6B5B51]'
                }`}
              >
                Sign in
              </button>
              <button
                type="button"
                onClick={() => setMode('signup')}
                className={`min-h-11 flex-1 rounded-lg text-sm font-medium ${
                  mode === 'signup'
                    ? 'bg-[#FFFDF9] text-[#2B211B] shadow-2xs'
                    : 'text-[#6B5B51]'
                }`}
              >
                Create account
              </button>
            </div>

            {mode === 'signup' && (
              <>
                <div>
                  <label className="block text-xs font-medium text-[#6B5B51]">
                    First name
                  </label>
                  <input
                    type="text"
                    required
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    className="mt-1 min-h-11 w-full rounded-xl border border-[#E8DFD3] bg-[#FAF6F0] px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#6B5B51]">
                    Role
                  </label>
                  <select
                    value={role}
                    onChange={(e) =>
                      setRole(e.target.value as 'REQUESTER' | 'VOLUNTEER')
                    }
                    className="mt-1 min-h-11 w-full rounded-xl border border-[#E8DFD3] bg-[#FAF6F0] px-3 text-sm"
                  >
                    <option value="REQUESTER">Help Requester</option>
                    <option value="VOLUNTEER">Volunteer</option>
                  </select>
                </div>
              </>
            )}

            <div>
              <label className="block text-xs font-medium text-[#6B5B51]">
                Email
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 min-h-11 w-full rounded-xl border border-[#E8DFD3] bg-[#FAF6F0] px-3 text-sm"
              />
            </div>

            {mode !== 'confirm' ? (
              <div>
                <label className="block text-xs font-medium text-[#6B5B51]">
                  Password
                </label>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="mt-1 min-h-11 w-full rounded-xl border border-[#E8DFD3] bg-[#FAF6F0] px-3 text-sm"
                />
              </div>
            ) : (
              <div>
                <label className="block text-xs font-medium text-[#6B5B51]">
                  Email verification code
                </label>
                <input
                  type="text"
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  className="mt-1 min-h-11 w-full rounded-xl border border-[#E8DFD3] bg-[#FAF6F0] px-3 text-sm"
                />
              </div>
            )}

            {error && <p className="text-xs text-[#B5473A]">{error}</p>}

            <button
              type="submit"
              disabled={busy}
              className="min-h-11 w-full rounded-xl bg-[#C86D3B] px-4 text-sm font-medium text-[#FFFDF9] disabled:opacity-50"
            >
              {busy
                ? 'Please wait...'
                : mode === 'signin'
                  ? 'Sign in'
                  : mode === 'signup'
                    ? 'Create account'
                    : 'Verify & sign in'}
            </button>
          </form>
        )}
      </div>
    </main>
  );
}
