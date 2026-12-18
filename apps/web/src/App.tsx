import { useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { getCurrentSession, signOutCurrentUser } from './auth/cognito';
import { TopNav } from './components/TopNav';
import { AdminDashboard } from './pages/AdminDashboard';
import { AuthPage } from './pages/AuthPage';
import { Landing } from './pages/Landing';
import { PublicVolunteer } from './pages/PublicVolunteer';
import { RequesterDashboard } from './pages/RequesterDashboard';
import { VolunteerDashboard } from './pages/VolunteerDashboard';
import type { AuthSession } from './types';

export function App() {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    getCurrentSession()
      .then(setSession)
      .finally(() => setLoading(false));
  }, []);

  const handleSignOut = () => {
    signOutCurrentUser();
    setSession(null);
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAF6F0] text-sm text-[#6B5B51]">
        Loading PawWarm...
      </div>
    );
  }

  return (
    <BrowserRouter>
      <div className="min-h-screen bg-[#FAF6F0] text-[#2B211B]">
        <TopNav session={session} onSignOut={handleSignOut} />
        <Routes>
          <Route path="/" element={<Landing session={session} />} />
          <Route
            path="/auth"
            element={<AuthPage onAuthenticated={setSession} />}
          />
          <Route
            path="/requester"
            element={
              session ? (
                <RequesterDashboard />
              ) : (
                <Navigate to="/auth?role=REQUESTER" replace />
              )
            }
          />
          <Route
            path="/volunteer"
            element={
              session ? (
                <VolunteerDashboard session={session} />
              ) : (
                <Navigate to="/auth?role=VOLUNTEER" replace />
              )
            }
          />
          <Route
            path="/admin"
            element={
              session ? (
                <AdminDashboard />
              ) : (
                <Navigate to="/auth?role=ADMIN" replace />
              )
            }
          />
          <Route path="/volunteers" element={<PublicVolunteer />} />
          <Route path="/volunteers/:sub" element={<PublicVolunteer />} />
        </Routes>
      </div>
    </BrowserRouter>
  );
}

export default App;
