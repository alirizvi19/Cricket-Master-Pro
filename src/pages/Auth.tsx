import { auth, db } from '@/src/lib/firebase';
import {
  GoogleAuthProvider,
  signInWithPopup,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
} from 'firebase/auth';
import { doc, setDoc, getDoc } from 'firebase/firestore';
import React, { useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { motion } from 'motion/react';
import { LogIn, UserPlus, Mail, Lock, AlertCircle, User } from 'lucide-react';

const PENDING_REDIRECT_KEY = 'cricmaster_pending_redirect';

function getPostAuthDestination(locationState: any): string {
  const stateFrom = locationState?.from;
  if (stateFrom?.pathname && typeof stateFrom.pathname === 'string') {
    const search = typeof stateFrom.search === 'string' ? stateFrom.search : '';
    const candidate = `${stateFrom.pathname}${search}`;
    if (candidate.startsWith('/') && !candidate.startsWith('//')) {
      return candidate;
    }
  }
  try {
    const stored = sessionStorage.getItem(PENDING_REDIRECT_KEY);
    if (stored && stored.startsWith('/') && !stored.startsWith('//')) {
      return stored;
    }
  } catch {
    // Ignore storage errors in restricted browsing modes
  }
  return '/dashboard';
}

export default function Auth() {
  const [isLogin, setIsLogin] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const redirectAfterAuth = () => {
    const destination = getPostAuthDestination(location.state);
    try {
      sessionStorage.removeItem(PENDING_REDIRECT_KEY);
    } catch {
      // Ignore storage errors
    }
    navigate(destination, { replace: true });
  };

  const handleGoogleSignIn = async () => {
    setError('');
    try {
      const provider = new GoogleAuthProvider();
      const result = await signInWithPopup(auth, provider);
      const user = result.user;

      const userDoc = await getDoc(doc(db, 'users', user.uid));
      if (!userDoc.exists()) {
        await setDoc(doc(db, 'users', user.uid), {
          uid: user.uid,
          email: user.email,
          displayName: user.displayName || user.email?.split('@')[0] || 'User',
          role: 'user',
          createdAt: new Date().toISOString(),
        });
      }
      redirectAfterAuth();
    } catch (err: any) {
      if (err.code === 'auth/popup-closed-by-user') return;
      setError(err.message);
    }
  };

  const handleAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');

    try {
      if (isLogin) {
        await signInWithEmailAndPassword(auth, email, password);
      } else {
        const result = await createUserWithEmailAndPassword(auth, email, password);
        await setDoc(doc(db, 'users', result.user.uid), {
          uid: result.user.uid,
          email: result.user.email,
          displayName: displayName || email.split('@')[0],
          role: 'user',
          createdAt: new Date().toISOString(),
        });
      }
      redirectAfterAuth();
    } catch (err: any) {
      console.error(err);
      if (err.code === 'auth/invalid-credential' || String(err.message).includes('invalid-credential')) {
        setError('Invalid email or password. If you signed up with Google before, use "Continue with Google".');
      } else if (err.code === 'auth/user-not-found') {
        setError('No account found with this email. Please sign up.');
      } else if (err.code === 'auth/wrong-password') {
        setError('Incorrect password. Please try again.');
      } else {
        setError(String(err.message || 'Authentication failed').replace('Firebase: ', ''));
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-md mx-auto py-8 md:py-12 px-4">
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2 }}
        className="bg-bg-secondary border border-border-main rounded-xl p-6 sm:p-8"
      >
        <div className="text-center mb-6">
          <h1 className="text-2xl md:text-[32px] font-bold tracking-tight text-text-primary">
            {isLogin ? 'Sign in' : 'Create account'}
          </h1>
          <p className="text-sm text-text-dim mt-1">
            {isLogin ? 'Sign in to manage tournaments and score matches.' : 'Create your CricMaster Pro account.'}
          </p>
        </div>

        {error && (
          <div
            className="mb-5 p-3.5 bg-red-500/10 text-red-300 rounded-lg flex items-start gap-2.5 text-sm border border-red-500/30"
            role="alert"
          >
            <AlertCircle size={18} className="shrink-0 mt-0.5" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleAuth} className="space-y-4">
          {!isLogin && (
            <div className="space-y-1.5">
              <label htmlFor="auth-display-name" className="block text-xs font-medium text-text-secondary">
                Display name
              </label>
              <div className="relative">
                <User className="absolute left-3 top-1/2 -translate-y-1/2 text-text-dim" size={18} aria-hidden="true" />
                <input
                  id="auth-display-name"
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="w-full min-h-[44px] pl-10 pr-4 bg-bg-main border border-border-main text-base text-text-primary rounded-lg focus:border-brand transition-colors"
                  placeholder="Your name"
                  required={!isLogin}
                />
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor="auth-email" className="block text-xs font-medium text-text-secondary">
              Email
            </label>
            <div className="relative">
              <Mail className="absolute left-3 top-1/2 -translate-y-1/2 text-text-dim" size={18} aria-hidden="true" />
              <input
                id="auth-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full min-h-[44px] pl-10 pr-4 bg-bg-main border border-border-main text-base text-text-primary rounded-lg focus:border-brand transition-colors"
                placeholder="you@example.com"
                required
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="auth-password" className="block text-xs font-medium text-text-secondary">
              Password
            </label>
            <div className="relative">
              <Lock className="absolute left-3 top-1/2 -translate-y-1/2 text-text-dim" size={18} aria-hidden="true" />
              <input
                id="auth-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full min-h-[44px] pl-10 pr-4 bg-bg-main border border-border-main text-base text-text-primary rounded-lg focus:border-brand transition-colors"
                placeholder="Enter password"
                required
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full min-h-[44px] bg-brand hover:bg-brand-hover text-black rounded-lg text-sm font-semibold transition-colors disabled:opacity-50 disabled:pointer-events-none flex items-center justify-center gap-2"
          >
            {loading ? (
              'Please wait...'
            ) : isLogin ? (
              <>
                <LogIn size={18} aria-hidden="true" /> Sign in
              </>
            ) : (
              <>
                <UserPlus size={18} aria-hidden="true" /> Sign up
              </>
            )}
          </button>
        </form>

        <div className="my-6 flex items-center gap-3">
          <div className="h-px flex-1 bg-border-main" />
          <span className="text-xs text-text-dim">or</span>
          <div className="h-px flex-1 bg-border-main" />
        </div>

        <button
          type="button"
          onClick={handleGoogleSignIn}
          className="w-full min-h-[44px] bg-bg-surface hover:bg-border-strong border border-border-main text-text-primary rounded-lg text-sm font-medium transition-colors flex items-center justify-center gap-2.5"
        >
          <img
            src="https://www.google.com/favicon.ico"
            alt=""
            width={18}
            height={18}
            loading="lazy"
            className="w-4.5 h-4.5"
          />
          Continue with Google
        </button>

        <p className="mt-6 text-center text-sm text-text-dim">
          {isLogin ? "Don't have an account?" : 'Already have an account?'}
          <button
            type="button"
            onClick={() => {
              setIsLogin(!isLogin);
              setError('');
            }}
            className="ml-2 font-semibold text-brand hover:text-brand-hover"
          >
            {isLogin ? 'Sign up' : 'Sign in'}
          </button>
        </p>
      </motion.div>
    </div>
  );
}
