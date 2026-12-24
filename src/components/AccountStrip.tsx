import React, { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useTrading } from '../context/TradingContext.tsx';
import { formatPct, formatUsd } from '../utils/format.ts';

export const AccountStrip: React.FC = () => {
  const { accountSummary, refreshBalance, authUser } = useTrading();
  const [refreshing, setRefreshing] = useState(false);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshBalance();
    } finally {
      setTimeout(() => setRefreshing(false), 350);
    }
  };

  const todayColor = accountSummary.todayPnl >= 0 ? 'text-[#00D68F]' : 'text-[#FF4D5A]';
  const totalColor = accountSummary.totalPnl >= 0 ? 'text-[#00D68F]' : 'text-[#FF4D5A]';

  const metrics = [
    {
      label: 'Wallet Balance',
      value: formatUsd(accountSummary.walletBalance),
      sub: authUser ? 'Paper USDT' : 'Sign in to trade',
      color: 'text-[#E8EDF5]',
    },
    {
      label: 'Total Equity',
      value: formatUsd(accountSummary.totalEquity),
      sub: `Exp ${formatUsd(accountSummary.totalExposure, 0)}`,
      color: 'text-[#E8EDF5]',
    },
    {
      label: 'Available Margin',
      value: formatUsd(accountSummary.availableMargin),
      sub: `Avail Bal ${formatUsd(accountSummary.availableBalance)}`,
      color: 'text-[#E8EDF5]',
    },
    {
      label: 'Used Margin',
      value: formatUsd(accountSummary.usedMargin),
      sub: `Util ${formatPct(accountSummary.marginUtilizationPct, 1, false)}`,
      color: accountSummary.marginUtilizationPct >= 75 ? 'text-[#FF4D5A]' : 'text-[#E8EDF5]',
    },
    {
      label: "Today's P&L",
      value: formatUsd(accountSummary.todayPnl, 2, true),
      sub: 'Since UTC 00:00',
      color: todayColor,
    },
    {
      label: 'Total P&L',
      value: formatUsd(accountSummary.totalPnl, 2, true),
      sub: `Real ${formatUsd(accountSummary.realizedPnl, 2, true)}`,
      color: totalColor,
    },
  ];

  return (
    <div className="bg-[#101823] border-b border-white/[0.07] px-4 lg:px-6 py-2.5">
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-x-6 gap-y-2 flex-1">
          {metrics.map((m) => (
            <div key={m.label} className="min-w-0">
              <div className="text-[11px] text-[#8995A5] truncate">{m.label}</div>
              <div className={`font-num text-sm font-semibold ${m.color} truncate`}>{m.value}</div>
              <div className="font-num text-[10px] text-[#8995A5] truncate">{m.sub}</div>
            </div>
          ))}
        </div>
        <button
          type="button"
          onClick={handleRefresh}
          className="self-start xl:self-center flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-[#141F2B] border border-white/10 text-[#E8EDF5] hover:border-[#3987FF]/60 transition-colors whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-[#3987FF] ${refreshing ? 'animate-spin' : ''}`} />
          <span>Refresh Balance</span>
        </button>
      </div>
    </div>
  );
};
