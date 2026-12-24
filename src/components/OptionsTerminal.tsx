import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Briefcase, Crosshair, RefreshCw, Search, X } from 'lucide-react';
import { useTrading } from '../context/TradingContext.tsx';
import { MarketDataService, OPTIONS_UNDERLYINGS } from '../services/MarketDataService.ts';
import { previewOptionsOrder } from '../services/OptionsTradingEngine.ts';
import type { MarketTicker, OrderSide, OrderType } from '../types/trading.ts';
import {
  formatAssetUnits,
  formatCompactUsd,
  formatGreek,
  formatLotBreakdown,
  formatPct,
  formatPrice,
  formatUsd,
} from '../utils/format.ts';
import { PositionsPanel } from './PositionsPanel.tsx';

export const OptionsTerminal: React.FC = () => {
  const {
    selectedOptionUnderlying,
    setSelectedOptionUnderlying,
    tickVersion,
    getTicker,
    account,
    accountSummary,
    placeOrder,
    addBasketLeg,
    pushToast,
  } = useTrading();

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedExpiry, setSelectedExpiry] = useState<string>('');
  const [strikeQuery, setStrikeQuery] = useState('');
  const [showGreeks, setShowGreeks] = useState(true);
  const [rangeMode, setRangeMode] = useState<'atm' | 'all'>('all');

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const atmRowRef = useRef<HTMLTableRowElement | null>(null);
  const hasAutoScrolledKeyRef = useRef<string>('');

  // Order drawer state
  const [selectedOpt, setSelectedOpt] = useState<MarketTicker | null>(null);
  const [side, setSide] = useState<OrderSide>('buy');
  const [orderType, setOrderType] = useState<OrderType>('market');
  const [quantity, setQuantity] = useState('10');
  const [optQtyMode, setOptQtyMode] = useState<'lots' | 'asset'>('lots');
  const [optAssetInput, setOptAssetInput] = useState('');
  const [limitPrice, setLimitPrice] = useState('');
  const [stopPrice, setStopPrice] = useState('');
  const [stopLoss, setStopLoss] = useState('');
  const [takeProfit, setTakeProfit] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadChain = async (u: string) => {
    setLoading(true);
    setError(null);
    try {
      const list = await MarketDataService.fetchOptionsChain(u);
      if (list.length === 0) {
        setError(`No live options contracts currently available for ${u} on Delta Exchange.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to load ${u} options chain.`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadChain(selectedOptionUnderlying);
    hasAutoScrolledKeyRef.current = '';
  }, [selectedOptionUnderlying]);

  const allOptions = useMemo(() => {
    void tickVersion;
    return MarketDataService.getOptionsByUnderlying(selectedOptionUnderlying);
  }, [selectedOptionUnderlying, tickVersion]);

  const expiries = useMemo(() => {
    const map = new Map<string, { code: string; iso: string; label: string }>();
    for (const o of allOptions) {
      if (o.expiryCode && !map.has(o.expiryCode)) {
        map.set(o.expiryCode, {
          code: o.expiryCode,
          iso: o.expiryIso ?? o.expiryCode,
          label: o.expiryLabel ?? o.expiryCode,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.iso.localeCompare(b.iso));
  }, [allOptions]);

  useEffect(() => {
    if (expiries.length > 0 && !expiries.some((e) => e.code === selectedExpiry)) {
      setSelectedExpiry(expiries[0].code);
    }
  }, [expiries, selectedExpiry]);

  // Real-time Futures contract reference (e.g. BTCUSD, ETHUSD, XAUTUSD)
  const perpSymbol = `${selectedOptionUnderlying}USD`;
  const perpRef = getTicker(perpSymbol);
  const futuresLtp = perpRef?.ltp ?? null;
  const futuresMark = perpRef?.markPrice ?? null;
  const futuresChgPct = perpRef?.change24hPct ?? perpRef?.markChange24hPct ?? null;
  const spotPrice =
    perpRef?.indexPrice ??
    perpRef?.markPrice ??
    allOptions.find((o) => o.indexPrice && o.indexPrice > 0)?.indexPrice ??
    0;

  // Use live futures price (mark/ltp) with fallback to spot for ATM & divider placement
  const liveRefPrice = futuresMark ?? futuresLtp ?? spotPrice;
  const basisUsd = futuresMark !== null && spotPrice > 0 ? futuresMark - spotPrice : null;

  const allStrikeRows = useMemo(() => {
    const map = new Map<number, { strike: number; call?: MarketTicker; put?: MarketTicker }>();
    const q = strikeQuery.trim().toLowerCase();
    for (const o of allOptions) {
      if (o.expiryCode !== selectedExpiry || o.strike === undefined) continue;
      if (q && !String(o.strike).includes(q) && !o.symbol.toLowerCase().includes(q)) continue;
      const entry = map.get(o.strike) ?? { strike: o.strike };
      if (o.contractType === 'call_options') entry.call = o;
      if (o.contractType === 'put_options') entry.put = o;
      map.set(o.strike, entry);
    }
    return Array.from(map.values()).sort((a, b) => a.strike - b.strike);
  }, [allOptions, selectedExpiry, strikeQuery]);

  // Identify ATM strike closest to live futures/index price
  const atmStrike = useMemo(() => {
    if (allStrikeRows.length === 0 || liveRefPrice <= 0) return null;
    let best = allStrikeRows[0].strike;
    let minDiff = Math.abs(best - liveRefPrice);
    for (const r of allStrikeRows) {
      const d = Math.abs(r.strike - liveRefPrice);
      if (d < minDiff) {
        minDiff = d;
        best = r.strike;
      }
    }
    return best;
  }, [allStrikeRows, liveRefPrice]);

  // Optionally slice to +/-12 strikes around ATM for focused trading
  const strikeRows = useMemo(() => {
    if (rangeMode === 'all' || strikeQuery.trim() || atmStrike === null) return allStrikeRows;
    const idx = allStrikeRows.findIndex((r) => r.strike === atmStrike);
    if (idx === -1) return allStrikeRows;
    return allStrikeRows.slice(Math.max(0, idx - 12), Math.min(allStrikeRows.length, idx + 13));
  }, [allStrikeRows, rangeMode, strikeQuery, atmStrike]);

  // Index after which to insert the live Futures Price divider bar
  const priceDividerAfterStrike = useMemo(() => {
    if (liveRefPrice <= 0 || strikeRows.length === 0) return null;
    let lastBelow: number | null = null;
    for (const r of strikeRows) {
      if (r.strike <= liveRefPrice) lastBelow = r.strike;
    }
    return lastBelow;
  }, [strikeRows, liveRefPrice]);

  const jumpToAtm = () => {
    const container = scrollContainerRef.current;
    const row = atmRowRef.current;
    if (!container || !row) return;
    const top = row.offsetTop - container.clientHeight / 2 + row.clientHeight / 2;
    container.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
  };

  // Auto-scroll to ATM row once per underlying+expiry load
  useEffect(() => {
    const key = `${selectedOptionUnderlying}_${selectedExpiry}`;
    if (atmStrike !== null && strikeRows.length > 0 && hasAutoScrolledKeyRef.current !== key) {
      const t = setTimeout(() => {
        if (atmRowRef.current && scrollContainerRef.current) {
          const container = scrollContainerRef.current;
          const row = atmRowRef.current;
          const top = row.offsetTop - container.clientHeight / 2 + row.clientHeight / 2;
          container.scrollTop = Math.max(0, top);
          hasAutoScrolledKeyRef.current = key;
        }
      }, 80);
      return () => clearTimeout(t);
    }
  }, [selectedOptionUnderlying, selectedExpiry, atmStrike, strikeRows.length]);

  const liveSelectedOpt = selectedOpt ? getTicker(selectedOpt.symbol) ?? selectedOpt : null;

  const preview = useMemo(
    () =>
      previewOptionsOrder(
        liveSelectedOpt ?? undefined,
        account,
        {
          side,
          orderType,
          quantity: Number(quantity),
          limitPrice: limitPrice ? Number(limitPrice) : undefined,
          stopPrice: stopPrice ? Number(stopPrice) : undefined,
        },
        accountSummary.availableBalance,
        spotPrice,
      ),
    [liveSelectedOpt, account, side, orderType, quantity, limitPrice, stopPrice, accountSummary.availableBalance, spotPrice],
  );

  const openTicket = (opt: MarketTicker, initialSide: OrderSide) => {
    setSelectedOpt(opt);
    setSide(initialSide);
    setOrderType('market');
    setLimitPrice('');
    setStopPrice('');
    MarketDataService.ensureSubscribed([opt.symbol]);
  };

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!liveSelectedOpt) return;
    setSubmitting(true);
    try {
      const res = await placeOrder({
        symbol: liveSelectedOpt.symbol,
        side,
        orderType,
        quantity: Number(quantity),
        leverage: 1,
        marginMode: 'isolated',
        limitPrice: limitPrice ? Number(limitPrice) : undefined,
        stopPrice: stopPrice ? Number(stopPrice) : undefined,
        stopLoss: stopLoss ? Number(stopLoss) : undefined,
        takeProfit: takeProfit ? Number(takeProfit) : undefined,
        triggerType: account?.triggerPriceType ?? 'mark',
      });
      if (res.ok) setSelectedOpt(null);
    } catch (err) {
      pushToast('error', 'Order Failed', err instanceof Error ? err.message : 'Unable to execute');
    } finally {
      setSubmitting(false);
    }
  };

  const totalCols = (showGreeks ? 10 : 6) * 2 + 1;
  const chgPositive = (futuresChgPct ?? 0) >= 0;

  return (
    <div className="p-3 lg:p-4 space-y-3">
      {/* Top toolbar with Live Futures Real-Time Price Readout */}
      <div className="bg-[#101823] border border-white/[0.07] rounded-lg px-4 py-3 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1 bg-[#080D14] p-1 rounded-md">
              {OPTIONS_UNDERLYINGS.map((u) => (
                <button
                  key={u}
                  type="button"
                  onClick={() => setSelectedOptionUnderlying(u)}
                  className={`px-3 py-1 text-xs font-semibold rounded transition-colors ${
                    selectedOptionUnderlying === u
                      ? 'bg-[#3987FF] text-white'
                      : 'text-[#8995A5] hover:text-[#E8EDF5]'
                  }`}
                >
                  {u === 'XAUT' ? 'GOLD (XAUT)' : u}
                </button>
              ))}
            </div>

            {/* Live Futures Real-Time Price Strip */}
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 px-3 py-1.5 rounded-md bg-[#080D14] border border-white/[0.08] font-num">
              <div>
                <div className="text-[10px] font-sans text-[#8995A5] flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#00D68F]" />
                  <span>{perpSymbol} Live Futures</span>
                </div>
                <div className="flex items-baseline gap-2">
                  <span className={`text-sm font-bold ${chgPositive ? 'text-[#00D68F]' : 'text-[#FF4D5A]'}`}>
                    {futuresLtp !== null ? `$${formatPrice(futuresLtp, perpRef?.tickSize)}` : '—'}
                  </span>
                  {futuresChgPct !== null && (
                    <span className={`text-[10px] ${chgPositive ? 'text-[#00D68F]' : 'text-[#FF4D5A]'}`}>
                      {formatPct(futuresChgPct)}
                    </span>
                  )}
                </div>
              </div>

              <div>
                <div className="text-[10px] font-sans text-[#8995A5]">Futures Mark</div>
                <div className="text-xs font-semibold text-[#3987FF]">
                  {futuresMark !== null ? `$${formatPrice(futuresMark, perpRef?.tickSize)}` : '—'}
                </div>
              </div>

              <div>
                <div className="text-[10px] font-sans text-[#8995A5]">Index Spot</div>
                <div className="text-xs font-semibold text-[#E8EDF5]">
                  {spotPrice > 0 ? `$${formatPrice(spotPrice, perpRef?.tickSize)}` : '—'}
                </div>
              </div>

              <div>
                <div className="text-[10px] font-sans text-[#8995A5]">Basis</div>
                <div className={`text-xs font-semibold ${(basisUsd ?? 0) >= 0 ? 'text-[#00D68F]' : 'text-[#FF4D5A]'}`}>
                  {basisUsd !== null ? `${basisUsd >= 0 ? '+' : ''}$${basisUsd.toFixed(2)}` : '—'}
                </div>
              </div>

              {atmStrike !== null && (
                <div>
                  <div className="text-[10px] font-sans text-amber-400">ATM Strike</div>
                  <div className="text-xs font-bold text-amber-300">${atmStrike.toLocaleString()}</div>
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#8995A5] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={strikeQuery}
                onChange={(e) => setStrikeQuery(e.target.value)}
                placeholder="Filter strike / symbol"
                className="pl-8 pr-3 py-1.5 text-xs rounded-md bg-[#080D14] border border-white/10 text-[#E8EDF5] w-40 focus:outline-none focus:border-[#3987FF]"
              />
            </div>

            <button
              type="button"
              onClick={jumpToAtm}
              disabled={atmStrike === null}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-amber-500/15 border border-amber-400/50 text-amber-300 hover:bg-amber-500/25 transition-colors disabled:opacity-40 whitespace-nowrap"
            >
              <Crosshair className="w-3.5 h-3.5" />
              <span>Jump to ATM</span>
            </button>

            <div className="flex items-center gap-0.5 p-0.5 bg-[#080D14] border border-white/10 rounded-md text-[11px]">
              <button
                type="button"
                onClick={() => setRangeMode('atm')}
                className={`px-2 py-1 rounded ${rangeMode === 'atm' ? 'bg-[#141F2B] text-[#E8EDF5]' : 'text-[#8995A5]'}`}
              >
                ±12
              </button>
              <button
                type="button"
                onClick={() => setRangeMode('all')}
                className={`px-2 py-1 rounded ${rangeMode === 'all' ? 'bg-[#141F2B] text-[#E8EDF5]' : 'text-[#8995A5]'}`}
              >
                All
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowGreeks((v) => !v)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                showGreeks
                  ? 'bg-[#3987FF]/15 border-[#3987FF] text-[#E8EDF5]'
                  : 'bg-[#080D14] border-white/10 text-[#8995A5]'
              }`}
            >
              {showGreeks ? 'Hide Greeks' : 'Show Greeks'}
            </button>
            <button
              type="button"
              onClick={() => void loadChain(selectedOptionUnderlying)}
              className="p-1.5 rounded-md bg-[#080D14] border border-white/10 text-[#8995A5] hover:text-[#E8EDF5]"
              aria-label="Refresh options chain"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-[#3987FF]' : ''}`} />
            </button>
          </div>
        </div>
      </div>

      {/* Expiry selector */}
      {expiries.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            {expiries.map((exp) => (
              <button
                key={exp.code}
                type="button"
                onClick={() => setSelectedExpiry(exp.code)}
                className={`px-3 py-1.5 text-xs font-num rounded-md border whitespace-nowrap shrink-0 transition-colors ${
                  selectedExpiry === exp.code
                    ? 'bg-[#141F2B] border-[#3987FF] text-[#E8EDF5] font-semibold'
                    : 'bg-[#101823] border-white/[0.07] text-[#8995A5] hover:text-[#E8EDF5]'
                }`}
              >
                {exp.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-3 text-[11px] text-[#8995A5] whitespace-nowrap">
            <span><span className="inline-block w-2 h-2 rounded-sm bg-amber-400/70 mr-1 align-middle" />ATM Call &amp; Put</span>
            <span><span className="inline-block w-2 h-2 rounded-sm bg-[#00D68F]/40 mr-1 align-middle" />Call ITM</span>
            <span><span className="inline-block w-2 h-2 rounded-sm bg-[#FF4D5A]/40 mr-1 align-middle" />Put ITM</span>
          </div>
        </div>
      )}

      {/* Options chain table */}
      <div className="bg-[#101823] border border-white/[0.07] rounded-lg overflow-hidden">
        {loading && allOptions.length === 0 ? (
          <div className="py-12 text-center text-xs text-[#8995A5]">
            Loading live {selectedOptionUnderlying} options chain from Delta Exchange...
          </div>
        ) : error && strikeRows.length === 0 ? (
          <div className="py-12 text-center text-xs text-[#FF4D5A]">{error}</div>
        ) : (
          <div ref={scrollContainerRef} className="overflow-x-auto max-h-[560px] overflow-y-auto relative">
            <table className="w-full text-xs font-num border-collapse min-w-[1180px]">
              <thead className="sticky top-0 z-20 bg-[#101823] border-b border-white/[0.08]">
                <tr className="text-[10px] text-[#8995A5]">
                  <th colSpan={showGreeks ? 10 : 6} className="py-1.5 px-2 text-center text-[#00D68F] font-semibold border-r border-white/[0.06]">
                    Calls ({selectedOptionUnderlying})
                  </th>
                  <th className="py-1.5 px-3 text-center text-[#E8EDF5] bg-[#141F2B] font-semibold">
                    Strike
                  </th>
                  <th colSpan={showGreeks ? 10 : 6} className="py-1.5 px-2 text-center text-[#FF4D5A] font-semibold border-l border-white/[0.06]">
                    Puts ({selectedOptionUnderlying})
                  </th>
                </tr>
                <tr className="text-[10px] text-[#8995A5] border-t border-white/[0.05]">
                  <th className="py-1.5 px-2 text-right">OI</th>
                  <th className="py-1.5 px-2 text-right">Vol</th>
                  {showGreeks && <th className="py-1.5 px-1.5 text-right">Vega</th>}
                  {showGreeks && <th className="py-1.5 px-1.5 text-right">Theta</th>}
                  {showGreeks && <th className="py-1.5 px-1.5 text-right">Gamma</th>}
                  {showGreeks && <th className="py-1.5 px-1.5 text-right">Delta</th>}
                  <th className="py-1.5 px-1.5 text-right">IV</th>
                  <th className="py-1.5 px-2 text-right">LTP</th>
                  <th className="py-1.5 px-2 text-right">Mark</th>
                  <th className="py-1.5 px-2 text-right border-r border-white/[0.06]">Bid / Ask</th>
                  <th className="py-1.5 px-3 text-center bg-[#141F2B]">USD</th>
                  <th className="py-1.5 px-2 text-left border-l border-white/[0.06]">Bid / Ask</th>
                  <th className="py-1.5 px-2 text-left">Mark</th>
                  <th className="py-1.5 px-2 text-left">LTP</th>
                  <th className="py-1.5 px-1.5 text-left">IV</th>
                  {showGreeks && <th className="py-1.5 px-1.5 text-left">Delta</th>}
                  {showGreeks && <th className="py-1.5 px-1.5 text-left">Gamma</th>}
                  {showGreeks && <th className="py-1.5 px-1.5 text-left">Theta</th>}
                  {showGreeks && <th className="py-1.5 px-1.5 text-left">Vega</th>}
                  <th className="py-1.5 px-2 text-left">Vol</th>
                  <th className="py-1.5 px-2 text-left">OI</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {strikeRows.map(({ strike, call, put }, idx) => {
                  const isAtm = atmStrike === strike;
                  const callItm = liveRefPrice > 0 && strike < liveRefPrice;
                  const putItm = liveRefPrice > 0 && strike > liveRefPrice;

                  // Prominent amber-gold highlight on BOTH ATM Call and ATM Put sides
                  const callBg = isAtm
                    ? 'bg-amber-400/[0.16] border-y border-amber-400/70'
                    : callItm
                      ? 'bg-[#00D68F]/[0.05]'
                      : '';
                  const putBg = isAtm
                    ? 'bg-amber-400/[0.16] border-y border-amber-400/70'
                    : putItm
                      ? 'bg-[#FF4D5A]/[0.05]'
                      : '';

                  const showDividerBeforeFirst = idx === 0 && priceDividerAfterStrike === null && liveRefPrice > 0;
                  const showDividerAfter = priceDividerAfterStrike === strike;

                  const priceDividerRow = (
                    <tr key={`fut_divider_${strike}`} className="bg-[#3987FF]/15 border-y border-[#3987FF]/70">
                      <td colSpan={totalCols} className="py-1 px-4 text-center">
                        <div className="inline-flex flex-wrap items-center justify-center gap-3 text-[11px] font-num">
                          <span className="inline-flex items-center gap-1.5 text-[#3987FF] font-semibold">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#3987FF]" />
                            {perpSymbol} Live Futures
                          </span>
                          <span className={`font-bold ${chgPositive ? 'text-[#00D68F]' : 'text-[#FF4D5A]'}`}>
                            LTP ${futuresLtp !== null ? formatPrice(futuresLtp, perpRef?.tickSize) : '—'}
                          </span>
                          <span className="text-[#E8EDF5]">
                            Mark ${futuresMark !== null ? formatPrice(futuresMark, perpRef?.tickSize) : '—'}
                          </span>
                          <span className="text-[#8995A5]">
                            Index ${spotPrice > 0 ? formatPrice(spotPrice, perpRef?.tickSize) : '—'}
                          </span>
                        </div>
                      </td>
                    </tr>
                  );

                  return (
                    <React.Fragment key={strike}>
                      {showDividerBeforeFirst && priceDividerRow}
                      <tr
                        ref={isAtm ? atmRowRef : undefined}
                        className={isAtm ? 'relative z-[1]' : 'hover:bg-white/[0.02]'}
                      >
                        {/* Call side */}
                        <td className={`py-2 px-2 text-right ${isAtm ? 'text-[#E8EDF5] font-medium' : 'text-[#8995A5]'} ${callBg}`}>
                          {call ? formatCompactUsd(call.oiUsd) : '—'}
                        </td>
                        <td className={`py-2 px-2 text-right ${isAtm ? 'text-[#E8EDF5] font-medium' : 'text-[#8995A5]'} ${callBg}`}>
                          {call ? formatCompactUsd(call.volume24hUsd) : '—'}
                        </td>
                        {showGreeks && (
                          <td className={`py-2 px-1.5 text-right ${isAtm ? 'text-[#E8EDF5]' : 'text-[#8995A5]'} ${callBg}`}>
                            {formatGreek(call?.greeks?.vega, 2)}
                          </td>
                        )}
                        {showGreeks && (
                          <td className={`py-2 px-1.5 text-right ${isAtm ? 'text-[#E8EDF5]' : 'text-[#8995A5]'} ${callBg}`}>
                            {formatGreek(call?.greeks?.theta, 2)}
                          </td>
                        )}
                        {showGreeks && (
                          <td className={`py-2 px-1.5 text-right ${isAtm ? 'text-[#E8EDF5]' : 'text-[#8995A5]'} ${callBg}`}>
                            {formatGreek(call?.greeks?.gamma, 5)}
                          </td>
                        )}
                        {showGreeks && (
                          <td className={`py-2 px-1.5 text-right ${isAtm ? 'text-amber-200 font-semibold' : 'text-[#E8EDF5]'} ${callBg}`}>
                            {formatGreek(call?.greeks?.delta, 3)}
                            {call?.greeks?.isEstimated ? '*' : ''}
                          </td>
                        )}
                        <td className={`py-2 px-1.5 text-right ${isAtm ? 'text-amber-200 font-semibold' : 'text-[#8995A5]'} ${callBg}`}>
                          {call?.ivMark ? `${(call.ivMark * 100).toFixed(1)}%` : '—'}
                        </td>
                        <td className={`py-2 px-2 text-right ${isAtm ? 'text-[#E8EDF5] font-bold' : 'text-[#E8EDF5]'} ${callBg}`}>
                          {call ? formatPrice(call.ltp) : '—'}
                        </td>
                        <td className={`py-2 px-2 text-right ${isAtm ? 'text-amber-200 font-bold' : 'text-[#3987FF]'} ${callBg}`}>
                          <div className="inline-flex items-center gap-1 justify-end">
                            {isAtm && call && <span className="text-[9px] font-sans text-amber-300">ATM</span>}
                            <span>{call ? formatPrice(call.markPrice) : '—'}</span>
                          </div>
                        </td>
                        <td className={`py-2 px-2 text-right border-r border-white/[0.06] whitespace-nowrap ${callBg}`}>
                          {call ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() =>
                                  addBasketLeg({
                                    symbol: call.symbol,
                                    underlying: call.underlying,
                                    instrumentType: 'call_options',
                                    side: 'buy',
                                    quantity: Math.max(1, Math.floor(Number(quantity) || 1)),
                                    leverage: 1,
                                    contractValue: call.contractValue,
                                    strike: call.strike,
                                    expiryCode: call.expiryCode,
                                    expiryLabel: call.expiryLabel,
                                  })
                                }
                                title={`Quick-add ${call.symbol} (Buy) to Basket`}
                                className="px-1 py-0.5 rounded border border-[#3987FF]/40 text-[#3987FF] hover:bg-[#3987FF] hover:text-white text-[9px] font-sans font-bold transition-colors"
                              >
                                +B
                              </button>
                              <button
                                type="button"
                                onClick={() => openTicket(call, 'sell')}
                                title={`Sell ${call.symbol}`}
                                className="px-1.5 py-0.5 rounded bg-[#FF4D5A]/20 text-[#FF4D5A] hover:bg-[#FF4D5A] hover:text-white transition-colors"
                              >
                                {call.bestBid ? formatPrice(call.bestBid) : '—'}
                              </button>
                              <button
                                type="button"
                                onClick={() => openTicket(call, 'buy')}
                                title={`Buy ${call.symbol}`}
                                className="px-1.5 py-0.5 rounded bg-[#00D68F]/20 text-[#00D68F] hover:bg-[#00D68F] hover:text-[#080D14] transition-colors"
                              >
                                {call.bestAsk ? formatPrice(call.bestAsk) : '—'}
                              </button>
                            </div>
                          ) : (
                            '—'
                          )}
                        </td>

                        {/* Center Strike */}
                        <td
                          className={`py-2 px-3 text-center whitespace-nowrap ${
                            isAtm
                              ? 'bg-amber-400/25 border-y border-amber-400 text-amber-200 font-bold'
                              : 'bg-[#141F2B] text-[#E8EDF5] font-semibold'
                          }`}
                        >
                          <div>{strike.toLocaleString()}</div>
                          {isAtm && (
                            <div className="text-[9px] font-sans font-bold text-amber-300 leading-none mt-0.5">
                              ATM
                            </div>
                          )}
                        </td>

                        {/* Put side */}
                        <td className={`py-2 px-2 text-left border-l border-white/[0.06] whitespace-nowrap ${putBg}`}>
                          {put ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => openTicket(put, 'sell')}
                                title={`Sell ${put.symbol}`}
                                className="px-1.5 py-0.5 rounded bg-[#FF4D5A]/20 text-[#FF4D5A] hover:bg-[#FF4D5A] hover:text-white transition-colors"
                              >
                                {put.bestBid ? formatPrice(put.bestBid) : '—'}
                              </button>
                              <button
                                type="button"
                                onClick={() => openTicket(put, 'buy')}
                                title={`Buy ${put.symbol}`}
                                className="px-1.5 py-0.5 rounded bg-[#00D68F]/20 text-[#00D68F] hover:bg-[#00D68F] hover:text-[#080D14] transition-colors"
                              >
                                {put.bestAsk ? formatPrice(put.bestAsk) : '—'}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  addBasketLeg({
                                    symbol: put.symbol,
                                    underlying: put.underlying,
                                    instrumentType: 'put_options',
                                    side: 'buy',
                                    quantity: Math.max(1, Math.floor(Number(quantity) || 1)),
                                    leverage: 1,
                                    contractValue: put.contractValue,
                                    strike: put.strike,
                                    expiryCode: put.expiryCode,
                                    expiryLabel: put.expiryLabel,
                                  })
                                }
                                title={`Quick-add ${put.symbol} (Buy) to Basket`}
                                className="px-1 py-0.5 rounded border border-[#3987FF]/40 text-[#3987FF] hover:bg-[#3987FF] hover:text-white text-[9px] font-sans font-bold transition-colors"
                              >
                                +B
                              </button>
                            </div>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className={`py-2 px-2 text-left ${isAtm ? 'text-amber-200 font-bold' : 'text-[#3987FF]'} ${putBg}`}>
                          <div className="inline-flex items-center gap-1">
                            <span>{put ? formatPrice(put.markPrice) : '—'}</span>
                            {isAtm && put && <span className="text-[9px] font-sans text-amber-300">ATM</span>}
                          </div>
                        </td>
                        <td className={`py-2 px-2 text-left ${isAtm ? 'text-[#E8EDF5] font-bold' : 'text-[#E8EDF5]'} ${putBg}`}>
                          {put ? formatPrice(put.ltp) : '—'}
                        </td>
                        <td className={`py-2 px-1.5 text-left ${isAtm ? 'text-amber-200 font-semibold' : 'text-[#8995A5]'} ${putBg}`}>
                          {put?.ivMark ? `${(put.ivMark * 100).toFixed(1)}%` : '—'}
                        </td>
                        {showGreeks && (
                          <td className={`py-2 px-1.5 text-left ${isAtm ? 'text-amber-200 font-semibold' : 'text-[#E8EDF5]'} ${putBg}`}>
                            {formatGreek(put?.greeks?.delta, 3)}
                            {put?.greeks?.isEstimated ? '*' : ''}
                          </td>
                        )}
                        {showGreeks && (
                          <td className={`py-2 px-1.5 text-left ${isAtm ? 'text-[#E8EDF5]' : 'text-[#8995A5]'} ${putBg}`}>
                            {formatGreek(put?.greeks?.gamma, 5)}
                          </td>
                        )}
                        {showGreeks && (
                          <td className={`py-2 px-1.5 text-left ${isAtm ? 'text-[#E8EDF5]' : 'text-[#8995A5]'} ${putBg}`}>
                            {formatGreek(put?.greeks?.theta, 2)}
                          </td>
                        )}
                        {showGreeks && (
                          <td className={`py-2 px-1.5 text-left ${isAtm ? 'text-[#E8EDF5]' : 'text-[#8995A5]'} ${putBg}`}>
                            {formatGreek(put?.greeks?.vega, 2)}
                          </td>
                        )}
                        <td className={`py-2 px-2 text-left ${isAtm ? 'text-[#E8EDF5] font-medium' : 'text-[#8995A5]'} ${putBg}`}>
                          {put ? formatCompactUsd(put.volume24hUsd) : '—'}
                        </td>
                        <td className={`py-2 px-2 text-left ${isAtm ? 'text-[#E8EDF5] font-medium' : 'text-[#8995A5]'} ${putBg}`}>
                          {put ? formatCompactUsd(put.oiUsd) : '—'}
                        </td>
                      </tr>
                      {showDividerAfter && priceDividerRow}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className="px-3 py-1.5 border-t border-white/[0.06] text-[10px] text-[#8995A5] flex flex-wrap items-center justify-between gap-2">
          <span>Click any Bid (red) to Sell or Ask (green) to Buy directly from Delta Exchange live quotes. SOL &amp; SILVER options are unavailable on the exchange.</span>
          <span>* Black-Scholes estimated Greek where exchange data is absent.</span>
        </div>
      </div>

      {/* Bottom positions panel */}
      <PositionsPanel defaultTab="options" />

      {/* Options Order Execution Modal */}
      {liveSelectedOpt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <form
            onSubmit={handleSubmitOrder}
            className="w-full max-w-md bg-[#141F2B] border border-white/10 rounded-lg p-5 space-y-3.5"
          >
            <div className="flex items-start justify-between">
              <div>
                <h3 className="font-display text-base font-semibold text-[#E8EDF5]">{liveSelectedOpt.symbol}</h3>
                <p className="text-xs text-[#8995A5] font-num mt-0.5">
                  {liveSelectedOpt.contractType === 'call_options' ? 'Call' : 'Put'} · Strike{' '}
                  {liveSelectedOpt.strike} · {liveSelectedOpt.expiryLabel} · Mult {liveSelectedOpt.contractValue}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOpt(null)}
                className="text-[#8995A5] hover:text-[#E8EDF5] p-1"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-4 gap-2 p-2.5 rounded bg-[#080D14] text-[11px] font-num">
              <div>
                <div className="text-[#8995A5]">Bid</div>
                <div className="text-[#00D68F]">{formatPrice(liveSelectedOpt.bestBid)}</div>
              </div>
              <div>
                <div className="text-[#8995A5]">Ask</div>
                <div className="text-[#FF4D5A]">{formatPrice(liveSelectedOpt.bestAsk)}</div>
              </div>
              <div>
                <div className="text-[#8995A5]">Mark</div>
                <div className="text-[#3987FF]">{formatPrice(liveSelectedOpt.markPrice)}</div>
              </div>
              <div>
                <div className="text-[#8995A5]">IV</div>
                <div className="text-[#E8EDF5]">
                  {liveSelectedOpt.ivMark ? `${(liveSelectedOpt.ivMark * 100).toFixed(1)}%` : '—'}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-1 p-1 bg-[#080D14] rounded-md">
              <button
                type="button"
                onClick={() => setSide('buy')}
                className={`py-2 text-xs font-semibold rounded ${
                  side === 'buy' ? 'bg-[#00D68F] text-[#080D14]' : 'text-[#8995A5]'
                }`}
              >
                Buy {liveSelectedOpt.contractType === 'call_options' ? 'Call' : 'Put'}
              </button>
              <button
                type="button"
                onClick={() => setSide('sell')}
                className={`py-2 text-xs font-semibold rounded ${
                  side === 'sell' ? 'bg-[#FF4D5A] text-white' : 'text-[#8995A5]'
                }`}
              >
                Sell {liveSelectedOpt.contractType === 'call_options' ? 'Call' : 'Put'}
              </button>
            </div>

            <div className="grid grid-cols-4 gap-1 text-[11px]">
              {([
                ['market', 'Market'],
                ['limit', 'Limit'],
                ['stop_market', 'Stop Mkt'],
                ['stop_limit', 'Stop Lmt'],
              ] as const).map(([ot, label]) => (
                <button
                  key={ot}
                  type="button"
                  onClick={() => setOrderType(ot)}
                  className={`py-1.5 rounded border ${
                    orderType === ot
                      ? 'bg-[#3987FF]/15 border-[#3987FF] text-[#E8EDF5]'
                      : 'bg-[#080D14] border-white/10 text-[#8995A5]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {(orderType === 'stop_market' || orderType === 'stop_limit') && (
              <input
                type="number"
                step="any"
                required
                value={stopPrice}
                onChange={(e) => setStopPrice(e.target.value)}
                placeholder="Stop Trigger Price"
                className="w-full px-3 py-2 text-xs font-num rounded-md bg-[#080D14] border border-white/10 text-[#E8EDF5]"
              />
            )}

            {(orderType === 'limit' || orderType === 'stop_limit') && (
              <input
                type="number"
                step="any"
                required
                value={limitPrice}
                onChange={(e) => setLimitPrice(e.target.value)}
                placeholder="Limit Premium Price"
                className="w-full px-3 py-2 text-xs font-num rounded-md bg-[#080D14] border border-white/10 text-[#E8EDF5]"
              />
            )}

            <div>
              <div className="flex items-center justify-between text-[11px] text-[#8995A5] mb-1">
                <span>Order Size ({optQtyMode === 'lots' ? 'Lots' : liveSelectedOpt.underlying})</span>
                <div className="flex items-center gap-0.5 bg-[#080D14] border border-white/10 rounded p-0.5 text-[10px]">
                  <button
                    type="button"
                    onClick={() => setOptQtyMode('lots')}
                    className={`px-1.5 py-0.5 rounded font-semibold ${optQtyMode === 'lots' ? 'bg-[#3987FF] text-white' : 'text-[#8995A5]'}`}
                  >
                    Lots
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOptQtyMode('asset');
                      setOptAssetInput(
                        formatAssetUnits((Number(quantity) || 0) * liveSelectedOpt.contractValue),
                      );
                    }}
                    className={`px-1.5 py-0.5 rounded font-semibold ${optQtyMode === 'asset' ? 'bg-[#3987FF] text-white' : 'text-[#8995A5]'}`}
                  >
                    {liveSelectedOpt.underlying}
                  </button>
                </div>
              </div>
              {optQtyMode === 'lots' ? (
                <input
                  type="number"
                  step="1"
                  min="1"
                  required
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-num rounded-md bg-[#080D14] border border-white/10 text-[#E8EDF5]"
                />
              ) : (
                <input
                  type="number"
                  step={liveSelectedOpt.contractValue}
                  min={liveSelectedOpt.contractValue}
                  required
                  value={optAssetInput}
                  onChange={(e) => {
                    setOptAssetInput(e.target.value);
                    const num = Number(e.target.value);
                    if (Number.isFinite(num) && num > 0 && liveSelectedOpt.contractValue > 0) {
                      setQuantity(String(Math.max(1, Math.round(num / liveSelectedOpt.contractValue))));
                    }
                  }}
                  className="w-full px-3 py-2 text-xs font-num rounded-md bg-[#080D14] border border-white/10 text-[#E8EDF5]"
                />
              )}
              <div className="flex items-center justify-between text-[10px] font-num mt-1">
                <span className="text-[#8995A5]">
                  1 lot = <strong className="text-[#E8EDF5]">{formatAssetUnits(liveSelectedOpt.contractValue, liveSelectedOpt.underlying)}</strong>
                </span>
                <span className="text-[#3987FF] font-semibold">
                  {formatLotBreakdown(Number(quantity) || 0, liveSelectedOpt.contractValue, liveSelectedOpt.underlying)}
                </span>
              </div>
              <div className="grid grid-cols-5 gap-1 mt-1.5">
                {[1, 5, 10, 25, 50].map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => {
                      setQuantity(String(p));
                      setOptAssetInput(formatAssetUnits(p * liveSelectedOpt.contractValue));
                    }}
                    title={`${p} lots = ${formatAssetUnits(p * liveSelectedOpt.contractValue, liveSelectedOpt.underlying)}`}
                    className={`py-1 text-[10px] font-num rounded border ${
                      Number(quantity) === p
                        ? 'bg-[#3987FF]/20 border-[#3987FF] text-[#E8EDF5]'
                        : 'bg-[#080D14] border-white/[0.08] text-[#8995A5] hover:text-[#E8EDF5]'
                    }`}
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                step="any"
                value={stopLoss}
                onChange={(e) => setStopLoss(e.target.value)}
                placeholder="Stop Loss (opt)"
                className="w-full px-2.5 py-1.5 text-xs font-num rounded bg-[#080D14] border border-white/10 text-[#E8EDF5]"
              />
              <input
                type="number"
                step="any"
                value={takeProfit}
                onChange={(e) => setTakeProfit(e.target.value)}
                placeholder="Take Profit (opt)"
                className="w-full px-2.5 py-1.5 text-xs font-num rounded bg-[#080D14] border border-white/10 text-[#E8EDF5]"
              />
            </div>

            <div className="text-[11px] font-num space-y-1 pt-2 border-t border-white/[0.06]">
              <div className="flex justify-between">
                <span className="text-[#8995A5] font-sans">Est. Execution Price</span>
                <span>{formatUsd(preview.executionPrice)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#8995A5] font-sans">Premium Value</span>
                <span>{formatUsd(preview.premiumValue)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#8995A5] font-sans">Margin Required</span>
                <span>{formatUsd(preview.estimatedMargin)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#8995A5] font-sans">Est. Fee</span>
                <span>{formatUsd(preview.estimatedFee)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#8995A5] font-sans">Risk Profile</span>
                <span className="text-[#8995A5] text-right max-w-[200px] truncate">{preview.maxLossNote}</span>
              </div>
            </div>

            <div className="space-y-2">
              <button
                type="submit"
                disabled={submitting}
                className={`w-full py-2.5 text-sm font-semibold rounded-md disabled:opacity-50 ${
                  side === 'buy' ? 'bg-[#00D68F] text-[#080D14]' : 'bg-[#FF4D5A] text-white'
                }`}
              >
                {submitting
                  ? 'Executing...'
                  : `${side === 'buy' ? 'Buy' : 'Sell'} ${quantity} ${liveSelectedOpt.symbol}`}
              </button>
              <button
                type="button"
                onClick={() => {
                  addBasketLeg({
                    symbol: liveSelectedOpt.symbol,
                    underlying: liveSelectedOpt.underlying,
                    instrumentType: liveSelectedOpt.contractType,
                    side,
                    quantity: Math.max(1, Math.floor(Number(quantity) || 1)),
                    leverage: 1,
                    contractValue: liveSelectedOpt.contractValue,
                    strike: liveSelectedOpt.strike,
                    expiryCode: liveSelectedOpt.expiryCode,
                    expiryLabel: liveSelectedOpt.expiryLabel,
                  });
                  setSelectedOpt(null);
                }}
                className="w-full py-2 text-xs font-semibold rounded-md bg-[#101823] border border-[#3987FF]/45 text-[#E8EDF5] hover:bg-[#3987FF]/15 transition-colors flex items-center justify-center gap-1.5"
              >
                <Briefcase className="w-3.5 h-3.5 text-[#3987FF]" />
                <span>+ Add to Basket ({side.toUpperCase()} {quantity} lot{Number(quantity) === 1 ? '' : 's'})</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
