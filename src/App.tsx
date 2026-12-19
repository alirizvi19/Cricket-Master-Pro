import React, { Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { MotionConfig } from 'motion/react';
import Layout from './components/Layout';
import Loading from './components/Loading';
import RouteErrorBoundary from './components/RouteErrorBoundary';
import { useAuth } from './lib/hooks';
import { lazyWithRetry } from './lib/lazyWithRetry';

const Home = lazyWithRetry(() => import('./pages/Home'));
const Auth = lazyWithRetry(() => import('./pages/Auth'));
const Dashboard = lazyWithRetry(() => import('./pages/Dashboard'));
const Tournaments = lazyWithRetry(() => import('./pages/Tournaments'));
const TournamentDetail = lazyWithRetry(() => import('./pages/TournamentDetail'));
const Scoring = lazyWithRetry(() => import('./pages/Scoring'));
const Profile = lazyWithRetry(() => import('./pages/Profile'));
const Admin = lazyWithRetry(() => import('./pages/Admin'));

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) return <Loading />;
  if (!user) return <Navigate to="/login" state={{ from: location }} replace />;
  return <>{children}</>;
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <BrowserRouter>
        <Layout>
          <RouteErrorBoundary>
            <Suspense fallback={<Loading />}>
              <Routes>
                <Route path="/" element={<Home />} />
                <Route path="/login" element={<Auth />} />
                <Route path="/tournaments" element={<Tournaments />} />
                <Route
                  path="/dashboard"
                  element={
                    <ProtectedRoute>
                      <Dashboard />
                    </ProtectedRoute>
                  }
                />
                <Route path="/tournament/:id" element={<TournamentDetail />} />
                <Route
                  path="/scoring/:id"
                  element={
                    <ProtectedRoute>
                      <Scoring />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/profile"
                  element={
                    <ProtectedRoute>
                      <Profile />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/admin"
                  element={
                    <ProtectedRoute>
                      <Admin />
                    </ProtectedRoute>
                  }
                />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Suspense>
          </RouteErrorBoundary>
        </Layout>
      </BrowserRouter>
    </MotionConfig>
  );
}
