import React, { useEffect, useMemo, useState } from 'react';
import {
  Briefcase,
  ChevronDown,
  ChevronUp,
  Layers,
  Minus,
  Plus,
  Search,
  Trash2,
  X,
  AlertTriangle,
  TableProperties,
} from 'lucide-react';
import { useTrading } from '../context/TradingContext.tsx';
import { calculateTradingFee, getValuationPrice } from '../services/PnLEngine.ts';
import { calculateInitialMargin } from '../services/RiskManagementEngine.ts';
import type { MarketTicker, OrderSide } from '../types/trading.ts';
import {
  formatAssetUnits,
  formatLotBreakdown,
  formatPrice,
  formatUsd,
} from '../utils/format.ts';
import { BasketOptionChainModal } from './BasketOptionChainModal.tsx';

function estimateBasketFillPrice(ticker: MarketTicker | undefined, side: OrderSide, slippageBps: number): number {
  if (!ticker) return 0;
  const base =
    side === 'buy'
      ? (ticker.bestAsk ?? ticker.markPrice ?? ticker.ltp)
      : (ticker.bestBid ?? ticker.markPrice ?? ticker.ltp);
  if (!base || base <= 0) return 0;
  const slip = Math.max(0, slippageBps) / 10000;
  return side === 'buy' ? base * (1 + slip) : base * (1 - slip);
}

