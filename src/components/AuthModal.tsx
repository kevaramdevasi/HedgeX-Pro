import React, { useState } from 'react';
import { X } from 'lucide-react';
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  if (!authModalOpen) return null;

  const friendlyError = (err: unknown): string => {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('operation-not-allowed')) {
      return 'Email/Password sign-in is not yet enabled in Firebase Console. Use Google Sign-In below, or enable Email/Password in Firebase Auth.';
    }
    if (msg.includes('invalid-credential') || msg.includes('wrong-password')) {
      return 'Invalid email or password.';
    }
    if (msg.includes('email-already-in-use')) {
      return 'An account with this email already exists.';
    }
    if (msg.includes('weak-password')) {
      return 'Password must be at least 6 characters.';
    }
    if (msg.includes('popup-closed-by-user')) {
      return 'Sign-in popup was closed before completing.';
    }
    return msg.replace(/^Firebase:\s*/i, '');
  };

  const handleGoogle = async () => {
    setError(null);
    setBusy(true);
    try {
      await signInWithGoogle();
      setAuthModalOpen(false);
      pushToast('success', 'Signed In', 'Your $10,000 paper trading account is ready.');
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
    setBusy(true);
    try {
      if (mode === 'login') {
        await signInWithEmail(email.trim(), password);
        setAuthModalOpen(false);
        pushToast('success', 'Signed In', 'Paper trading account synced.');
      } else if (mode === 'register') {
        await registerWithEmail(email.trim(), password, displayName);
        setAuthModalOpen(false);
        pushToast('success', 'Account Created', 'Credited $10,000.00 virtual USDT.');
      } else {
        await sendResetEmail(email.trim());
        setInfo('Password reset link sent. Check your inbox.');
      }
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="w-full max-w-md bg-[#141F2B] border border-white/10 rounded-lg p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-[#E8EDF5]">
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
            className="text-[#8995A5] hover:text-[#E8EDF5] p-1"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <button
          type="button"
          onClick={handleGoogle}
          disabled={busy}
          className="mt-5 w-full py-2.5 px-4 text-sm font-medium rounded-md bg-white text-[#080D14] hover:bg-slate-100 transition-colors disabled:opacity-60"
        >
          Continue with Google
        </button>

        <div className="my-4 flex items-center gap-3 text-[11px] text-[#8995A5]">
          <span className="h-px bg-white/10 flex-1" />
          <span>or email</span>
          <span className="h-px bg-white/10 flex-1" />
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          {mode === 'register' && (
            <div>
              <label className="block text-xs text-[#8995A5] mb-1">Display Name</label>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                required
                placeholder="Alex Morgan"
                className="w-full px-3 py-2 text-sm rounded-md bg-[#080D14] border border-white/10 text-[#E8EDF5] focus:outline-none focus:border-[#3987FF]"
              />
            </div>
          )}

          <div>
            <label className="block text-xs text-[#8995A5] mb-1">Email</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              placeholder="trader@example.com"
              className="w-full px-3 py-2 text-sm rounded-md bg-[#080D14] border border-white/10 text-[#E8EDF5] focus:outline-none focus:border-[#3987FF]"
            />
          </div>

          {mode !== 'reset' && (
            <div>
              <label className="block text-xs text-[#8995A5] mb-1">Password</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={6}
                placeholder="••••••••"
                className="w-full px-3 py-2 text-sm rounded-md bg-[#080D14] border border-white/10 text-[#E8EDF5] focus:outline-none focus:border-[#3987FF]"
              />
            </div>
          )}

          {error && <p className="text-xs text-[#FF4D5A] leading-relaxed">{error}</p>}
          {info && <p className="text-xs text-[#00D68F]">{info}</p>}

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
              <button type="button" onClick={() => setMode('register')} className="hover:text-[#E8EDF5]">
                Create account
              </button>
              <button type="button" onClick={() => setMode('reset')} className="hover:text-[#E8EDF5]">
                Forgot password?
              </button>
            </>
          ) : (
            <button type="button" onClick={() => setMode('login')} className="hover:text-[#E8EDF5]">
              Back to sign in
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
