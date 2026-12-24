import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Crosshair, RefreshCw, Search, X } from 'lucide-react';
import { useTrading } from '../context/TradingContext.tsx';
import { MarketDataService, OPTIONS_UNDERLYINGS } from '../services/MarketDataService.ts';
import type { MarketTicker, OrderSide } from '../types/trading.ts';
import {
  formatAssetUnits,
  formatGreek,
  formatLotBreakdown,
  formatPrice,
} from '../utils/format.ts';

interface Props {
  open: boolean;
  initialUnderlying?: string;
  onClose: () => void;
}

const LOT_PRESETS = [1, 5, 10, 25, 50, 100];

export const BasketOptionChainModal: React.FC<Props> = ({
  open,
  initialUnderlying = 'BTC',
  onClose,
}) => {
  const {
    activeBasket,
    addBasketLeg,
    executeActiveBasket,
    setActiveTab,
    getTicker,
    tickVersion,
    tickersMap,
  } = useTrading();
  const [placingBasket, setPlacingBasket] = useState(false);

  const [underlying, setUnderlying] = useState<string>(initialUnderlying);
  const [rawOptions, setRawOptions] = useState<MarketTicker[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedExpiry, setSelectedExpiry] = useState<string>('');
  const [strikeQuery, setStrikeQuery] = useState('');
  const [rangeMode, setRangeMode] = useState<'atm' | 'all'>('all');

  // Lot sizing mode: enter by Lots (Delta contracts) or Asset Units (e.g. BTC / ETH)
  const [qtyMode, setQtyMode] = useState<'lots' | 'asset'>('lots');
  const [lotCount, setLotCount] = useState<number>(10);
  const [assetInput, setAssetInput] = useState<string>('');

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const atmRowRef = useRef<HTMLTableRowElement | null>(null);
  const autoScrolledKeyRef = useRef<string>('');

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    void MarketDataService.fetchOptionsChain(underlying)
      .then((list) => {
        if (cancelled) return;
        setRawOptions(list);
        if (list.length === 0) {
          setError(`No live options contracts currently available for ${underlying} on Delta Exchange.`);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : `Failed to load ${underlying} options chain.`);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, underlying]);

  // Live ticked options list
  const allOptions = useMemo(() => {
    void tickVersion;
    return rawOptions.map((o) => tickersMap.get(o.symbol) ?? o);
  }, [rawOptions, tickersMap, tickVersion]);

  const contractValue = useMemo(() => {
    const sample = allOptions[0];
    if (sample && sample.contractValue > 0) return sample.contractValue;
    if (underlying === 'BTC') return 0.001;
    if (underlying === 'ETH') return 0.01;
    return 0.01;
  }, [allOptions, underlying]);

  // Keep asset input string synchronized when switching underlying or lots
  useEffect(() => {
    if (qtyMode === 'lots') {
      setAssetInput(formatAssetUnits(lotCount * contractValue));
    }
  }, [lotCount, contractValue, qtyMode]);

  const expiries = useMemo(() => {
    const map = new Map<string, { code: string; label: string; iso: string }>();
    for (const o of allOptions) {
      if (o.expiryCode && !map.has(o.expiryCode)) {
        map.set(o.expiryCode, {
          code: o.expiryCode,
          label: o.expiryLabel ?? o.expiryCode,
          iso: o.expiryIso ?? o.expiryCode,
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

  const perpSymbol = `${underlying}USD`;
  const perpRef = getTicker(perpSymbol);
  const futuresLtp = perpRef?.ltp ?? null;
  const futuresMark = perpRef?.markPrice ?? null;
  const spotPrice = perpRef?.indexPrice ?? allOptions[0]?.indexPrice ?? futuresMark ?? futuresLtp ?? 0;
  const liveRefPrice = futuresLtp ?? futuresMark ?? spotPrice;

  const fullStrikeRows = useMemo(() => {
    const filtered = allOptions.filter((o) => !selectedExpiry || o.expiryCode === selectedExpiry);
    const byStrike = new Map<number, { strike: number; call?: MarketTicker; put?: MarketTicker }>();
    for (const o of filtered) {
      const strike = o.strike ?? 0;
      if (!strike) continue;
      if (!byStrike.has(strike)) byStrike.set(strike, { strike });
      const row = byStrike.get(strike)!;
      if (o.contractType === 'call_options') row.call = o;
      else row.put = o;
    }
    return Array.from(byStrike.values()).sort((a, b) => a.strike - b.strike);
  }, [allOptions, selectedExpiry]);

  const atmStrike = useMemo(() => {
    if (fullStrikeRows.length === 0 || liveRefPrice <= 0) return null;
    let closest = fullStrikeRows[0].strike;
    let bestDiff = Math.abs(closest - liveRefPrice);
    for (const r of fullStrikeRows) {
      const d = Math.abs(r.strike - liveRefPrice);
      if (d < bestDiff) {
        bestDiff = d;
        closest = r.strike;
      }
    }
    return closest;
  }, [fullStrikeRows, liveRefPrice]);

  const strikeRows = useMemo(() => {
    const q = strikeQuery.trim().toLowerCase();
    let rows = fullStrikeRows;
    if (q) {
      rows = rows.filter(
        (r) =>
          String(r.strike).includes(q) ||
          r.call?.symbol.toLowerCase().includes(q) ||
          r.put?.symbol.toLowerCase().includes(q),
      );
    } else if (rangeMode === 'atm' && atmStrike !== null) {
      const idx = rows.findIndex((r) => r.strike === atmStrike);
      if (idx >= 0) {
        rows = rows.slice(Math.max(0, idx - 12), idx + 13);
      }
    }
    return rows;
  }, [fullStrikeRows, strikeQuery, rangeMode, atmStrike]);

  const jumpToAtm = () => {
    if (!atmRowRef.current || !scrollRef.current) return;
    const container = scrollRef.current;
    const row = atmRowRef.current;
    const targetTop = row.offsetTop - container.clientHeight / 2 + row.clientHeight / 2;
    container.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
  };

  useEffect(() => {
    if (!open || strikeRows.length === 0 || atmStrike === null) return;
    const key = `${underlying}_${selectedExpiry}`;
    if (autoScrolledKeyRef.current !== key) {
      autoScrolledKeyRef.current = key;
      setTimeout(() => jumpToAtm(), 80);
    }
  }, [open, underlying, selectedExpiry, strikeRows.length, atmStrike]);

  // Quick lookup of existing legs in active basket so user sees added strikes clearly
  const basketQtyMap = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of activeBasket.legs) {
      const k = `${l.symbol}_${l.side}`;
      m.set(k, (m.get(k) ?? 0) + l.quantity);
    }
    return m;
  }, [activeBasket.legs]);

  const handleLotChange = (val: string) => {
    const n = Math.max(1, Math.floor(Number(val) || 1));
    setLotCount(n);
    setAssetInput(formatAssetUnits(n * contractValue));
  };

  const handleAssetChange = (val: string) => {
    setAssetInput(val);
    const num = Number(val);
    if (Number.isFinite(num) && num > 0 && contractValue > 0) {
      setLotCount(Math.max(1, Math.round(num / contractValue)));
    }
  };

  const addStrikeLeg = (opt: MarketTicker, side: OrderSide) => {
    addBasketLeg({
      symbol: opt.symbol,
      underlying: opt.underlying,
      instrumentType: opt.contractType,
      side,
      quantity: Math.max(1, Math.floor(lotCount)),
      leverage: 1,
      contractValue: opt.contractValue || contractValue,
      strike: opt.strike,
      expiryCode: opt.expiryCode,
      expiryLabel: opt.expiryLabel,
    });
  };

  const priceDividerAfterStrike = useMemo(() => {
    if (liveRefPrice <= 0 || strikeRows.length === 0) return null;
    let lastBelow: number | null = null;
    for (const r of strikeRows) {
      if (r.strike <= liveRefPrice) lastBelow = r.strike;
      else break;
    }
    return lastBelow;
  }, [strikeRows, liveRefPrice]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 backdrop-blur-sm p-2 sm:p-4">
      <div className="w-full max-w-[1160px] max-h-[92vh] bg-[#101823] border border-white/15 rounded-lg shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 py-3 bg-[#141F2B] border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-sm sm:text-base font-bold text-[#E8EDF5] flex items-center gap-2">
              <span>Add Options to</span>
              <span className="text-[#3987FF]">{activeBasket.name}</span>
            </h2>
            <p className="text-[11px] text-[#8995A5]">
              Click <span className="text-[#00D68F] font-semibold">Buy</span> (Long) or{' '}
              <span className="text-[#FF4D5A] font-semibold">Sell</span> (Short) on any strike across any expiry.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close option chain"
            className="p-1.5 rounded-md border border-white/10 text-[#8995A5] hover:text-[#E8EDF5] hover:border-white/25"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Controls row: underlying, live futures price, search, jump ATM */}
        <div className="px-4 py-2.5 border-b border-white/[0.07] space-y-2.5 bg-[#0B121B]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 bg-[#080D14] p-0.5 rounded-md border border-white/10">
                {OPTIONS_UNDERLYINGS.map((u) => (
                  <button
                    key={u}
                    type="button"
                    onClick={() => {
                      setUnderlying(u);
                      setSelectedExpiry('');
                      autoScrolledKeyRef.current = '';
                    }}
                    className={`px-3 py-1 text-xs font-semibold rounded transition-colors ${
                      underlying === u ? 'bg-[#3987FF] text-white' : 'text-[#8995A5] hover:text-[#E8EDF5]'
                    }`}
                  >
                    {u === 'XAUT' ? 'GOLD (XAUT)' : u}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-3 px-2.5 py-1 rounded bg-[#080D14] border border-white/[0.08] text-[11px] font-num">
                <span className="text-[#8995A5] font-sans">
                  {perpSymbol}{' '}
                  <strong className="text-[#E8EDF5] font-num">
                    {futuresLtp !== null ? `$${formatPrice(futuresLtp, perpRef?.tickSize)}` : '—'}
                  </strong>
                </span>
                <span className="text-[#8995A5]">
                  Mark{' '}
                  <strong className="text-[#3987FF]">
                    {futuresMark !== null ? `$${formatPrice(futuresMark, perpRef?.tickSize)}` : '—'}
                  </strong>
                </span>
                {atmStrike !== null && (
                  <span className="text-amber-300 font-semibold">ATM ${atmStrike.toLocaleString()}</span>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#8995A5] absolute left-2 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={strikeQuery}
                  onChange={(e) => setStrikeQuery(e.target.value)}
                  placeholder="Strike / symbol"
                  className="pl-7 pr-2.5 py-1 text-xs rounded bg-[#080D14] border border-white/10 text-[#E8EDF5] w-32 sm:w-36 focus:outline-none focus:border-[#3987FF]"
                />
              </div>
              <button
                type="button"
                onClick={jumpToAtm}
                disabled={atmStrike === null}
                className="flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded bg-amber-500/15 border border-amber-400/50 text-amber-300 hover:bg-amber-500/25 disabled:opacity-40"
              >
                <Crosshair className="w-3.5 h-3.5" />
                <span>ATM</span>
              </button>
              <div className="flex items-center gap-0.5 p-0.5 bg-[#080D14] border border-white/10 rounded text-[11px]">
                <button
                  type="button"
                  onClick={() => setRangeMode('atm')}
                  className={`px-2 py-0.5 rounded ${rangeMode === 'atm' ? 'bg-[#141F2B] text-[#E8EDF5]' : 'text-[#8995A5]'}`}
                >
                  ±12
                </button>
                <button
                  type="button"
                  onClick={() => setRangeMode('all')}
                  className={`px-2 py-0.5 rounded ${rangeMode === 'all' ? 'bg-[#141F2B] text-[#E8EDF5]' : 'text-[#8995A5]'}`}
                >
                  All
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  setLoading(true);
                  void MarketDataService.fetchOptionsChain(underlying)
                    .then(setRawOptions)
                    .finally(() => setLoading(false));
                }}
                aria-label="Refresh options"
                className="p-1.5 rounded bg-[#080D14] border border-white/10 text-[#8995A5] hover:text-[#E8EDF5]"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-[#3987FF]' : ''}`} />
              </button>
            </div>
          </div>

          {/* Expiry selector */}
          {expiries.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              <span className="text-[10px] font-medium text-[#8995A5] mr-1 shrink-0">Expiry:</span>
              {expiries.map((ex) => (
                <button
                  key={ex.code}
                  type="button"
                  onClick={() => {
                    setSelectedExpiry(ex.code);
                    autoScrolledKeyRef.current = '';
                  }}
                  className={`px-2.5 py-1 text-[11px] font-num rounded border whitespace-nowrap shrink-0 transition-colors ${
                    selectedExpiry === ex.code
                      ? 'bg-[#141F2B] border-[#3987FF] text-[#E8EDF5] font-semibold'
                      : 'bg-[#080D14] border-white/[0.07] text-[#8995A5] hover:text-[#E8EDF5]'
                  }`}
                >
                  {ex.label}
                </button>
              ))}
            </div>
          )}

          {/* Delta Exchange Lot Size Control Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-[11px] text-[#8995A5] font-medium">Order Size:</span>
              <div className="flex items-center bg-[#080D14] border border-white/10 rounded p-0.5 text-[10px]">
                <button
                  type="button"
                  onClick={() => setQtyMode('lots')}
                  className={`px-2 py-0.5 rounded font-semibold ${qtyMode === 'lots' ? 'bg-[#3987FF] text-white' : 'text-[#8995A5]'}`}
                >
                  Lots
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setQtyMode('asset');
                    setAssetInput(formatAssetUnits(lotCount * contractValue));
                  }}
                  className={`px-2 py-0.5 rounded font-semibold ${qtyMode === 'asset' ? 'bg-[#3987FF] text-white' : 'text-[#8995A5]'}`}
                >
                  {underlying}
                </button>
              </div>

              {qtyMode === 'lots' ? (
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={lotCount}
                  onChange={(e) => handleLotChange(e.target.value)}
                  className="w-20 px-2 py-1 text-xs font-num rounded bg-[#080D14] border border-white/15 text-[#E8EDF5] text-right focus:outline-none focus:border-[#3987FF]"
                />
              ) : (
                <input
                  type="number"
                  min={contractValue}
                  step={contractValue}
                  value={assetInput}
                  onChange={(e) => handleAssetChange(e.target.value)}
                  className="w-24 px-2 py-1 text-xs font-num rounded bg-[#080D14] border border-white/15 text-[#E8EDF5] text-right focus:outline-none focus:border-[#3987FF]"
                />
              )}

              <div className="flex items-center gap-1">
                {LOT_PRESETS.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => handleLotChange(String(p))}
                    title={`${p} lot${p === 1 ? '' : 's'} = ${formatAssetUnits(p * contractValue, underlying)}`}
                    className={`px-2 py-0.5 text-[10px] font-num rounded border ${
                      lotCount === p
                        ? 'bg-[#3987FF]/20 border-[#3987FF] text-[#E8EDF5]'
                        : 'bg-[#080D14] border-white/10 text-[#8995A5] hover:text-[#E8EDF5]'
                    }`}
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>

            <div className="text-[11px] font-num flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[#8995A5]">
              <span>
                1 lot = <strong className="text-[#E8EDF5]">{formatAssetUnits(contractValue, underlying)}</strong>
              </span>
              <span className="text-[#3987FF] font-semibold">
                {formatLotBreakdown(lotCount, contractValue, underlying)}
              </span>
            </div>
          </div>
        </div>

        {/* Option Chain Table */}
        <div ref={scrollRef} className="flex-1 overflow-auto min-h-[260px]">
          {loading && allOptions.length === 0 ? (
            <div className="py-16 text-center text-xs text-[#8995A5]">
              Loading live {underlying} option chain from Delta Exchange...
            </div>
          ) : error && strikeRows.length === 0 ? (
            <div className="py-16 text-center text-xs text-[#FF4D5A]">{error}</div>
          ) : (
            <table className="w-full text-xs font-num border-collapse min-w-[780px]">
              <thead className="sticky top-0 z-20 bg-[#101823] border-b border-white/[0.08]">
                <tr className="text-[10px] text-[#8995A5]">
                  <th colSpan={5} className="py-1.5 px-2 text-center text-[#00D68F] font-semibold border-r border-white/[0.06]">
                    Calls ({underlying})
                  </th>
                  <th className="py-1.5 px-3 text-center text-[#E8EDF5] bg-[#141F2B] font-semibold">Strike</th>
                  <th colSpan={5} className="py-1.5 px-2 text-center text-[#FF4D5A] font-semibold border-l border-white/[0.06]">
                    Puts ({underlying})
                  </th>
                </tr>
                <tr className="text-[10px] text-[#8995A5] border-t border-white/[0.05]">
                  <th className="py-1.5 px-2 text-right">Delta</th>
                  <th className="py-1.5 px-2 text-right">IV</th>
                  <th className="py-1.5 px-2 text-right">Bid / Ask</th>
                  <th className="py-1.5 px-2 text-right">Mark</th>
                  <th className="py-1.5 px-2 text-right border-r border-white/[0.06]">Add</th>
                  <th className="py-1.5 px-3 text-center bg-[#141F2B]">USD</th>
                  <th className="py-1.5 px-2 text-left border-l border-white/[0.06]">Add</th>
                  <th className="py-1.5 px-2 text-left">Mark</th>
                  <th className="py-1.5 px-2 text-left">Bid / Ask</th>
                  <th className="py-1.5 px-2 text-left">IV</th>
                  <th className="py-1.5 px-2 text-left">Delta</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {strikeRows.map(({ strike, call, put }, idx) => {
                  const isAtm = atmStrike === strike;
                  const callItm = liveRefPrice > 0 && strike < liveRefPrice;
                  const putItm = liveRefPrice > 0 && strike > liveRefPrice;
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

                  const callBuyQty = call ? basketQtyMap.get(`${call.symbol}_buy`) ?? 0 : 0;
                  const callSellQty = call ? basketQtyMap.get(`${call.symbol}_sell`) ?? 0 : 0;
                  const putBuyQty = put ? basketQtyMap.get(`${put.symbol}_buy`) ?? 0 : 0;
                  const putSellQty = put ? basketQtyMap.get(`${put.symbol}_sell`) ?? 0 : 0;

                  const showDividerBeforeFirst = idx === 0 && priceDividerAfterStrike === null && liveRefPrice > 0;
                  const showDividerAfter = priceDividerAfterStrike === strike;

                  const divider = (
                    <tr key={`div_${strike}`} className="bg-[#3987FF]/15 border-y border-[#3987FF]/70">
                      <td colSpan={11} className="py-1 px-3 text-center text-[11px] font-num">
                        <span className="text-[#3987FF] font-semibold mr-2">{perpSymbol} Live:</span>
                        <span className="text-[#E8EDF5] font-bold">
                          ${futuresLtp !== null ? formatPrice(futuresLtp, perpRef?.tickSize) : '—'}
                        </span>
                      </td>
                    </tr>
                  );

                  return (
                    <React.Fragment key={strike}>
                      {showDividerBeforeFirst && divider}
                      <tr ref={isAtm ? atmRowRef : undefined} className={isAtm ? 'relative z-[1]' : 'hover:bg-white/[0.02]'}>
                        {/* Calls */}
                        <td className={`py-2 px-2 text-right ${isAtm ? 'text-amber-200 font-semibold' : 'text-[#E8EDF5]'} ${callBg}`}>
                          {formatGreek(call?.greeks?.delta, 2)}
                        </td>
                        <td className={`py-2 px-2 text-right ${isAtm ? 'text-amber-200' : 'text-[#8995A5]'} ${callBg}`}>
                          {call?.ivMark ? `${(call.ivMark * 100).toFixed(1)}%` : '—'}
                        </td>
                        <td className={`py-2 px-2 text-right whitespace-nowrap text-[#8995A5] ${callBg}`}>
                          {call ? `${call.bestBid ? formatPrice(call.bestBid) : '—'} / ${call.bestAsk ? formatPrice(call.bestAsk) : '—'}` : '—'}
                        </td>
                        <td className={`py-2 px-2 text-right font-semibold ${isAtm ? 'text-amber-200' : 'text-[#3987FF]'} ${callBg}`}>
                          {call ? formatPrice(call.markPrice) : '—'}
                        </td>
                        <td className={`py-2 px-2 text-right border-r border-white/[0.06] whitespace-nowrap ${callBg}`}>
                          {call ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => addStrikeLeg(call, 'buy')}
                                title={`Long Call ${call.symbol} (${formatLotBreakdown(lotCount, call.contractValue, underlying)})`}
                                className={`px-2 py-0.5 rounded text-[10px] font-sans font-bold transition-colors ${
                                  callBuyQty > 0
                                    ? 'bg-[#00D68F] text-[#080D14]'
                                    : 'bg-[#00D68F]/20 text-[#00D68F] hover:bg-[#00D68F] hover:text-[#080D14]'
                                }`}
                              >
                                B{callBuyQty > 0 ? ` (${callBuyQty})` : ''}
                              </button>
                              <button
                                type="button"
                                onClick={() => addStrikeLeg(call, 'sell')}
                                title={`Short Call ${call.symbol} (${formatLotBreakdown(lotCount, call.contractValue, underlying)})`}
                                className={`px-2 py-0.5 rounded text-[10px] font-sans font-bold transition-colors ${
                                  callSellQty > 0
                                    ? 'bg-[#FF4D5A] text-white'
                                    : 'bg-[#FF4D5A]/20 text-[#FF4D5A] hover:bg-[#FF4D5A] hover:text-white'
                                }`}
                              >
                                S{callSellQty > 0 ? ` (${callSellQty})` : ''}
                              </button>
                            </div>
                          ) : (
                            '—'
                          )}
                        </td>

                        {/* Strike */}
                        <td
                          className={`py-2 px-3 text-center whitespace-nowrap ${
                            isAtm
                              ? 'bg-amber-400/25 border-y border-amber-400 text-amber-200 font-bold'
                              : 'bg-[#141F2B] text-[#E8EDF5] font-semibold'
                          }`}
                        >
                          <div>{strike.toLocaleString()}</div>
                          {isAtm && <div className="text-[9px] font-sans text-amber-300 leading-none">ATM</div>}
                        </td>

                        {/* Puts */}
                        <td className={`py-2 px-2 text-left border-l border-white/[0.06] whitespace-nowrap ${putBg}`}>
                          {put ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => addStrikeLeg(put, 'buy')}
                                title={`Long Put ${put.symbol} (${formatLotBreakdown(lotCount, put.contractValue, underlying)})`}
                                className={`px-2 py-0.5 rounded text-[10px] font-sans font-bold transition-colors ${
                                  putBuyQty > 0
                                    ? 'bg-[#00D68F] text-[#080D14]'
                                    : 'bg-[#00D68F]/20 text-[#00D68F] hover:bg-[#00D68F] hover:text-[#080D14]'
                                }`}
                              >
                                B{putBuyQty > 0 ? ` (${putBuyQty})` : ''}
                              </button>
                              <button
                                type="button"
                                onClick={() => addStrikeLeg(put, 'sell')}
                                title={`Short Put ${put.symbol} (${formatLotBreakdown(lotCount, put.contractValue, underlying)})`}
                                className={`px-2 py-0.5 rounded text-[10px] font-sans font-bold transition-colors ${
                                  putSellQty > 0
                                    ? 'bg-[#FF4D5A] text-white'
                                    : 'bg-[#FF4D5A]/20 text-[#FF4D5A] hover:bg-[#FF4D5A] hover:text-white'
                                }`}
                              >
                                S{putSellQty > 0 ? ` (${putSellQty})` : ''}
                              </button>
                            </div>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className={`py-2 px-2 text-left font-semibold ${isAtm ? 'text-amber-200' : 'text-[#3987FF]'} ${putBg}`}>
                          {put ? formatPrice(put.markPrice) : '—'}
                        </td>
                        <td className={`py-2 px-2 text-left whitespace-nowrap text-[#8995A5] ${putBg}`}>
                          {put ? `${put.bestBid ? formatPrice(put.bestBid) : '—'} / ${put.bestAsk ? formatPrice(put.bestAsk) : '—'}` : '—'}
                        </td>
                        <td className={`py-2 px-2 text-left ${isAtm ? 'text-amber-200' : 'text-[#8995A5]'} ${putBg}`}>
                          {put?.ivMark ? `${(put.ivMark * 100).toFixed(1)}%` : '—'}
                        </td>
                        <td className={`py-2 px-2 text-left ${isAtm ? 'text-amber-200 font-semibold' : 'text-[#E8EDF5]'} ${putBg}`}>
                          {formatGreek(put?.greeks?.delta, 2)}
                        </td>
                      </tr>
                      {showDividerAfter && divider}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Footer */}
        <div className="shrink-0 px-4 py-2.5 bg-[#141F2B] border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
          <div className="text-[11px] text-[#8995A5] font-num">
            Basket: <strong className="text-[#E8EDF5] font-sans">{activeBasket.name}</strong> ·{' '}
            <strong className="text-[#3987FF]">{activeBasket.legs.length}</strong> leg(s) added ·{' '}
            <span>Adding {formatLotBreakdown(lotCount, contractValue, underlying)} per click</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 text-xs font-semibold rounded-md border border-white/15 text-[#E8EDF5] hover:border-[#3987FF]"
            >
              Done — View Basket
            </button>
            {activeBasket.legs.length > 0 && (
              <button
                type="button"
                disabled={placingBasket}
                onClick={async () => {
                  setPlacingBasket(true);
                  try {
                    const res = await executeActiveBasket();
                    if (res.ok) {
                      onClose();
                      setActiveTab('futures');
                    }
                  } finally {
                    setPlacingBasket(false);
                  }
                }}
                className="px-4 py-1.5 text-xs font-bold rounded-md bg-[#00D68F] text-[#080D14] hover:bg-[#00D68F]/90 disabled:opacity-45 whitespace-nowrap"
              >
                {placingBasket
                  ? 'Placing...'
                  : `Place Basket Order (${activeBasket.legs.length}) @ Market`}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
