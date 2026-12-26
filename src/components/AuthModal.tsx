import React, { useState } from 'react';
import { Eye, EyeOff, X } from 'lucide-react';
import {
  registerWithEmail,
  sendResetEmail,
  signInWithEmail,
  signInWithGoogle,
} from '../lib/firebase.ts';
import { useTrading } from '../context/TradingContext.tsx';

type Mode = 'login' | 'register' | 'reset';

export const AuthModal: React.FC = () => {
  const { authModalOpen, setAuthModalOpen, pushToast } = useTrading();
  const [mode, setMode] = useState<Mode>('login');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  if (!authModalOpen) return null;

  const switchMode = (next: Mode) => {
    setMode(next);
    setError(null);
    setInfo(null);
  };

  const friendlyError = (err: unknown): string => {
    const code = (err as { code?: string })?.code ?? '';
    const msg = err instanceof Error ? err.message : String(err);
    const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';

    if (code === 'auth/unauthorized-domain' || msg.includes('unauthorized-domain')) {
      return `Domain "${host}" is not authorized in Firebase Console yet. Add "${host}" under Firebase → Authentication → Settings → Authorized domains, then retry.`;
    }
    if (code === 'auth/operation-not-allowed' || msg.includes('operation-not-allowed')) {
      return 'Email/Password sign-in is disabled in Firebase Console. Enable Email/Password in Firebase Auth or use Continue with Google.';
    }
    if (
      code === 'auth/invalid-credential' ||
      code === 'auth/wrong-password' ||
      code === 'auth/user-not-found' ||
      msg.includes('invalid-credential') ||
      msg.includes('wrong-password')
    ) {
      return 'Invalid email or password. Double-check or create a new account.';
    }
    if (code === 'auth/invalid-email' || msg.includes('invalid-email')) {
      return 'Please enter a valid email address (no extra spaces).';
    }
    if (code === 'auth/email-already-in-use' || msg.includes('email-already-in-use')) {
      return 'An account with this email already exists. Switch to Sign In.';
    }
    if (code === 'auth/weak-password' || msg.includes('weak-password')) {
      return 'Password must be at least 6 characters.';
    }
    if (code === 'auth/popup-closed-by-user' || msg.includes('popup-closed-by-user')) {
      return 'Google sign-in window was closed. Please try again.';
    }
    if (code === 'auth/popup-blocked' || msg.includes('popup-blocked')) {
      return 'Popup was blocked by your mobile browser. Allow popups or sign in with email below.';
    }
    if (code === 'auth/network-request-failed' || msg.includes('network-request-failed')) {
      return 'Network error. Check your mobile internet connection and try again.';
    }
    if (code === 'auth/too-many-requests' || msg.includes('too-many-requests')) {
      return 'Too many attempts. Wait a minute and try again.';
    }
    return msg.replace(/^Firebase:\s*/i, '');
  };

  const handleGoogle = async () => {
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      const flow = await signInWithGoogle();
      if (flow === 'popup') {
        setAuthModalOpen(false);
        pushToast('success', 'Signed In', 'Your $10,000 paper trading account is ready.');
      }
      // If flow === 'redirect', browser navigates to Google sign-in and returns automatically
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      setError('Please enter your email address.');
      return;
    }
    setBusy(true);
    try {
      if (mode === 'login') {
        await signInWithEmail(cleanEmail, password);
        setAuthModalOpen(false);
        pushToast('success', 'Signed In', 'Paper trading account synced.');
      } else if (mode === 'register') {
        await registerWithEmail(cleanEmail, password, displayName.trim());
        setAuthModalOpen(false);
        pushToast('success', 'Account Created', 'Credited $10,000.00 virtual USDT.');
      } else {
        await sendResetEmail(cleanEmail);
        setInfo('Password reset link sent. Check your inbox (and spam folder).');
      }
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex items-start sm:items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div className="my-auto w-full max-w-md max-h-[calc(100dvh-1.5rem)] overflow-y-auto bg-[#141F2B] border border-white/10 rounded-lg p-5 sm:p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="auth-modal-title" className="font-display text-lg font-semibold text-[#E8EDF5]">
              {mode === 'login'
                ? 'Sign in to HedgeX Pro'
                : mode === 'register'
                  ? 'Create Paper Account'
                  : 'Reset Password'}
            </h2>
            <p className="text-xs text-[#8995A5] mt-1">
              Paper trading only · $10,000 virtual USDT · No real funds
            </p>
          </div>
          <button
            type="button"
            onClick={() => setAuthModalOpen(false)}
            className="text-[#8995A5] hover:text-[#E8EDF5] p-1.5 -mr-1 -mt-1 shrink-0"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Clear mobile-friendly top tab toggle */}
        {mode !== 'reset' && (
          <div className="mt-4 grid grid-cols-2 gap-1 p-1 bg-[#080D14] rounded-md border border-white/10">
            <button
              type="button"
              onClick={() => switchMode('login')}
              className={`py-2 text-xs font-semibold rounded transition-colors ${
                mode === 'login' ? 'bg-[#3987FF] text-white' : 'text-[#8995A5] hover:text-[#E8EDF5]'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => switchMode('register')}
              className={`py-2 text-xs font-semibold rounded transition-colors ${
                mode === 'register' ? 'bg-[#3987FF] text-white' : 'text-[#8995A5] hover:text-[#E8EDF5]'
              }`}
            >
              Create Account
            </button>
          </div>
        )}

        <button
          type="button"
          onClick={handleGoogle}
          disabled={busy}
          className="mt-4 w-full py-2.5 px-4 text-sm font-medium rounded-md bg-white text-[#080D14] hover:bg-slate-100 active:bg-slate-200 transition-colors disabled:opacity-60"
        >
          {busy ? 'Please wait...' : 'Continue with Google'}
        </button>

        <div className="my-3.5 flex items-center gap-3 text-[11px] text-[#8995A5]">
          <span className="h-px bg-white/10 flex-1" />
          <span>or email</span>
          <span className="h-px bg-white/10 flex-1" />
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          {mode === 'register' && (
            <div>
              <label htmlFor="auth-name" className="block text-xs text-[#8995A5] mb-1">
                Display Name
              </label>
              <input
                id="auth-name"
                type="text"
                autoComplete="name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                required
                placeholder="Your Name"
                className="w-full px-3 py-2.5 text-base sm:text-sm rounded-md bg-[#080D14] border border-white/10 text-[#E8EDF5] focus:outline-none focus:border-[#3987FF]"
              />
            </div>
          )}

          <div>
            <label htmlFor="auth-email" className="block text-xs text-[#8995A5] mb-1">
              Email
            </label>
            <input
              id="auth-email"
              type="email"
              inputMode="email"
              autoComplete="email"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              placeholder="trader@example.com"
              className="w-full px-3 py-2.5 text-base sm:text-sm rounded-md bg-[#080D14] border border-white/10 text-[#E8EDF5] focus:outline-none focus:border-[#3987FF]"
            />
          </div>

          {mode !== 'reset' && (
            <div>
              <label htmlFor="auth-password" className="block text-xs text-[#8995A5] mb-1">
                Password
              </label>
              <div className="relative">
                <input
                  id="auth-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={6}
                  placeholder="Min 6 characters"
                  className="w-full pl-3 pr-10 py-2.5 text-base sm:text-sm rounded-md bg-[#080D14] border border-white/10 text-[#E8EDF5] focus:outline-none focus:border-[#3987FF]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#8995A5] hover:text-[#E8EDF5]"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
          )}

          {error && (
            <div className="text-xs text-[#FF4D5A] bg-[#FF4D5A]/10 border border-[#FF4D5A]/30 rounded-md px-3 py-2 leading-relaxed">
              {error}
            </div>
          )}
          {info && (
            <div className="text-xs text-[#00D68F] bg-[#00D68F]/10 border border-[#00D68F]/30 rounded-md px-3 py-2">
              {info}
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full py-2.5 text-sm font-semibold rounded-md bg-[#3987FF] text-white hover:bg-[#3987FF]/90 transition-colors disabled:opacity-60"
          >
            {busy
              ? 'Please wait...'
              : mode === 'login'
                ? 'Sign In'
                : mode === 'register'
                  ? 'Create Account ($10,000 Virtual)'
                  : 'Send Reset Link'}
          </button>
        </form>

        <div className="mt-4 flex items-center justify-between text-xs text-[#8995A5]">
          {mode === 'login' ? (
            <>
              <button type="button" onClick={() => switchMode('register')} className="hover:text-[#E8EDF5] py-1">
                Need an account? Sign up
              </button>
              <button type="button" onClick={() => switchMode('reset')} className="hover:text-[#E8EDF5] py-1">
                Forgot password?
              </button>
            </>
          ) : (
            <button type="button" onClick={() => switchMode('login')} className="hover:text-[#E8EDF5] py-1">
              Back to sign in
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
