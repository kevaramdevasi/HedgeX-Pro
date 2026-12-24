import React, { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { useTrading } from '../context/TradingContext.tsx';
import { CORE_WATCHLIST_SYMBOLS } from '../services/MarketDataService.ts';
import {
  formatCompactUsd,
  formatFundingRate,
  formatPct,
  formatPrice,
} from '../utils/format.ts';

interface Props {
  compact?: boolean;
  onSelectSymbol?: (symbol: string) => void;
}

export const MarketWatch: React.FC<Props> = ({ compact = false, onSelectSymbol }) => {
  const { futuresTickers, selectedSymbol, setSelectedSymbol, setActiveTab } = useTrading();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'core' | 'crypto' | 'metals' | 'all'>('core');

  const rows = useMemo(() => {
    const q = query.trim().toUpperCase();
    return futuresTickers.filter((t) => {
      if (filter === 'core' && !CORE_WATCHLIST_SYMBOLS.includes(t.symbol)) return false;
      if (filter === 'crypto' && t.category !== 'crypto') return false;
      if (filter === 'metals' && t.category !== 'metals') return false;
      if (q) {
        return (
          t.symbol.includes(q) ||
          t.underlying.includes(q) ||
          t.description.toUpperCase().includes(q)
        );
      }
      return true;
    });
  }, [futuresTickers, query, filter]);

  const handlePick = (sym: string) => {
    setSelectedSymbol(sym);
    if (onSelectSymbol) {
      onSelectSymbol(sym);
    } else if (!compact) {
      setActiveTab('futures');
    }
  };

  return (
    <div className="bg-[#101823] border border-white/[0.07] rounded-lg overflow-hidden">
      <div className="p-3 border-b border-white/[0.07] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex items-center gap-1 bg-[#080D14] p-1 rounded-md">
          {([
            ['core', 'Featured'],
            ['crypto', 'Crypto'],
            ['metals', 'Metals'],
            ['all', 'All'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                filter === key
                  ? 'bg-[#141F2B] text-[#E8EDF5]'
                  : 'text-[#8995A5] hover:text-[#E8EDF5]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="relative flex-1 sm:max-w-xs">
          <Search className="w-3.5 h-3.5 text-[#8995A5] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search BTC, ETH, SOL, GOLD, SILVER..."
            className="w-full pl-8 pr-3 py-1.5 text-xs rounded-md bg-[#080D14] border border-white/10 text-[#E8EDF5] placeholder:text-[#8995A5]/70 focus:outline-none focus:border-[#3987FF]"
          />
        </div>
      </div>

      <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
        <table className="w-full text-left border-collapse">
          <thead className="sticky top-0 bg-[#101823] z-10 border-b border-white/[0.07]">
            <tr className="text-[11px] text-[#8995A5] font-medium">
              <th className="py-2 px-3">Contract</th>
              <th className="py-2 px-3 text-right">LTP</th>
              <th className="py-2 px-3 text-right">Mark Price</th>
              <th className="py-2 px-3 text-right">24h Chg</th>
              {!compact && <th className="py-2 px-3 text-right">24h Volume</th>}
              {!compact && <th className="py-2 px-3 text-right">Funding</th>}
              {!compact && <th className="py-2 px-3 text-right">Open Interest</th>}
              {!compact && <th className="py-2 px-3 text-right">Max Lev</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.05] text-xs font-num">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={compact ? 4 : 8} className="py-8 text-center text-[#8995A5] font-sans">
                  {futuresTickers.length === 0
                    ? 'Loading live Delta Exchange markets...'
                    : 'No contracts match your search.'}
                </td>
              </tr>
            ) : (
              rows.map((t) => {
                const isActive = t.symbol === selectedSymbol;
                const chg = t.change24hPct ?? t.markChange24hPct ?? 0;
                const chgColor = chg >= 0 ? 'text-[#00D68F]' : 'text-[#FF4D5A]';
                const labelName =
                  t.symbol === 'XAUTUSD'
                    ? 'GOLD · Tether Gold'
                    : t.symbol === 'PAXGUSD'
                      ? 'GOLD · PAX Gold'
                      : t.symbol === 'SILVERUSD'
                        ? 'SILVER Perpetual'
                        : t.symbol === 'SLVONUSD'
                          ? 'SILVER · ETF Perp'
                          : t.description;
                return (
                  <tr
                    key={t.symbol}
                    onClick={() => handlePick(t.symbol)}
                    className={`cursor-pointer transition-colors ${
                      isActive ? 'bg-[#3987FF]/12' : 'hover:bg-white/[0.03]'
                    }`}
                  >
                    <td className="py-2.5 px-3 font-sans">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-[#E8EDF5]">{t.symbol}</span>
                        <span className="text-[10px] text-[#8995A5]">
                          {t.category === 'metals' ? 'Metal' : 'Crypto'}
                        </span>
                      </div>
                      <div className="text-[10px] text-[#8995A5] truncate max-w-[180px]">{labelName}</div>
                    </td>
                    <td className="py-2.5 px-3 text-right text-[#E8EDF5]">
                      {formatPrice(t.ltp, t.tickSize)}
                    </td>
                    <td className="py-2.5 px-3 text-right text-[#3987FF]">
                      {formatPrice(t.markPrice, t.tickSize)}
                    </td>
                    <td className={`py-2.5 px-3 text-right ${chgColor}`}>
                      {formatPct(t.change24hPct ?? t.markChange24hPct, 2)}
                    </td>
                    {!compact && (
                      <td className="py-2.5 px-3 text-right text-[#E8EDF5]">
                        {formatCompactUsd(t.volume24hUsd)}
                      </td>
                    )}
                    {!compact && (
                      <td
                        className={`py-2.5 px-3 text-right ${
                          (t.fundingRate ?? 0) >= 0 ? 'text-[#00D68F]' : 'text-[#FF4D5A]'
                        }`}
                      >
                        {formatFundingRate(t.fundingRate)}
                      </td>
                    )}
                    {!compact && (
                      <td className="py-2.5 px-3 text-right text-[#8995A5]">
                        {formatCompactUsd(t.oiUsd)}
                      </td>
                    )}
                    {!compact && (
                      <td className="py-2.5 px-3 text-right text-[#8995A5]">{t.maxLeverage}x</td>
                    )}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
