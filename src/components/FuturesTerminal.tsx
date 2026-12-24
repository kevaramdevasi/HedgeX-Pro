import React, { useEffect, useMemo, useState } from 'react';
import { Briefcase } from 'lucide-react';
import { useTrading } from '../context/TradingContext.tsx';
import { previewFuturesOrder } from '../services/FuturesTradingEngine.ts';
import type { MarginMode, OrderSide, OrderType } from '../types/trading.ts';
import {
  formatAssetUnits,
  formatCompactUsd,
  formatFundingRate,
  formatLotBreakdown,
  formatPct,
  formatPrice,
  formatUsd,
} from '../utils/format.ts';
import { CandleChart } from './CandleChart.tsx';
import { OrderBookPanel } from './OrderBookPanel.tsx';
import { PositionsPanel } from './PositionsPanel.tsx';
import { CORE_WATCHLIST_SYMBOLS } from '../services/MarketDataService.ts';

export const FuturesTerminal: React.FC = () => {
  const {
    selectedSymbol,
    setSelectedSymbol,
    futuresTickers,
    getTicker,
    account,
    accountSummary,
    placeOrder,
    addBasketLeg,
  } = useTrading();

  const ticker = getTicker(selectedSymbol);

  const [side, setSide] = useState<OrderSide>('buy');
  const [orderType, setOrderType] = useState<OrderType>('market');
  const [marginMode, setMarginMode] = useState<MarginMode>('isolated');
  const [leverage, setLeverage] = useState<number>(account?.defaultLeverage ?? 10);
  const [quantity, setQuantity] = useState<string>('10');
  const [qtyMode, setQtyMode] = useState<'lots' | 'asset'>('lots');
  const [assetInput, setAssetInput] = useState<string>('');
  const [limitPrice, setLimitPrice] = useState<string>('');
  const [stopPrice, setStopPrice] = useState<string>('');
  const [stopLoss, setStopLoss] = useState<string>('');
  const [takeProfit, setTakeProfit] = useState<string>('');
  const [trailingStopPct, setTrailingStopPct] = useState<string>('');
  const [triggerType, setTriggerType] = useState<'mark' | 'last'>(account?.triggerPriceType ?? 'mark');
  const [submitting, setSubmitting] = useState(false);

  const contractVal = ticker?.contractValue ?? 0.001;
  const underlyingSym = ticker?.underlying ?? 'BTC';
  const lotCount = Math.max(0, Number(quantity) || 0);

  useEffect(() => {
    if (qtyMode === 'lots') {
      setAssetInput(formatAssetUnits(lotCount * contractVal));
    }
  }, [lotCount, contractVal, qtyMode]);

  const maxLev = ticker?.maxLeverage ?? 20;

  useEffect(() => {
    if (leverage > maxLev) setLeverage(maxLev);
  }, [maxLev, leverage]);

  useEffect(() => {
    setLimitPrice('');
    setStopPrice('');
  }, [selectedSymbol]);

  const preview = useMemo(
    () =>
      previewFuturesOrder(
        ticker,
        account,
        {
          side,
          orderType,
          quantity: Number(quantity),
          leverage,
          marginMode,
          limitPrice: limitPrice ? Number(limitPrice) : undefined,
          stopPrice: stopPrice ? Number(stopPrice) : undefined,
          takeProfit: takeProfit ? Number(takeProfit) : undefined,
        },
        accountSummary.availableBalance,
      ),
    [ticker, account, side, orderType, quantity, leverage, marginMode, limitPrice, stopPrice, takeProfit, accountSummary.availableBalance],
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await placeOrder({
        symbol: selectedSymbol,
        side,
        orderType,
        quantity: Number(quantity),
        leverage: Math.min(leverage, maxLev),
        marginMode,
        limitPrice: limitPrice ? Number(limitPrice) : undefined,
        stopPrice: stopPrice ? Number(stopPrice) : undefined,
        stopLoss: stopLoss ? Number(stopLoss) : undefined,
        takeProfit: takeProfit ? Number(takeProfit) : undefined,
        trailingStopPct: trailingStopPct ? Number(trailingStopPct) : undefined,
        triggerType,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const quickSymbols = useMemo(() => {
    const core = futuresTickers.filter((t) => CORE_WATCHLIST_SYMBOLS.includes(t.symbol));
    return core.length > 0 ? core : futuresTickers.slice(0, 8);
  }, [futuresTickers]);

  const fillByPct = (pct: number) => {
    if (!ticker) return;
    const refPrice = ticker.markPrice ?? ticker.ltp ?? 0;
    if (refPrice <= 0 || ticker.contractValue <= 0) return;
    const budget = accountSummary.availableBalance * pct * 0.98;
    const notionalBudget = budget * leverage;
    const rawQty = notionalBudget / (refPrice * ticker.contractValue);
    setQuantity(String(Math.max(1, Math.floor(rawQty))));
  };

  const chg = ticker?.change24hPct ?? ticker?.markChange24hPct ?? 0;

  return (
    <div className="p-3 lg:p-4 space-y-3">
      {/* Ticker & instrument selector strip */}
      <div className="bg-[#101823] border border-white/[0.07] rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <select
            value={selectedSymbol}
            onChange={(e) => setSelectedSymbol(e.target.value)}
            aria-label="Select futures contract"
            className="bg-[#080D14] border border-white/15 rounded-md px-3 py-1.5 text-sm font-display font-semibold text-[#E8EDF5] focus:outline-none focus:border-[#3987FF]"
          >
            {futuresTickers.length === 0 ? (
              <option value="BTCUSD">BTCUSD</option>
            ) : (
              futuresTickers.map((t) => (
                <option key={t.symbol} value={t.symbol}>
                  {t.symbol} ({t.maxLeverage}x)
                </option>
              ))
            )}
          </select>

          <div className="hidden xl:flex items-center gap-1">
            {quickSymbols.slice(0, 6).map((t) => (
              <button
                key={t.symbol}
                type="button"
                onClick={() => setSelectedSymbol(t.symbol)}
                className={`px-2 py-1 text-[11px] font-num rounded transition-colors ${
                  t.symbol === selectedSymbol
                    ? 'bg-[#3987FF]/20 text-[#3987FF]'
                    : 'text-[#8995A5] hover:text-[#E8EDF5]'
                }`}
              >
                {t.symbol.replace(/USD$/, '')}
              </button>
            ))}
          </div>
        </div>

        {/* Separately displayed required price fields */}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-num">
          <div>
            <div className="text-[10px] text-[#8995A5]">LTP</div>
            <div className={`font-semibold ${chg >= 0 ? 'text-[#00D68F]' : 'text-[#FF4D5A]'}`}>
              {formatPrice(ticker?.ltp, ticker?.tickSize)}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-[#8995A5]">Mark Price</div>
            <div className="text-[#3987FF] font-semibold">
              {formatPrice(ticker?.markPrice, ticker?.tickSize)}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-[#8995A5]">Index Price</div>
            <div className="text-[#E8EDF5]">
              {formatPrice(ticker?.indexPrice, ticker?.tickSize)}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-[#8995A5]">Best Bid</div>
            <div className="text-[#00D68F]">
              {formatPrice(ticker?.bestBid, ticker?.tickSize)}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-[#8995A5]">Best Ask</div>
            <div className="text-[#FF4D5A]">
              {formatPrice(ticker?.bestAsk, ticker?.tickSize)}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-[#8995A5]">24h Chg</div>
            <div className={chg >= 0 ? 'text-[#00D68F]' : 'text-[#FF4D5A]'}>
              {formatPct(ticker?.change24hPct ?? ticker?.markChange24hPct)}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-[#8995A5]">Funding Rate</div>
            <div className={(ticker?.fundingRate ?? 0) >= 0 ? 'text-[#00D68F]' : 'text-[#FF4D5A]'}>
              {formatFundingRate(ticker?.fundingRate)}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-[#8995A5]">OI / 24h Vol</div>
            <div className="text-[#E8EDF5]">
              {formatCompactUsd(ticker?.oiUsd)} · {formatCompactUsd(ticker?.volume24hUsd)}
            </div>
          </div>
        </div>
      </div>

      {/* Main terminal grid: Chart | Order Book | Order Entry */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
        <div className="lg:col-span-6 xl:col-span-7 min-w-0">
          <CandleChart symbol={selectedSymbol} height={440} />
        </div>

        <div className="lg:col-span-3 xl:col-span-2 min-w-0 h-[482px]">
          <OrderBookPanel
            symbol={selectedSymbol}
            tickSize={ticker?.tickSize}
            onSelectPrice={(p) => {
              setLimitPrice(String(p));
              if (orderType === 'market') setOrderType('limit');
            }}
          />
        </div>

        {/* Order Execution Panel */}
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-3 bg-[#101823] border border-white/[0.07] rounded-lg p-3.5 flex flex-col gap-3"
        >
          {/* Buy / Sell toggle */}
          <div className="grid grid-cols-2 gap-1 p-1 bg-[#080D14] rounded-md">
            <button
              type="button"
              onClick={() => setSide('buy')}
              className={`py-2 text-xs font-semibold rounded transition-colors ${
                side === 'buy'
                  ? 'bg-[#00D68F] text-[#080D14]'
                  : 'text-[#8995A5] hover:text-[#E8EDF5]'
              }`}
            >
              Buy / Long
            </button>
            <button
              type="button"
              onClick={() => setSide('sell')}
              className={`py-2 text-xs font-semibold rounded transition-colors ${
                side === 'sell'
                  ? 'bg-[#FF4D5A] text-white'
                  : 'text-[#8995A5] hover:text-[#E8EDF5]'
              }`}
            >
              Sell / Short
            </button>
          </div>

          {/* Margin mode & leverage */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1 bg-[#080D14] p-0.5 rounded">
              {(['isolated', 'cross'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMarginMode(m)}
                  className={`px-2 py-1 text-[11px] font-medium rounded capitalize ${
                    marginMode === m ? 'bg-[#141F2B] text-[#E8EDF5]' : 'text-[#8995A5]'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
            <div className="text-xs font-num text-[#E8EDF5]">
              Lev <span className="text-[#3987FF] font-semibold">{leverage}x</span>
              <span className="text-[#8995A5]"> / {maxLev}x</span>
            </div>
          </div>

          <input
            type="range"
            min={1}
            max={maxLev}
            value={Math.min(leverage, maxLev)}
            onChange={(e) => setLeverage(Number(e.target.value))}
            className="hx-slider w-full"
          />

          {/* Order type */}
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
                className={`py-1.5 rounded border text-center whitespace-nowrap transition-colors ${
                  orderType === ot
                    ? 'bg-[#3987FF]/15 border-[#3987FF] text-[#E8EDF5]'
                    : 'bg-[#080D14] border-white/10 text-[#8995A5] hover:text-[#E8EDF5]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {(orderType === 'stop_market' || orderType === 'stop_limit') && (
            <div>
              <label className="block text-[11px] text-[#8995A5] mb-1">Stop Trigger Price</label>
              <input
                type="number"
                step="any"
                required
                value={stopPrice}
                onChange={(e) => setStopPrice(e.target.value)}
                placeholder={ticker?.markPrice ? formatPrice(ticker.markPrice, ticker.tickSize) : '0.00'}
                className="w-full px-3 py-2 text-xs font-num rounded-md bg-[#080D14] border border-white/10 text-[#E8EDF5] focus:outline-none focus:border-[#3987FF]"
              />
            </div>
          )}

          {(orderType === 'limit' || orderType === 'stop_limit') && (
            <div>
              <label className="block text-[11px] text-[#8995A5] mb-1">Limit Price</label>
              <input
                type="number"
                step="any"
                required
                value={limitPrice}
                onChange={(e) => setLimitPrice(e.target.value)}
                placeholder={ticker?.bestBid ? String(ticker.bestBid) : '0.00'}
                className="w-full px-3 py-2 text-xs font-num rounded-md bg-[#080D14] border border-white/10 text-[#E8EDF5] focus:outline-none focus:border-[#3987FF]"
              />
            </div>
          )}

          {/* Quantity (Delta Exchange Lot Size) */}
          <div>
            <div className="flex items-center justify-between text-[11px] text-[#8995A5] mb-1">
              <span>Size ({qtyMode === 'lots' ? 'Lots' : underlyingSym})</span>
              <div className="flex items-center gap-0.5 bg-[#080D14] border border-white/10 rounded p-0.5 text-[10px]">
                <button
                  type="button"
                  onClick={() => setQtyMode('lots')}
                  className={`px-1.5 py-0.5 rounded font-semibold ${qtyMode === 'lots' ? 'bg-[#3987FF] text-white' : 'text-[#8995A5]'}`}
                >
                  Lots
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setQtyMode('asset');
                    setAssetInput(formatAssetUnits(lotCount * contractVal));
                  }}
                  className={`px-1.5 py-0.5 rounded font-semibold ${qtyMode === 'asset' ? 'bg-[#3987FF] text-white' : 'text-[#8995A5]'}`}
                >
                  {underlyingSym}
                </button>
              </div>
            </div>
            {qtyMode === 'lots' ? (
              <input
                type="number"
                step="1"
                min="1"
                required
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className="w-full px-3 py-2 text-xs font-num rounded-md bg-[#080D14] border border-white/10 text-[#E8EDF5] focus:outline-none focus:border-[#3987FF]"
              />
            ) : (
              <input
                type="number"
                step={contractVal}
                min={contractVal}
                required
                value={assetInput}
                onChange={(e) => {
                  setAssetInput(e.target.value);
                  const num = Number(e.target.value);
                  if (Number.isFinite(num) && num > 0 && contractVal > 0) {
                    setQuantity(String(Math.max(1, Math.round(num / contractVal))));
                  }
                }}
                className="w-full px-3 py-2 text-xs font-num rounded-md bg-[#080D14] border border-white/10 text-[#E8EDF5] focus:outline-none focus:border-[#3987FF]"
              />
            )}
            <div className="flex items-center justify-between text-[10px] font-num mt-1">
              <span className="text-[#8995A5]">
                1 lot = <strong className="text-[#E8EDF5]">{formatAssetUnits(contractVal, underlyingSym)}</strong>
              </span>
              <span className="text-[#3987FF] font-semibold">
                {formatLotBreakdown(lotCount, contractVal, underlyingSym)}
              </span>
            </div>
            <div className="grid grid-cols-4 gap-1 mt-1.5">
              {[0.25, 0.5, 0.75, 1].map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => fillByPct(p)}
                  className="py-1 text-[10px] font-num rounded bg-[#080D14] border border-white/[0.08] text-[#8995A5] hover:text-[#E8EDF5] hover:border-[#3987FF]/50"
                >
                  {p * 100}%
                </button>
              ))}
            </div>
          </div>

          {/* Optional SL / TP / Trailing SL */}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[10px] text-[#8995A5] mb-1">Stop Loss</label>
              <input
                type="number"
                step="any"
                value={stopLoss}
                onChange={(e) => setStopLoss(e.target.value)}
                placeholder="Optional"
                className="w-full px-2.5 py-1.5 text-xs font-num rounded bg-[#080D14] border border-white/10 text-[#E8EDF5] focus:outline-none focus:border-[#FF4D5A]"
              />
            </div>
            <div>
              <label className="block text-[10px] text-[#8995A5] mb-1">Take Profit</label>
              <input
                type="number"
                step="any"
                value={takeProfit}
                onChange={(e) => setTakeProfit(e.target.value)}
                placeholder="Optional"
                className="w-full px-2.5 py-1.5 text-xs font-num rounded bg-[#080D14] border border-white/10 text-[#E8EDF5] focus:outline-none focus:border-[#00D68F]"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[10px] text-[#8995A5] mb-1">Trailing SL %</label>
              <input
                type="number"
                step="0.1"
                min="0"
                max="50"
                value={trailingStopPct}
                onChange={(e) => setTrailingStopPct(e.target.value)}
                placeholder="0.0%"
                className="w-full px-2.5 py-1.5 text-xs font-num rounded bg-[#080D14] border border-white/10 text-[#E8EDF5] focus:outline-none focus:border-[#3987FF]"
              />
            </div>
            <div>
              <label className="block text-[10px] text-[#8995A5] mb-1">Trigger</label>
              <select
                value={triggerType}
                onChange={(e) => setTriggerType(e.target.value as 'mark' | 'last')}
                className="w-full px-2 py-1.5 text-xs rounded bg-[#080D14] border border-white/10 text-[#E8EDF5] focus:outline-none focus:border-[#3987FF]"
              >
                <option value="mark">Mark Price</option>
                <option value="last">Last Price</option>
              </select>
            </div>
          </div>

          {/* Estimates */}
          <div className="text-[11px] font-num space-y-1 pt-2 border-t border-white/[0.06]">
            <div className="flex justify-between">
              <span className="text-[#8995A5] font-sans">Order Value</span>
              <span className="text-[#E8EDF5]">{formatUsd(preview.orderValue)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#8995A5] font-sans">Est. Margin</span>
              <span className="text-[#E8EDF5]">{formatUsd(preview.estimatedMargin)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#8995A5] font-sans">Est. Fee</span>
              <span className="text-[#E8EDF5]">{formatUsd(preview.estimatedFee)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#8995A5] font-sans">Est. Liq Price</span>
              <span className="text-amber-400">
                {preview.liquidationPrice ? formatPrice(preview.liquidationPrice, ticker?.tickSize) : '—'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#8995A5] font-sans">Available Balance</span>
              <span className="text-[#E8EDF5]">{formatUsd(accountSummary.availableBalance)}</span>
            </div>
            {preview.estimatedPnlAtTarget !== null && preview.estimatedPnlAtTarget !== undefined && (
              <div className="flex justify-between">
                <span className="text-[#8995A5] font-sans">Est. P&L at TP</span>
                <span className={preview.estimatedPnlAtTarget >= 0 ? 'text-[#00D68F]' : 'text-[#FF4D5A]'}>
                  {formatUsd(preview.estimatedPnlAtTarget, 2, true)}
                </span>
              </div>
            )}
          </div>

          <div className="space-y-2">
            <button
              type="submit"
              disabled={submitting || !ticker}
              className={`w-full py-2.5 text-sm font-semibold rounded-md transition-colors disabled:opacity-50 ${
                side === 'buy'
                  ? 'bg-[#00D68F] text-[#080D14] hover:bg-[#00D68F]/90'
                  : 'bg-[#FF4D5A] text-white hover:bg-[#FF4D5A]/90'
              }`}
            >
              {submitting
                ? 'Submitting...'
                : `${side === 'buy' ? 'Buy / Long' : 'Sell / Short'} ${selectedSymbol}`}
            </button>
            <button
              type="button"
              disabled={!ticker}
              onClick={() => {
                if (!ticker) return;
                addBasketLeg({
                  symbol: ticker.symbol,
                  underlying: ticker.underlying,
                  instrumentType: 'perpetual_futures',
                  side,
                  quantity: Math.max(1, Math.floor(Number(quantity) || 1)),
                  leverage: Math.min(leverage, maxLev),
                  contractValue: ticker.contractValue,
                });
              }}
              className="w-full py-2 text-xs font-semibold rounded-md bg-[#141F2B] border border-[#3987FF]/45 text-[#E8EDF5] hover:bg-[#3987FF]/15 disabled:opacity-40 transition-colors flex items-center justify-center gap-1.5"
            >
              <Briefcase className="w-3.5 h-3.5 text-[#3987FF]" />
              <span>+ Add to Basket ({side.toUpperCase()} {quantity} @ {Math.min(leverage, maxLev)}x)</span>
            </button>
          </div>
        </form>
      </div>

      {/* Positions & history section */}
      <PositionsPanel defaultTab="futures" />
    </div>
  );
};
