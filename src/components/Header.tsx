import React, { useState } from 'react';
import { Briefcase, Menu, User, X } from 'lucide-react';
import { useTrading } from '../context/TradingContext.tsx';
import type { AppTab } from '../types/trading.ts';
import { formatTimeAgo } from '../utils/format.ts';

const NAV_ITEMS: Array<{ id: AppTab; label: string }> = [
  { id: 'dashboard', label: 'Markets' },
  { id: 'futures', label: 'Futures' },
  { id: 'options', label: 'Options' },
  { id: 'strategies', label: 'Strategies' },
  { id: 'hedging', label: 'Hedging' },
  { id: 'portfolio', label: 'Portfolio' },
  { id: 'history', label: 'History' },
];

export const Header: React.FC = () => {
  const {
    activeTab,
    setActiveTab,
    authUser,
    account,
    setAuthModalOpen,
    setAccountModalOpen,
    feedSnapshot,
    activeBasket,
    basketOpen,
    setBasketOpen,
    setBasketMinimized,
  } = useTrading();
  const [mobileOpen, setMobileOpen] = useState(false);

  const statusColor =
    feedSnapshot.status === 'live'
      ? 'bg-[#00D68F]'
      : feedSnapshot.status === 'reconnecting' || feedSnapshot.status === 'connecting'
        ? 'bg-amber-400'
        : 'bg-[#FF4D5A]';

  const statusText =
    feedSnapshot.status === 'live'
      ? feedSnapshot.wsConnected
        ? 'Live WS'
        : 'Live REST'
      : feedSnapshot.status === 'reconnecting'
        ? 'Reconnecting'
        : feedSnapshot.status === 'stale'
          ? 'Stale'
          : feedSnapshot.status === 'connecting'
            ? 'Connecting'
            : 'Offline';

  return (
    <header className="sticky top-0 z-40 bg-[#080D14]/95 backdrop-blur border-b border-white/[0.08]">
      <div className="h-14 px-3 sm:px-4 lg:px-6 flex items-center justify-between gap-2 sm:gap-4 lg:gap-6">
        {/* Brand */}
        <button
          type="button"
          onClick={() => setActiveTab('dashboard')}
          className="font-display text-base sm:text-lg font-bold tracking-tight text-[#E8EDF5] whitespace-nowrap shrink-0 flex items-center gap-1.5 sm:gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3987FF] rounded"
        >
          <span>HedgeX</span>
          <span className="text-[#3987FF]">Pro</span>
        </button>

        {/* Primary nav */}
        <nav className="hidden lg:flex items-center gap-1 min-w-0 overflow-x-auto">
          {NAV_ITEMS.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`px-3 py-1.5 text-sm font-medium rounded-md whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'text-[#E8EDF5] bg-[#141F2B]'
                    : 'text-[#8995A5] hover:text-[#E8EDF5]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Right: Feed telemetry (live Delta feed status requested) + Account action */}
        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          <div
            className="hidden sm:flex items-center gap-2 text-xs text-[#8995A5] font-num whitespace-nowrap shrink-0"
            title={`Source: ${feedSnapshot.source}${feedSnapshot.lastUpdateAt ? ` · Last update ${new Date(feedSnapshot.lastUpdateAt).toLocaleTimeString()}` : ''}`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${statusColor}`} />
            <span>{statusText}</span>
            <span aria-hidden="true">·</span>
            <span>{formatTimeAgo(feedSnapshot.lastUpdateAt)}</span>
          </div>

          <button
            type="button"
            onClick={() => {
              if (!basketOpen) {
                setBasketOpen(true);
                setBasketMinimized(false);
              } else {
                setBasketMinimized(false);
              }
            }}
            title="Open Order Basket (Futures + Options)"
            className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
              basketOpen || activeBasket.legs.length > 0
                ? 'bg-[#3987FF]/15 border-[#3987FF]/50 text-[#E8EDF5]'
                : 'bg-[#141F2B] border-white/10 text-[#8995A5] hover:text-[#E8EDF5] hover:border-white/25'
            }`}
          >
            <Briefcase className="w-3.5 h-3.5 text-[#3987FF]" />
            <span className="hidden sm:inline">Basket</span>
            {activeBasket.legs.length > 0 && (
              <span className="font-num text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#3987FF] text-white leading-none">
                {activeBasket.legs.length}
              </span>
            )}
          </button>

          {authUser && account ? (
            <button
              type="button"
              onClick={() => setAccountModalOpen(true)}
              className="flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded-md bg-[#141F2B] border border-white/10 text-[#E8EDF5] hover:border-[#3987FF]/50 transition-colors whitespace-nowrap shrink-0"
            >
              <User className="w-3.5 h-3.5 text-[#3987FF]" />
              <span className="max-w-[110px] truncate">{account.displayName}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              className="px-4 py-1.5 text-xs font-semibold rounded-md bg-[#3987FF] text-white hover:bg-[#3987FF]/90 transition-colors whitespace-nowrap shrink-0"
            >
              Sign In
            </button>
          )}

          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            aria-label="Toggle navigation menu"
            className="lg:hidden p-1.5 rounded-md text-[#8995A5] hover:text-[#E8EDF5] hover:bg-[#141F2B]"
          >
            {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* Mobile menu */}
      {mobileOpen && (
        <nav className="lg:hidden border-t border-white/[0.08] bg-[#101823] px-4 py-2 grid grid-cols-2 gap-1">
          {NAV_ITEMS.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  setMobileOpen(false);
                }}
                className={`px-3 py-2 text-sm text-left font-medium rounded-md ${
                  active ? 'bg-[#141F2B] text-[#E8EDF5]' : 'text-[#8995A5] hover:text-[#E8EDF5]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>
      )}
    </header>
  );
};