export const BasketDrawer: React.FC = () => {
  const {
    baskets,
    activeBasket,
    setActiveBasketId,
    basketOpen,
    setBasketOpen,
    basketMinimized,
    setBasketMinimized,
    createBasket,
    deleteBasket,
    addBasketLeg,
    updateBasketLeg,
    removeBasketLeg,
    clearActiveBasket,
    executeActiveBasket,
    futuresTickers,
    tickersMap,
    account,
    accountSummary,
    setActiveTab,
    selectedOptionUnderlying,
  } = useTrading();

  const [creatingBasket, setCreatingBasket] = useState(false);
  const [newBasketName, setNewBasketName] = useState('');
  const [executing, setExecuting] = useState(false);
  const [optionChainOpen, setOptionChainOpen] = useState(false);

  // Quick-add Future form inside the basket
  const [showAddBar, setShowAddBar] = useState(true);
  const [addSearch, setAddSearch] = useState<string>('');
  const [addSymbol, setAddSymbol] = useState<string>('BTCUSD');
  const [addSide, setAddSide] = useState<OrderSide>('buy');
  const [addQtyMode, setAddQtyMode] = useState<'lots' | 'asset'>('lots');
  const [addQty, setAddQty] = useState<string>('10');
  const [addAssetInput, setAddAssetInput] = useState<string>('');
  const [addLev, setAddLev] = useState<string>(String(account?.defaultLeverage ?? 10));

  const filteredFutures = useMemo(() => {
    const q = addSearch.trim().toLowerCase();
    return futuresTickers.filter(
      (t) => !q || t.symbol.toLowerCase().includes(q) || t.underlying.toLowerCase().includes(q),
    );
  }, [futuresTickers, addSearch]);

  useEffect(() => {
    if (filteredFutures.length > 0 && !filteredFutures.some((c) => c.symbol === addSymbol)) {
      setAddSymbol(filteredFutures[0].symbol);
    }
  }, [filteredFutures, addSymbol]);

  const selectedFuture = filteredFutures.find((c) => c.symbol === addSymbol) ?? tickersMap.get(addSymbol);
  const selectedContractVal = selectedFuture?.contractValue ?? 0.001;
  const selectedUnderlying = selectedFuture?.underlying ?? 'BTC';
  const addLotCount = Math.max(1, Math.floor(Number(addQty) || 1));

  useEffect(() => {
    if (addQtyMode === 'lots') {
      setAddAssetInput(formatAssetUnits(addLotCount * selectedContractVal));
    }
  }, [addLotCount, selectedContractVal, addQtyMode]);

  const slippageBps = account?.slippageBps ?? 2;
  const fallbackFeeRate = account?.takerFeeRate ?? 0.0005;

  // Compute live per-leg and total capital required
  const valuation = useMemo(() => {
    let totalMargin = 0;
    let totalFees = 0;
    let netDelta = 0;
    let futuresCount = 0;
    let optionsCount = 0;
    let missingQuoteCount = 0;

    const legs = activeBasket.legs.map((leg) => {
      const ticker = tickersMap.get(leg.symbol);
      const isOption = leg.instrumentType !== 'perpetual_futures';
      if (isOption) optionsCount += 1;
      else futuresCount += 1;

      const fillPrice = estimateBasketFillPrice(ticker, leg.side, slippageBps);
      if (fillPrice <= 0) missingQuoteCount += 1;

      const cv = ticker?.contractValue ?? leg.contractValue;
      const spotRef = isOption
        ? (ticker?.indexPrice ?? getValuationPrice(tickersMap.get(`${leg.underlying}USD`)))
        : 0;
      const effLev = isOption ? 1 : Math.min(Math.max(1, leg.leverage), ticker?.maxLeverage ?? 200);
      const margin =
        fillPrice > 0
          ? calculateInitialMargin(leg.instrumentType, leg.side, fillPrice, leg.quantity, cv, effLev, spotRef)
          : 0;
      const fee =
        fillPrice > 0
          ? calculateTradingFee(fillPrice, leg.quantity, cv, ticker?.takerFeeRate ?? fallbackFeeRate, isOption)
          : 0;

      const dir = leg.side === 'buy' ? 1 : -1;
      const contractMult = leg.quantity * cv;
      if (isOption) {
        const d = ticker?.greeks?.delta ?? 0;
        netDelta += dir * d * contractMult;
      } else {
        netDelta += dir * contractMult;
      }

      totalMargin += margin;
      totalFees += fee;

      return {
        leg,
        ticker,
        isOption,
        effLev,
        fillPrice,
        margin,
        fee,
        cv,
        totalLegCost: margin + fee,
        maxLev: ticker?.maxLeverage ?? 200,
      };
    });

    const totalCapital = totalMargin + totalFees;
    const availableBalance = accountSummary.availableBalance;
    const remainingBalance = availableBalance - totalCapital;
    const insufficient = Boolean(account && totalCapital > availableBalance);

    return {
      legs,
      totalMargin,
      totalFees,
      totalCapital,
      availableBalance,
      remainingBalance,
      netDelta,
      futuresCount,
      optionsCount,
      missingQuoteCount,
      insufficient,
    };
  }, [activeBasket.legs, tickersMap, slippageBps, fallbackFeeRate, accountSummary.availableBalance, account]);

  const handleCreateBasket = (e: React.FormEvent) => {
    e.preventDefault();
    createBasket(newBasketName);
    setNewBasketName('');
    setCreatingBasket(false);
  };

  const handleQuickAddFuture = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFuture) return;
    const lev = Math.min(selectedFuture.maxLeverage, Math.max(1, Math.floor(Number(addLev) || 1)));
    addBasketLeg({
      symbol: selectedFuture.symbol,
      underlying: selectedFuture.underlying,
      instrumentType: 'perpetual_futures',
      side: addSide,
      quantity: addLotCount,
      leverage: lev,
      contractValue: selectedFuture.contractValue,
    });
  };

  const handleAddAssetChange = (val: string) => {
    setAddAssetInput(val);
    const num = Number(val);
    if (Number.isFinite(num) && num > 0 && selectedContractVal > 0) {
      setAddQty(String(Math.max(1, Math.round(num / selectedContractVal))));
    }
  };

  const handleExecuteAll = async () => {
    setExecuting(true);
    try {
      const res = await executeActiveBasket();
      if (res.ok) {
        setActiveTab('futures');
      }
    } finally {
      setExecuting(false);
    }
  };

  if (!basketOpen) {
    return (
      <BasketOptionChainModal
        open={optionChainOpen}
        initialUnderlying={selectedOptionUnderlying}
        onClose={() => setOptionChainOpen(false)}
      />
    );
  }

  // Minimized floating bar at bottom-right
  if (basketMinimized) {
    return (
      <>
        <div className="fixed bottom-4 right-4 z-50 w-[min(430px,calc(100vw-2rem))] bg-[#141F2B] border border-[#3987FF]/40 rounded-lg shadow-2xl px-3.5 py-2.5 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setBasketMinimized(false)}
            className="flex items-center gap-2.5 min-w-0 text-left group"
            title="Expand basket"
          >
            <div className="w-8 h-8 rounded-md bg-[#3987FF]/15 text-[#3987FF] flex items-center justify-center shrink-0">
              <Briefcase className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[#E8EDF5] truncate group-hover:text-[#3987FF] transition-colors">
                {activeBasket.name}
              </div>
              <div className="text-[11px] font-num text-[#8995A5]">
                {activeBasket.legs.length} leg{activeBasket.legs.length === 1 ? '' : 's'} · Est.{' '}
                <span className="text-[#E8EDF5]">{formatUsd(valuation.totalCapital)}</span>
              </div>
            </div>
          </button>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={executing || activeBasket.legs.length === 0 || valuation.insufficient}
              onClick={() => void handleExecuteAll()}
              className="px-3 py-1.5 text-xs font-semibold rounded-md bg-[#00D68F] text-[#080D14] hover:bg-[#00D68F]/90 disabled:opacity-40 whitespace-nowrap"
            >
              {executing ? 'Placing...' : 'Place All'}
            </button>
            <button
              type="button"
              onClick={() => setBasketMinimized(false)}
              aria-label="Expand basket"
              title="Expand basket"
              className="p-1.5 rounded-md border border-white/10 text-[#8995A5] hover:text-[#E8EDF5] hover:border-white/25"
            >
              <ChevronUp className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setBasketOpen(false)}
              aria-label="Hide basket"
              title="Hide basket"
              className="p-1.5 rounded-md text-[#8995A5] hover:text-[#E8EDF5]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <BasketOptionChainModal
          open={optionChainOpen}
          initialUnderlying={selectedOptionUnderlying}
          onClose={() => setOptionChainOpen(false)}
        />
      </>
    );
  }

  return (
    <>
      <aside
        aria-label="Multi-Order Basket"
        className="fixed bottom-3 right-3 z-50 w-[min(470px,calc(100vw-1.5rem))] max-h-[calc(100dvh-1.5rem)] sm:max-h-[calc(100dvh-4rem)] bg-[#101823] border border-white/15 rounded-lg shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="shrink-0 px-3.5 py-2 bg-[#141F2B] border-b border-white/[0.08] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <Briefcase className="w-4 h-4 text-[#3987FF] shrink-0" />
            <select
              value={activeBasket.id}
              onChange={(e) => setActiveBasketId(e.target.value)}
              aria-label="Select basket"
              className="bg-[#080D14] border border-white/15 rounded px-2 py-1 text-xs font-semibold text-[#E8EDF5] focus:outline-none focus:border-[#3987FF] max-w-[180px] truncate"
            >
              {baskets.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.legs.length})
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setCreatingBasket((v) => !v)}
              title="Create new basket"
              className="px-2 py-1 text-[11px] font-medium rounded border border-white/15 text-[#E8EDF5] hover:border-[#3987FF] flex items-center gap-1 whitespace-nowrap"
            >
              <Plus className="w-3 h-3" />
              <span>New</span>
            </button>
            {baskets.length > 1 && (
              <button
                type="button"
                onClick={() => deleteBasket(activeBasket.id)}
                title="Delete current basket"
                className="p-1 text-[#8995A5] hover:text-[#FF4D5A]"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setBasketMinimized(true)}
              title="Minimize basket"
              aria-label="Minimize basket"
              className="px-2 py-1 rounded border border-white/10 text-[11px] text-[#8995A5] hover:text-[#E8EDF5] hover:border-white/25 flex items-center gap-1"
            >
              <Minus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Minimize</span>
            </button>
            <button
              type="button"
              onClick={() => setBasketOpen(false)}
              title="Hide basket"
              aria-label="Hide basket"
              className="p-1 text-[#8995A5] hover:text-[#E8EDF5]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Inline create new basket form */}
        {creatingBasket && (
          <form
            onSubmit={handleCreateBasket}
            className="shrink-0 px-3.5 py-2 bg-[#080D14] border-b border-white/[0.08] flex items-center gap-2"
          >
            <input
              type="text"
              autoFocus
              value={newBasketName}
              onChange={(e) => setNewBasketName(e.target.value)}
              placeholder="Basket name (e.g. BTC Delta Hedge)"
              maxLength={60}
              className="flex-1 px-2.5 py-1.5 text-xs rounded bg-[#101823] border border-white/15 text-[#E8EDF5] focus:outline-none focus:border-[#3987FF]"
            />
            <button
              type="submit"
              className="px-3 py-1.5 text-xs font-semibold rounded bg-[#3987FF] text-white hover:bg-[#3987FF]/90"
            >
              Create
            </button>
            <button
              type="button"
              onClick={() => setCreatingBasket(false)}
              className="px-2 py-1.5 text-xs text-[#8995A5] hover:text-[#E8EDF5]"
            >
              Cancel
            </button>
          </form>
        )}

        {/* Quick Add Future / Option Chain section */}
        <div className="shrink-0 border-b border-white/[0.08] bg-[#0B121B]">
          <button
            type="button"
            onClick={() => setShowAddBar((v) => !v)}
            className="w-full px-3.5 py-1.5 flex items-center justify-between text-[11px] font-medium text-[#8995A5] hover:text-[#E8EDF5]"
          >
            <span className="flex items-center gap-1.5">
              <Plus className="w-3.5 h-3.5 text-[#3987FF]" />
              Quick Add Future / Option Leg
            </span>
            {showAddBar ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>

          {showAddBar && (
            <form onSubmit={handleQuickAddFuture} className="px-3.5 pb-2.5 space-y-2">
              <div className="flex items-center gap-1.5">
                <div className="grid grid-cols-2 p-0.5 bg-[#080D14] rounded border border-white/10 text-[11px] shrink-0">
                  <button
                    type="button"
                    className="px-2.5 py-1 rounded font-semibold bg-[#3987FF] text-white"
                  >
                    Future
                  </button>
                  <button
                    type="button"
                    onClick={() => setOptionChainOpen(true)}
                    title="Open live Option Chain to pick any strike & expiry"
                    className="px-2.5 py-1 rounded font-semibold text-[#E8EDF5] hover:bg-[#3987FF]/20 hover:text-[#3987FF] transition-colors flex items-center gap-1"
                  >
                    <TableProperties className="w-3 h-3" />
                    <span>Option Chain</span>
                  </button>
                </div>

                <div className="relative flex-1 min-w-0">
                  <Search className="w-3 h-3 text-[#8995A5] absolute left-2 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={addSearch}
                    onChange={(e) => setAddSearch(e.target.value)}
                    placeholder="Filter future..."
                    className="w-full pl-6 pr-2 py-1 text-[11px] rounded bg-[#080D14] border border-white/10 text-[#E8EDF5] focus:outline-none focus:border-[#3987FF]"
                  />
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <select
                  value={addSymbol}
                  onChange={(e) => setAddSymbol(e.target.value)}
                  aria-label="Futures contract symbol"
                  className="flex-1 min-w-0 bg-[#080D14] border border-white/10 rounded px-2 py-1 text-[11px] font-num text-[#E8EDF5]"
                >
                  {filteredFutures.length === 0 ? (
                    <option value="">No matches</option>
                  ) : (
                    filteredFutures.slice(0, 120).map((c) => (
                      <option key={c.symbol} value={c.symbol}>
                        {c.symbol}
                        {c.markPrice ? ` ($${formatPrice(c.markPrice, c.tickSize)})` : ''} · 1 lot={formatAssetUnits(c.contractValue, c.underlying)}
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div className="flex items-center gap-1.5">
                <div className="grid grid-cols-2 p-0.5 bg-[#080D14] rounded border border-white/10 text-[11px] shrink-0">
                  <button
                    type="button"
                    onClick={() => setAddSide('buy')}
                    className={`px-2 py-1 rounded font-semibold ${
                      addSide === 'buy' ? 'bg-[#00D68F] text-[#080D14]' : 'text-[#8995A5]'
                    }`}
                  >
                    Buy
                  </button>
                  <button
                    type="button"
                    onClick={() => setAddSide('sell')}
                    className={`px-2 py-1 rounded font-semibold ${
                      addSide === 'sell' ? 'bg-[#FF4D5A] text-white' : 'text-[#8995A5]'
                    }`}
                  >
                    Sell
                  </button>
                </div>

                {/* Lots / Underlying toggle */}
                <div className="flex items-center bg-[#080D14] border border-white/10 rounded p-0.5 text-[10px] shrink-0">
                  <button
                    type="button"
                    onClick={() => setAddQtyMode('lots')}
                    className={`px-1.5 py-0.5 rounded font-semibold ${addQtyMode === 'lots' ? 'bg-[#141F2B] text-[#E8EDF5]' : 'text-[#8995A5]'}`}
                  >
                    Lots
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAddQtyMode('asset');
                      setAddAssetInput(formatAssetUnits(addLotCount * selectedContractVal));
                    }}
                    className={`px-1.5 py-0.5 rounded font-semibold ${addQtyMode === 'asset' ? 'bg-[#141F2B] text-[#E8EDF5]' : 'text-[#8995A5]'}`}
                  >
                    {selectedUnderlying}
                  </button>
                </div>

                {addQtyMode === 'lots' ? (
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={addQty}
                    onChange={(e) => setAddQty(e.target.value)}
                    title="Lot size (Contracts)"
                    className="w-16 px-1.5 py-1 text-[11px] font-num rounded bg-[#080D14] border border-white/10 text-[#E8EDF5] text-right"
                  />
                ) : (
                  <input
                    type="number"
                    min={selectedContractVal}
                    step={selectedContractVal}
                    value={addAssetInput}
                    onChange={(e) => handleAddAssetChange(e.target.value)}
                    title={`Quantity in ${selectedUnderlying}`}
                    className="w-20 px-1.5 py-1 text-[11px] font-num rounded bg-[#080D14] border border-white/10 text-[#E8EDF5] text-right"
                  />
                )}

                <div className="flex items-center gap-0.5">
                  <input
                    type="number"
                    min="1"
                    max={selectedFuture?.maxLeverage ?? 200}
                    step="1"
                    value={addLev}
                    onChange={(e) => setAddLev(e.target.value)}
                    title="Leverage"
                    className="w-12 px-1.5 py-1 text-[11px] font-num rounded bg-[#080D14] border border-white/10 text-[#E8EDF5] text-right"
                  />
                  <span className="text-[10px] text-[#8995A5]">x</span>
                </div>

                <button
                  type="submit"
                  disabled={!selectedFuture}
                  className="ml-auto px-2.5 py-1 text-[11px] font-semibold rounded bg-[#3987FF] text-white hover:bg-[#3987FF]/90 disabled:opacity-40 whitespace-nowrap"
                >
                  + Add
                </button>
              </div>

              {/* Delta Exchange Lot Size Breakdown */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-num text-[#8995A5]">
                <span>
                  1 lot = <strong className="text-[#E8EDF5]">{formatAssetUnits(selectedContractVal, selectedUnderlying)}</strong>
                </span>
                <span className="text-[#3987FF] font-semibold">
                  {formatLotBreakdown(addLotCount, selectedContractVal, selectedUnderlying)}
                </span>
              </div>
            </form>
          )}
        </div>

        {/* Basket legs list */}
        <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-white/[0.05]">
          {valuation.legs.length === 0 ? (
            <div className="py-9 px-4 text-center space-y-2">
              <Layers className="w-6 h-6 text-[#8995A5]/60 mx-auto" />
              <div className="text-xs font-medium text-[#E8EDF5]">Your basket is empty</div>
              <p className="text-[11px] text-[#8995A5]">
                Add Futures above or click <strong className="text-[#3987FF]">Option Chain</strong> to pick any Call/Put strike &amp; expiry.
              </p>
              <button
                type="button"
                onClick={() => setOptionChainOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-[#3987FF]/15 border border-[#3987FF]/45 text-[#3987FF] hover:bg-[#3987FF] hover:text-white transition-colors"
              >
                <TableProperties className="w-3.5 h-3.5" />
                <span>Open Option Chain</span>
              </button>
            </div>
          ) : (
            valuation.legs.map(({ leg, ticker, isOption, effLev, fillPrice, margin, fee, cv, maxLev }) => {
              const typeLabel =
                leg.instrumentType === 'perpetual_futures'
                  ? 'FUT'
                  : leg.instrumentType === 'call_options'
                    ? 'CALL'
                    : 'PUT';

              return (
                <div key={leg.id} className="px-3.5 py-2.5 hover:bg-white/[0.02] space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => updateBasketLeg(leg.id, { side: leg.side === 'buy' ? 'sell' : 'buy' })}
                          title="Toggle Long / Short"
                          className={`px-1.5 py-0.5 text-[10px] font-bold rounded uppercase ${
                            leg.side === 'buy'
                              ? 'bg-[#00D68F]/20 text-[#00D68F]'
                              : 'bg-[#FF4D5A]/20 text-[#FF4D5A]'
                          }`}
                        >
                          {leg.side === 'buy' ? 'Long' : 'Short'}
                        </button>
                        <span className="text-xs font-semibold text-[#E8EDF5] font-num truncate">{leg.symbol}</span>
                        <span className="text-[10px] text-[#8995A5] font-medium">{typeLabel}</span>
                      </div>
                      <div className="text-[10px] text-[#8995A5] font-num mt-0.5">
                        Mkt Est:{' '}
                        <span className="text-[#E8EDF5]">
                          {fillPrice > 0 ? `$${formatPrice(fillPrice, ticker?.tickSize)}` : 'No live quote'}
                        </span>
                        {leg.expiryLabel ? ` · ${leg.expiryLabel}` : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => removeBasketLeg(leg.id)}
                      aria-label={`Remove ${leg.symbol}`}
                      title="Remove from basket"
                      className="p-1 text-[#8995A5] hover:text-[#FF4D5A] shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[11px] font-num">
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <label className="flex items-center gap-1 text-[#8995A5]">
                          <span className="font-sans text-[10px]">Lots</span>
                          <input
                            type="number"
                            min="1"
                            step="1"
                            value={leg.quantity}
                            onChange={(e) => updateBasketLeg(leg.id, { quantity: Number(e.target.value) })}
                            className="w-16 px-1.5 py-0.5 rounded bg-[#080D14] border border-white/15 text-[#E8EDF5] text-right focus:outline-none focus:border-[#3987FF]"
                          />
                        </label>
                        {!isOption && (
                          <label className="flex items-center gap-1 text-[#8995A5]">
                            <span className="font-sans text-[10px]">Lev</span>
                            <input
                              type="number"
                              min="1"
                              max={maxLev}
                              step="1"
                              value={effLev}
                              onChange={(e) => updateBasketLeg(leg.id, { leverage: Number(e.target.value) })}
                              className="w-14 px-1.5 py-0.5 rounded bg-[#080D14] border border-white/15 text-[#E8EDF5] text-right focus:outline-none focus:border-[#3987FF]"
                            />
                            <span className="text-[10px]">x</span>
                          </label>
                        )}
                      </div>
                      <div className="text-[10px] text-[#8995A5]">
                        <span className="text-[#3987FF] font-medium">
                          {formatLotBreakdown(leg.quantity, cv, leg.underlying)}
                        </span>
                        <span className="ml-1.5 opacity-80">
                          (1 lot = {formatAssetUnits(cv, leg.underlying)})
                        </span>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-[#E8EDF5] font-medium">{formatUsd(margin)}</div>
                      <div className="text-[10px] text-[#8995A5]">Fee {formatUsd(fee)}</div>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Pinned Capital Requirement Summary & Place Basket Order Footer */}
        <div className="shrink-0 border-t border-white/15 bg-[#141F2B] px-3.5 py-2.5 space-y-2 shadow-[0_-6px_20px_rgba(0,0,0,0.4)]">
          <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] font-num">
            <div className="flex justify-between gap-2 text-[#8995A5]">
              <span className="font-sans">Margin</span>
              <span className="text-[#E8EDF5]">{formatUsd(valuation.totalMargin)}</span>
            </div>
            <div className="flex justify-between gap-2 text-[#8995A5]">
              <span className="font-sans">Est. Fees</span>
              <span className="text-[#E8EDF5]">{formatUsd(valuation.totalFees)}</span>
            </div>
            <div className="flex justify-between gap-2 text-[#8995A5]">
              <span className="font-sans">Legs</span>
              <span className="text-[#E8EDF5]">
                {valuation.futuresCount}F · {valuation.optionsCount}O
              </span>
            </div>
            <div className="flex justify-between gap-2 text-[#8995A5]">
              <span className="font-sans">Net Delta</span>
              <span className={valuation.netDelta >= 0 ? 'text-[#00D68F]' : 'text-[#FF4D5A]'}>
                {valuation.netDelta >= 0 ? '+' : ''}
                {valuation.netDelta.toFixed(4)}
              </span>
            </div>
          </div>

          <div className="flex items-center justify-between pt-1.5 border-t border-white/[0.08] text-xs font-num">
            <div>
              <span className="font-sans font-semibold text-[#E8EDF5]">Total Capital Required</span>
              <div className="text-[10px] text-[#8995A5]">
                Avail {formatUsd(valuation.availableBalance)} · Rem{' '}
                <span className={valuation.remainingBalance >= 0 ? 'text-[#00D68F]' : 'text-[#FF4D5A]'}>
                  {formatUsd(valuation.remainingBalance)}
                </span>
              </div>
            </div>
            <span className={`text-sm font-bold ${valuation.insufficient ? 'text-[#FF4D5A]' : 'text-[#3987FF]'}`}>
              {formatUsd(valuation.totalCapital)}
            </span>
          </div>

          {valuation.insufficient && (
            <div className="flex items-center gap-1.5 text-[11px] text-[#FF4D5A] bg-[#FF4D5A]/10 border border-[#FF4D5A]/30 rounded px-2.5 py-1">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>Insufficient available margin for this basket.</span>
            </div>
          )}

          {valuation.missingQuoteCount > 0 && activeBasket.legs.length > 0 && (
            <div className="flex items-center gap-1.5 text-[11px] text-amber-300 bg-amber-400/10 border border-amber-400/30 rounded px-2.5 py-1">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>Waiting for live quote on {valuation.missingQuoteCount} leg(s)...</span>
            </div>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={activeBasket.legs.length === 0}
              onClick={clearActiveBasket}
              className="px-2.5 py-2 text-xs font-medium rounded-md border border-white/15 text-[#8995A5] hover:text-[#E8EDF5] hover:border-white/30 disabled:opacity-40 shrink-0"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={() => setBasketMinimized(true)}
              className="px-2.5 py-2 text-xs font-medium rounded-md border border-white/15 text-[#E8EDF5] hover:border-[#3987FF] shrink-0"
            >
              Minimize
            </button>
            <button
              type="button"
              disabled={
                executing ||
                activeBasket.legs.length === 0 ||
                valuation.insufficient ||
                valuation.missingQuoteCount > 0
              }
              onClick={() => void handleExecuteAll()}
              className="flex-1 py-2.5 px-3 text-xs font-bold rounded-md bg-[#00D68F] text-[#080D14] hover:bg-[#00D68F]/90 disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
            >
              {executing
                ? 'Placing Basket...'
                : activeBasket.legs.length === 0
                  ? 'Place Basket Order'
                  : valuation.insufficient
                    ? 'Insufficient Margin'
                    : valuation.missingQuoteCount > 0
                      ? 'Waiting Live Quote...'
                      : `Place Basket Order (${activeBasket.legs.length}) @ Market`}
            </button>
          </div>
        </div>
      </aside>

      <BasketOptionChainModal
        open={optionChainOpen}
        initialUnderlying={selectedOptionUnderlying}
        onClose={() => setOptionChainOpen(false)}
      />
    </>
  );
};
