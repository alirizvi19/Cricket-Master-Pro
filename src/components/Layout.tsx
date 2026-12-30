import React, { useState, useEffect } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import {
  Trophy,
  LogOut,
  User,
  Menu,
  X,
  LayoutDashboard,
  Shield,
  LogIn,
  Radio,
  ExternalLink,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { auth } from '@/src/lib/firebase';
import { useAuth } from '@/src/lib/hooks';
import { NotificationsProvider, useSharedNotifications, Notification } from '@/src/lib/notifications';
import NotificationBell from './NotificationBell';
import PWAUpdateBar from './PWAUpdateBar';

function LayoutInner({ children }: { children: React.ReactNode }) {
  const { user, dbUser, isAdmin } = useAuth();
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();

  const { notifications } = useSharedNotifications();
  const [activeToast, setActiveToast] = useState<Notification | null>(null);
  const [lastShownNotificationId, setLastShownNotificationId] = useState<string | null>(null);

  const isScoringPage = location.pathname.startsWith('/scoring/');

  useEffect(() => {
    if (isScoringPage && activeToast) {
      setActiveToast(null);
    }
  }, [isScoringPage, activeToast]);

  useEffect(() => {
    if (notifications.length > 0) {
      const topNotification = notifications[0];
      const isNew =
        !topNotification.read &&
        topNotification.type === 'match_start' &&
        topNotification.id !== lastShownNotificationId;

      const createdTime = new Date(topNotification.createdAt).getTime();
      const isRecent = Date.now() - createdTime < 20000;
      const isSameMatchScoringPage =
        Boolean(topNotification.matchId) &&
        location.pathname === `/scoring/${topNotification.matchId}`;

      if (isNew && isRecent) {
        setLastShownNotificationId(topNotification.id);
        if (isSameMatchScoringPage || isScoringPage) {
          return;
        }
        setActiveToast(topNotification);

        const timer = setTimeout(() => {
          setActiveToast(null);
        }, 6000);
        return () => clearTimeout(timer);
      }
    }
  }, [notifications, lastShownNotificationId, location.pathname, isScoringPage]);

  const handleLogout = async () => {
    await auth.signOut();
    navigate('/login');
  };

  const navLinkClass = (path: string) =>
    `min-h-[44px] inline-flex items-center gap-2 px-3 rounded-lg text-sm font-medium transition-colors ${
      location.pathname === path
        ? 'text-text-primary bg-bg-surface'
        : 'text-text-dim hover:text-text-primary hover:bg-bg-elevated'
    }`;

  const avatarSrc = dbUser?.photoUrl || user?.photoURL || '';

  return (
    <div className="min-h-screen bg-bg-main text-text-primary font-sans overflow-x-clip relative">
      {/* Real-time match start toast */}
      <AnimatePresence>
        {activeToast && (
          <motion.div
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
            className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] right-4 md:bottom-6 md:right-6 z-[100] w-[calc(100vw-32px)] sm:w-96 max-w-[calc(100vw-2rem)] bg-bg-secondary border border-border-strong rounded-xl p-4 shadow-xl flex gap-3"
            role="status"
            aria-live="polite"
          >
            <div className="w-9 h-9 shrink-0 bg-red-500/15 text-red-300 border border-red-500/30 rounded-lg flex items-center justify-center">
              <Radio className="w-4 h-4" aria-hidden="true" />
            </div>
            <div className="flex-1 min-w-0 pr-8">
              <h4 className="text-sm font-semibold text-text-primary mb-0.5">Match is live</h4>
              <p className="text-sm text-text-secondary leading-snug mb-3">{activeToast.message}</p>
              <button
                type="button"
                onClick={() => {
                  navigate(`/scoring/${activeToast.matchId}`);
                  setActiveToast(null);
                }}
                className="min-h-[36px] inline-flex items-center gap-1.5 text-xs font-semibold text-black bg-brand px-3 py-1.5 rounded-md hover:bg-brand-hover transition-colors"
              >
                Open scorecard <ExternalLink size={12} aria-hidden="true" />
              </button>
            </div>
            <button
              type="button"
              onClick={() => setActiveToast(null)}
              aria-label="Dismiss notification"
              className="absolute top-2 right-2 w-9 h-9 flex items-center justify-center rounded-lg text-text-dim hover:text-text-primary hover:bg-bg-surface transition-colors"
            >
              <X size={16} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Navigation */}
      <header className="sticky top-0 z-50 bg-bg-secondary/95 backdrop-blur-sm border-b border-border-main pt-safe">
        <nav aria-label="Primary navigation" className="max-w-7xl mx-auto px-4 md:px-6 h-16 flex items-center justify-between gap-3 sm:gap-4">
          <Link to="/" className="min-h-[44px] inline-flex items-center gap-2.5 shrink-0">
            <div className="w-8 h-8 bg-brand rounded-md flex items-center justify-center">
              <Trophy className="text-black w-4.5 h-4.5" aria-hidden="true" />
            </div>
            <span className="font-bold tracking-tight text-lg text-text-primary">
              CricMaster <span className="text-brand">Pro</span>
            </span>
          </Link>

          {/* Desktop Nav */}
          <div className="hidden md:flex items-center gap-2">
            <Link to="/tournaments" className={navLinkClass('/tournaments')}>
              Tournaments
            </Link>
            {user && (
              <Link to="/dashboard" className={navLinkClass('/dashboard')}>
                <LayoutDashboard size={16} aria-hidden="true" />
                Dashboard
              </Link>
            )}
            {isAdmin && (
              <Link to="/admin" className={navLinkClass('/admin')}>
                <Shield size={16} className="text-brand" aria-hidden="true" />
                Admin
              </Link>
            )}

            {user ? (
              <div className="flex items-center gap-2 border-l border-border-main pl-4 ml-2">
                <NotificationBell />

                <Link
                  to="/profile"
                  className="min-h-[44px] inline-flex items-center gap-2.5 px-2.5 rounded-lg hover:bg-bg-elevated transition-colors"
                >
                  <div className="w-8 h-8 rounded-full bg-bg-surface border border-border-main flex items-center justify-center overflow-hidden shrink-0">
                    {avatarSrc ? (
                      <img
                        src={avatarSrc}
                        alt={user.displayName || 'Profile'}
                        width={32}
                        height={32}
                        loading="lazy"
                        className="w-full h-full object-cover"
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <User size={15} className="text-text-secondary" aria-hidden="true" />
                    )}
                  </div>
                  <span className="text-sm font-medium text-text-primary max-w-[140px] truncate">
                    {user.displayName || user.email?.split('@')[0]}
                  </span>
                </Link>

                <button
                  type="button"
                  onClick={handleLogout}
                  aria-label="Sign out"
                  title="Sign out"
                  className="w-11 h-11 inline-flex items-center justify-center rounded-lg text-text-dim hover:text-red-300 hover:bg-bg-elevated transition-colors"
                >
                  <LogOut size={18} aria-hidden="true" />
                </button>
              </div>
            ) : (
              <Link
                to="/login"
                className="ml-2 min-h-[44px] inline-flex items-center justify-center bg-brand text-black px-5 rounded-lg text-sm font-semibold hover:bg-brand-hover transition-colors"
              >
                Sign in
              </Link>
            )}
          </div>

          {/* Mobile actions */}
          <div className="md:hidden flex items-center gap-1">
            {user && <NotificationBell />}
            <button
              type="button"
              aria-label={isMenuOpen ? 'Close menu' : 'Open menu'}
              aria-expanded={isMenuOpen}
              className="w-11 h-11 inline-flex items-center justify-center rounded-lg text-text-secondary hover:text-text-primary hover:bg-bg-elevated transition-colors"
              onClick={() => setIsMenuOpen(!isMenuOpen)}
            >
              {isMenuOpen ? <X size={20} /> : <Menu size={20} />}
            </button>
          </div>
        </nav>
      </header>

      {/* Mobile Drawer */}
      <AnimatePresence>
        {isMenuOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15 }}
              onClick={() => setIsMenuOpen(false)}
              className="fixed inset-0 z-[60] bg-black/60 md:hidden"
            />

            <motion.div
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
              className="fixed right-0 top-0 bottom-0 w-4/5 max-w-xs z-[70] bg-bg-secondary border-l border-border-main shadow-2xl flex flex-col overflow-y-auto pt-safe pb-safe md:hidden"
              role="dialog"
              aria-modal="true"
              aria-label="Mobile menu"
            >
              <div className="p-4 flex flex-col flex-1 justify-between gap-6">
                <div>
                  <div className="flex items-center justify-between mb-6 pb-3 border-b border-border-main">
                    <span className="font-semibold text-base text-text-primary">Menu</span>
                    <button
                      type="button"
                      onClick={() => setIsMenuOpen(false)}
                      aria-label="Close menu"
                      className="w-11 h-11 inline-flex items-center justify-center rounded-lg text-text-dim hover:text-text-primary hover:bg-bg-surface transition-colors"
                    >
                      <X size={20} />
                    </button>
                  </div>

                  {user ? (
                    <div className="bg-bg-elevated border border-border-main rounded-xl p-3.5 mb-5">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-full bg-bg-surface border border-border-main flex items-center justify-center overflow-hidden shrink-0">
                          {avatarSrc ? (
                            <img
                              src={avatarSrc}
                              alt={user.displayName || 'Profile'}
                              width={40}
                              height={40}
                              loading="lazy"
                              className="w-full h-full object-cover"
                              referrerPolicy="no-referrer"
                            />
                          ) : (
                            <User className="text-text-secondary w-5 h-5" aria-hidden="true" />
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-semibold text-text-primary truncate">
                            {user.displayName || user.email?.split('@')[0]}
                          </div>
                          <div className="text-xs text-text-dim truncate">{user.email}</div>
                        </div>
                      </div>
                      {isAdmin && (
                        <div className="mt-2.5 inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-xs font-medium bg-brand-muted text-amber-300 border border-brand-border">
                          <Shield size={12} aria-hidden="true" /> Admin
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="bg-bg-elevated border border-border-main rounded-xl p-4 mb-5">
                      <p className="text-sm text-text-secondary mb-3">
                        Sign in to manage tournaments, keep scores, and view your stats.
                      </p>
                      <Link
                        to="/login"
                        onClick={() => setIsMenuOpen(false)}
                        className="w-full min-h-[44px] bg-brand hover:bg-brand-hover text-black rounded-lg flex items-center justify-center gap-2 font-semibold text-sm transition-colors"
                      >
                        <LogIn size={16} aria-hidden="true" /> Sign in
                      </Link>
                    </div>
                  )}

                  <div className="flex flex-col gap-1">
                    <Link
                      to="/tournaments"
                      onClick={() => setIsMenuOpen(false)}
                      className="min-h-[44px] flex items-center gap-3 px-3 rounded-lg text-sm font-medium text-text-secondary hover:text-text-primary hover:bg-bg-elevated transition-colors"
                    >
                      <Trophy size={18} className="text-text-dim" aria-hidden="true" />
                      <span>Tournaments</span>
                    </Link>

                    {user && (
                      <Link
                        to="/dashboard"
                        onClick={() => setIsMenuOpen(false)}
                        className="min-h-[44px] flex items-center gap-3 px-3 rounded-lg text-sm font-medium text-text-secondary hover:text-text-primary hover:bg-bg-elevated transition-colors"
                      >
                        <LayoutDashboard size={18} className="text-text-dim" aria-hidden="true" />
                        <span>Dashboard</span>
                      </Link>
                    )}

                    {isAdmin && (
                      <Link
                        to="/admin"
                        onClick={() => setIsMenuOpen(false)}
                        className="min-h-[44px] flex items-center gap-3 px-3 rounded-lg text-sm font-medium text-amber-300 hover:bg-brand-muted transition-colors"
                      >
                        <Shield size={18} aria-hidden="true" />
                        <span>Admin</span>
                      </Link>
                    )}

                    {user && (
                      <Link
                        to="/profile"
                        onClick={() => setIsMenuOpen(false)}
                        className="min-h-[44px] flex items-center gap-3 px-3 rounded-lg text-sm font-medium text-text-secondary hover:text-text-primary hover:bg-bg-elevated transition-colors"
                      >
                        <User size={18} className="text-text-dim" aria-hidden="true" />
                        <span>Profile</span>
                      </Link>
                    )}
                  </div>
                </div>

                {user && (
                  <div className="pt-4 border-t border-border-main">
                    <button
                      type="button"
                      onClick={() => {
                        setIsMenuOpen(false);
                        handleLogout();
                      }}
                      className="w-full min-h-[44px] flex items-center justify-center gap-2 px-4 rounded-lg text-sm font-medium text-red-300 hover:bg-red-500/10 transition-colors border border-red-500/20"
                    >
                      <LogOut size={16} aria-hidden="true" /> Sign out
                    </button>
                  </div>
                )}
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      <main className="w-full min-h-[calc(100vh-64px)]">{children}</main>
      <PWAUpdateBar />
    </div>
  );
}

export default function Layout({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  return (
    <NotificationsProvider userId={user?.uid}>
      <LayoutInner>{children}</LayoutInner>
    </NotificationsProvider>
  );
}
