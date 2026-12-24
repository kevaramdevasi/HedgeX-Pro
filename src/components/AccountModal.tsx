import React, { useState, useEffect } from 'react';
import { LogOut, RotateCcw, X } from 'lucide-react';
import { logOut } from '../lib/firebase.ts';
import { useTrading } from '../context/TradingContext.tsx';
import { formatDateTime, formatUsd } from '../utils/format.ts';

export const AccountModal: React.FC = () => {
  const {
    accountModalOpen,
    setAccountModalOpen,
    account,
    accountSummary,
    savePreferences,
    resetAccount,
    pushToast,
  } = useTrading();

  const [displayName, setDisplayName] = useState(account?.displayName ?? '');
  const [defaultLeverage, setDefaultLeverage] = useState(account?.defaultLeverage ?? 10);
  const [slippageBps, setSlippageBps] = useState(account?.slippageBps ?? 2);
  const [triggerPriceType, setTriggerPriceType] = useState<'mark' | 'last'>(account?.triggerPriceType ?? 'mark');
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    if (account) {
      setDisplayName(account.displayName);
      setDefaultLeverage(account.defaultLeverage);
      setSlippageBps(account.slippageBps);
      setTriggerPriceType(account.triggerPriceType);
    }
  }, [account]);

  if (!accountModalOpen || !account) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await savePreferences({
      displayName: displayName.trim() || account.displayName,
      defaultLeverage: Math.min(200, Math.max(1, Number(defaultLeverage) || 10)),
      slippageBps: Math.min(200, Math.max(0, Number(slippageBps) || 0)),
      triggerPriceType,
    });
  };

  const handleLogout = async () => {
    await logOut();
    setAccountModalOpen(false);
    pushToast('info', 'Signed Out', 'You have signed out of HedgeX Pro.');
  };

  const handleReset = async () => {
    if (!confirmReset) {
      setConfirmReset(true);
      return;
    }
    await resetAccount();
    setConfirmReset(false);
    setAccountModalOpen(false);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="w-full max-w-lg bg-[#141F2B] border border-white/10 rounded-lg p-6 max-h-[90vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-[#E8EDF5]">Account Profile & Settings</h2>
            <p className="text-xs text-[#8995A5] mt-0.5 font-num">
              {account.traderId} · Joined {formatDateTime(account.createdAt)}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setConfirmReset(false);
              setAccountModalOpen(false);
            }}
            className="text-[#8995A5] hover:text-[#E8EDF5] p-1"
            aria-label="Close account modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 p-3 rounded-md bg-[#080D14] border border-white/[0.06] text-xs">
          <div>
            <div className="text-[#8995A5]">Email</div>
            <div className="text-[#E8EDF5] truncate mt-0.5">{account.email}</div>
          </div>
          <div>
            <div className="text-[#8995A5]">Unique User ID</div>
            <div className="font-num text-[#E8EDF5] truncate mt-0.5">{account.uid.slice(0, 16)}...</div>
          </div>
          <div>
            <div className="text-[#8995A5]">Initial Virtual Balance</div>
            <div className="font-num text-[#E8EDF5] mt-0.5">{formatUsd(account.initialBalance)}</div>
          </div>
          <div>
            <div className="text-[#8995A5]">Current Equity</div>
            <div className="font-num text-[#00D68F] mt-0.5">{formatUsd(accountSummary.totalEquity)}</div>
          </div>
        </div>

        <form onSubmit={handleSave} className="mt-5 space-y-4">
          <div>
            <label className="block text-xs text-[#8995A5] mb-1">Display Name</label>
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              maxLength={100}
              className="w-full px-3 py-2 text-sm rounded-md bg-[#080D14] border border-white/10 text-[#E8EDF5] focus:outline-none focus:border-[#3987FF]"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-[#8995A5] mb-1">Default Leverage (x)</label>
              <input
                type="number"
                min={1}
                max={200}
                value={defaultLeverage}
                onChange={(e) => setDefaultLeverage(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-num rounded-md bg-[#080D14] border border-white/10 text-[#E8EDF5] focus:outline-none focus:border-[#3987FF]"
              />
            </div>
            <div>
              <label className="block text-xs text-[#8995A5] mb-1">Simulated Slippage (bps)</label>
              <input
                type="number"
                min={0}
                max={200}
                step={0.5}
                value={slippageBps}
                onChange={(e) => setSlippageBps(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-num rounded-md bg-[#080D14] border border-white/10 text-[#E8EDF5] focus:outline-none focus:border-[#3987FF]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs text-[#8995A5] mb-1">Default SL/TP Trigger Price</label>
            <div className="grid grid-cols-2 gap-2">
              {(['mark', 'last'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTriggerPriceType(t)}
                  className={`py-2 text-xs font-medium rounded-md border transition-colors ${
                    triggerPriceType === t
                      ? 'bg-[#3987FF]/15 border-[#3987FF] text-[#E8EDF5]'
                      : 'bg-[#080D14] border-white/10 text-[#8995A5] hover:text-[#E8EDF5]'
                  }`}
                >
                  {t === 'mark' ? 'Mark Price (Recommended)' : 'Last Traded Price'}
                </button>
              ))}
            </div>
          </div>

          <button
            type="submit"
            className="w-full py-2 text-sm font-semibold rounded-md bg-[#3987FF] text-white hover:bg-[#3987FF]/90 transition-colors"
          >
            Save Preferences
          </button>
        </form>

        <div className="mt-5 pt-4 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={handleReset}
            className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors ${
              confirmReset
                ? 'bg-[#FF4D5A] border-[#FF4D5A] text-white'
                : 'border-[#FF4D5A]/40 text-[#FF4D5A] hover:bg-[#FF4D5A]/10'
            }`}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{confirmReset ? 'Confirm Reset to $10,000' : 'Reset Paper Account'}</span>
          </button>

          <button
            type="button"
            onClick={handleLogout}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-[#080D14] border border-white/10 text-[#E8EDF5] hover:border-white/25 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </div>
    </div>
  );
};
