import React from 'react';
import { ArrowRight } from 'lucide-react';
import { useTrading } from '../context/TradingContext.tsx';
import { MarketWatch } from './MarketWatch.tsx';
import { CandleChart } from './CandleChart.tsx';
import { PositionsPanel } from './PositionsPanel.tsx';
import { formatCompactUsd, formatPct, formatPrice } from '../utils/format.ts';

const FEATURED_CARDS = ['BTCUSD', 'ETHUSD', 'SOLUSD', 'XAUTUSD', 'SILVERUSD'];

export const DashboardHome: React.FC = () => {
  const { selectedSymbol, setSelectedSymbol, setActiveTab, getTicker } = useTrading();
  const activeTicker = getTicker(selectedSymbol);

  return (
    <div className="p-3 lg:p-4 space-y-3">
      {/* Compact featured asset strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
        {FEATURED_CARDS.map((sym) => {
          const t = getTicker(sym);
          const chg = t?.change24hPct ?? t?.markChange24hPct ?? 0;
          const isSelected = sym === selectedSymbol;
          const alias =
            sym === 'XAUTUSD' ? 'GOLD' : sym === 'SILVERUSD' ? 'SILVER' : sym.replace(/USD$/, '');
          return (
            <button
              key={sym}
              type="button"
              onClick={() => setSelectedSymbol(sym)}
              className={`text-left p-3 rounded-lg border transition-colors ${
                isSelected
                  ? 'bg-[#141F2B] border-[#3987FF]/70'
                  : 'bg-[#101823] border-white/[0.07] hover:border-white/20'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-display text-xs font-semibold text-[#E8EDF5]">{alias}</span>
                <span className="text-[10px] font-num text-[#8995A5]">{sym}</span>
              </div>
              <div className="font-num text-base font-semibold text-[#E8EDF5] mt-1">
                {t?.ltp ? `$${formatPrice(t.ltp, t.tickSize)}` : '—'}
              </div>
              <div className="flex items-center justify-between mt-1 text-[11px] font-num">
                <span className={chg >= 0 ? 'text-[#00D68F]' : 'text-[#FF4D5A]'}>
                  {formatPct(chg)}
                </span>
                <span className="text-[#8995A5]">{formatCompactUsd(t?.volume24hUsd)}</span>
              </div>
            </button>
          );
        })}
      </div>

      {/* Live Chart + Quick Terminal Actions */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3">
        <div className="xl:col-span-8 min-w-0">
          <CandleChart symbol={selectedSymbol} height={370} />
        </div>

        <div className="xl:col-span-4 bg-[#101823] border border-white/[0.07] rounded-lg p-4 flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-[#E8EDF5]">{selectedSymbol}</h2>
              <span className="text-[11px] text-[#8995A5]">
                {activeTicker?.maxLeverage ? `Up to ${activeTicker.maxLeverage}x` : 'Perpetual'}
              </span>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2.5 text-xs font-num">
              <div className="p-2.5 rounded bg-[#080D14] border border-white/[0.05]">
                <div className="text-[10px] font-sans text-[#8995A5]">Last Traded Price</div>
                <div className="text-sm font-semibold text-[#E8EDF5] mt-0.5">
                  {formatPrice(activeTicker?.ltp, activeTicker?.tickSize)}
                </div>
              </div>
              <div className="p-2.5 rounded bg-[#080D14] border border-white/[0.05]">
                <div className="text-[10px] font-sans text-[#8995A5]">Mark Price</div>
                <div className="text-sm font-semibold text-[#3987FF] mt-0.5">
                  {formatPrice(activeTicker?.markPrice, activeTicker?.tickSize)}
                </div>
              </div>
              <div className="p-2.5 rounded bg-[#080D14] border border-white/[0.05]">
                <div className="text-[10px] font-sans text-[#8995A5]">Best Bid</div>
                <div className="text-sm font-semibold text-[#00D68F] mt-0.5">
                  {formatPrice(activeTicker?.bestBid, activeTicker?.tickSize)}
                </div>
              </div>
              <div className="p-2.5 rounded bg-[#080D14] border border-white/[0.05]">
                <div className="text-[10px] font-sans text-[#8995A5]">Best Ask</div>
                <div className="text-sm font-semibold text-[#FF4D5A] mt-0.5">
                  {formatPrice(activeTicker?.bestAsk, activeTicker?.tickSize)}
                </div>
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <button
              type="button"
              onClick={() => setActiveTab('futures')}
              className="w-full py-2.5 px-4 rounded-md bg-[#00D68F] text-[#080D14] text-sm font-semibold flex items-center justify-between hover:bg-[#00D68F]/90 transition-colors"
            >
              <span>Trade {selectedSymbol} Futures</span>
              <ArrowRight className="w-4 h-4" />
            </button>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setActiveTab('options')}
                className="py-2 px-2.5 rounded-md bg-[#141F2B] border border-white/10 text-xs font-medium text-[#E8EDF5] hover:border-[#3987FF]"
              >
                Options Chain
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('strategies')}
                className="py-2 px-2.5 rounded-md bg-[#141F2B] border border-white/10 text-xs font-medium text-[#E8EDF5] hover:border-[#3987FF]"
              >
                Strategy Builder
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('hedging')}
                className="py-2 px-2.5 rounded-md bg-[#141F2B] border border-white/10 text-xs font-medium text-[#E8EDF5] hover:border-[#3987FF]"
              >
                Hedging Terminal
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Full Market Watch */}
      <MarketWatch />

      {/* Positions Summary */}
      <PositionsPanel defaultTab="all" />
    </div>
  );
};
