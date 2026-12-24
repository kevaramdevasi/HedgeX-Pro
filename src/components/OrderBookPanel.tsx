import React, { useEffect, useState } from 'react';
import { MarketDataService } from '../services/MarketDataService.ts';
import type { OrderBookSnapshot } from '../types/trading.ts';
import { formatPrice } from '../utils/format.ts';

interface Props {
  symbol: string;
  tickSize?: number;
  onSelectPrice?: (price: number) => void;
}

export const OrderBookPanel: React.FC<Props> = ({ symbol, tickSize, onSelectPrice }) => {
  const [book, setBook] = useState<OrderBookSnapshot | null>(() => MarketDataService.getOrderBook(symbol) ?? null);
  const [loading, setLoading] = useState(!book);

  useEffect(() => {
    let active = true;
    setLoading(!MarketDataService.getOrderBook(symbol));

    const load = async () => {
      const snap = await MarketDataService.fetchOrderBook(symbol, 12);
      if (active && snap) {
        setBook(snap);
        setLoading(false);
      } else if (active) {
        setLoading(false);
      }
    };

    void load();
    const timer = setInterval(() => void load(), 2500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [symbol]);

  const asks = (book?.asks ?? []).slice(0, 9).reverse();
  const bids = (book?.bids ?? []).slice(0, 9);
  const maxDepth = Math.max(
    1,
    ...asks.map((l) => l.depth || l.size),
    ...bids.map((l) => l.depth || l.size),
  );

  const bestBid = bids[0]?.price ?? null;
  const bestAsk = asks[asks.length - 1]?.price ?? null;
  const spread = bestBid && bestAsk ? bestAsk - bestBid : null;
  const spreadPct = spread && bestBid ? (spread / bestBid) * 100 : null;

  return (
    <div className="bg-[#101823] border border-white/[0.07] rounded-lg flex flex-col h-full overflow-hidden">
      <div className="px-3 py-2 border-b border-white/[0.07] flex items-center justify-between">
        <span className="text-xs font-semibold text-[#E8EDF5]">Order Book</span>
        <span className="text-[11px] font-num text-[#8995A5]">L2 · {symbol}</span>
      </div>

      <div className="grid grid-cols-3 px-3 py-1.5 text-[10px] text-[#8995A5] border-b border-white/[0.05]">
        <span>Price</span>
        <span className="text-right">Size</span>
        <span className="text-right">Total</span>
      </div>

      {loading ? (
        <div className="flex-1 p-3 space-y-2">
          {Array.from({ length: 10 }).map((_, i) => (
            <div key={i} className="h-4 bg-[#141F2B] rounded animate-pulse" />
          ))}
        </div>
      ) : asks.length === 0 && bids.length === 0 ? (
        <div className="flex-1 flex items-center justify-center p-4 text-xs text-[#8995A5] text-center">
          Order book unavailable for {symbol}
        </div>
      ) : (
        <div className="flex-1 flex flex-col text-[11px] font-num overflow-hidden">
          {/* Asks */}
          <div className="flex-1 flex flex-col justify-end overflow-hidden">
            {asks.map((lvl, idx) => {
              const pct = Math.min(100, ((lvl.depth || lvl.size) / maxDepth) * 100);
              return (
                <button
                  key={`a_${idx}_${lvl.price}`}
                  type="button"
                  onClick={() => onSelectPrice?.(lvl.price)}
                  className="relative grid grid-cols-3 px-3 py-[3px] hover:bg-white/[0.04] text-left transition-colors"
                >
                  <div
                    className="absolute inset-y-0 right-0 bg-[#FF4D5A]/12 pointer-events-none"
                    style={{ width: `${pct}%` }}
                  />
                  <span className="relative text-[#FF4D5A]">{formatPrice(lvl.price, tickSize)}</span>
                  <span className="relative text-right text-[#E8EDF5]">{lvl.size.toLocaleString()}</span>
                  <span className="relative text-right text-[#8995A5]">{Math.round(lvl.depth).toLocaleString()}</span>
                </button>
              );
            })}
          </div>

          {/* Spread */}
          <div className="px-3 py-1.5 my-0.5 bg-[#141F2B] border-y border-white/[0.06] flex items-center justify-between text-[11px]">
            <span className="text-[#8995A5]">Spread</span>
            <span className="text-[#E8EDF5]">
              {spread !== null ? formatPrice(spread, tickSize) : '—'}
              {spreadPct !== null ? ` (${spreadPct.toFixed(3)}%)` : ''}
            </span>
          </div>

          {/* Bids */}
          <div className="flex-1 flex flex-col justify-start overflow-hidden">
            {bids.map((lvl, idx) => {
              const pct = Math.min(100, ((lvl.depth || lvl.size) / maxDepth) * 100);
              return (
                <button
                  key={`b_${idx}_${lvl.price}`}
                  type="button"
                  onClick={() => onSelectPrice?.(lvl.price)}
                  className="relative grid grid-cols-3 px-3 py-[3px] hover:bg-white/[0.04] text-left transition-colors"
                >
                  <div
                    className="absolute inset-y-0 right-0 bg-[#00D68F]/12 pointer-events-none"
                    style={{ width: `${pct}%` }}
                  />
                  <span className="relative text-[#00D68F]">{formatPrice(lvl.price, tickSize)}</span>
                  <span className="relative text-right text-[#E8EDF5]">{lvl.size.toLocaleString()}</span>
                  <span className="relative text-right text-[#8995A5]">{Math.round(lvl.depth).toLocaleString()}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
