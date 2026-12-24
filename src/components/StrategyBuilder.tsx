import React, { useEffect, useMemo, useState } from 'react';
import {
  Area,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Plus, Save, Trash2, Play } from 'lucide-react';
import { useTrading } from '../context/TradingContext.tsx';
import { MarketDataService, OPTIONS_UNDERLYINGS } from '../services/MarketDataService.ts';
import {
  STRATEGY_TEMPLATES,
  analyzeStrategy,
  buildLegsFromTemplate,
  type StrategyCategory,
} from '../services/OptionsStrategyEngine.ts';
import type { StrategyLeg } from '../types/trading.ts';
import { formatGreek, formatPrice, formatUsd, generateId } from '../utils/format.ts';

export const StrategyBuilder: React.FC = () => {
  const {
    selectedOptionUnderlying,
    setSelectedOptionUnderlying,
    tickVersion,
    getTicker,
    strategies,
    executeStrategy,
    saveStrategy,
    removeStrategy,
    pushToast,
  } = useTrading();

  const [category, setCategory] = useState<StrategyCategory>('advanced');
  const [selectedTemplateId, setSelectedTemplateId] = useState('iron_condor');
  const [selectedExpiry, setSelectedExpiry] = useState('');
  const [baseQty, setBaseQty] = useState(10);
  const [strategyName, setStrategyName] = useState('Iron Condor');
  const [legs, setLegs] = useState<StrategyLeg[]>([]);
  const [loading, setLoading] = useState(false);
  const [executing, setExecuting] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void MarketDataService.fetchOptionsChain(selectedOptionUnderlying)
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedOptionUnderlying]);

  const chain = useMemo(() => {
    void tickVersion;
    return MarketDataService.getOptionsByUnderlying(selectedOptionUnderlying);
  }, [selectedOptionUnderlying, tickVersion]);

  const expiries = useMemo(() => {
    const map = new Map<string, { code: string; iso: string; label: string }>();
    for (const o of chain) {
      if (o.expiryCode && !map.has(o.expiryCode)) {
        map.set(o.expiryCode, {
          code: o.expiryCode,
          iso: o.expiryIso ?? o.expiryCode,
          label: o.expiryLabel ?? o.expiryCode,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.iso.localeCompare(b.iso));
  }, [chain]);

  useEffect(() => {
    if (expiries.length > 0 && !expiries.some((e) => e.code === selectedExpiry)) {
      setSelectedExpiry(expiries[0].code);
    }
  }, [expiries, selectedExpiry]);

  const spotPrice =
    getTicker(`${selectedOptionUnderlying}USD`)?.indexPrice ??
    getTicker(`${selectedOptionUnderlying}USD`)?.markPrice ??
    chain.find((o) => o.indexPrice && o.indexPrice > 0)?.indexPrice ??
    0;

  // Auto-load initial template once chain arrives
  useEffect(() => {
    if (legs.length === 0 && chain.length > 0 && expiries.length > 0 && spotPrice > 0) {
      const tpl = STRATEGY_TEMPLATES.find((t) => t.id === selectedTemplateId) ?? STRATEGY_TEMPLATES[0];
      const built = buildLegsFromTemplate(
        tpl,
        chain,
        expiries.map((e) => e.code),
        selectedExpiry || expiries[0].code,
        spotPrice,
        baseQty,
      );
      if (built.length > 0) setLegs(built);
    }
  }, [chain, expiries, spotPrice, selectedExpiry, selectedTemplateId, baseQty, legs.length]);

  const applyTemplate = (tplId: string) => {
    const tpl = STRATEGY_TEMPLATES.find((t) => t.id === tplId);
    if (!tpl) return;
    setSelectedTemplateId(tplId);
    setStrategyName(tpl.name);
    if (chain.length === 0 || expiries.length === 0) return;
    const built = buildLegsFromTemplate(
      tpl,
      chain,
      expiries.map((e) => e.code),
      selectedExpiry || expiries[0].code,
      spotPrice,
      baseQty,
    );
    setLegs(built);
  };

  // Sync leg live prices/Greeks when market ticks arrive
  const liveLegs = useMemo(() => {
    return legs.map((leg) => {
      const t = getTicker(leg.symbol);
      if (!t) return leg;
      const p = leg.side === 'buy' ? t.bestAsk ?? t.markPrice ?? leg.entryPrice : t.bestBid ?? t.markPrice ?? leg.entryPrice;
      return {
        ...leg,
        entryPrice: p > 0 ? p : leg.entryPrice,
        iv: t.ivMark ?? leg.iv,
        greeks: t.greeks ?? leg.greeks,
      };
    });
  }, [legs, getTicker]);

  const analysis = useMemo(() => analyzeStrategy(liveLegs, spotPrice), [liveLegs, spotPrice]);

  const updateLeg = (id: string, patch: Partial<StrategyLeg>) => {
    setLegs((prev) =>
      prev.map((l) => {
        if (l.id !== id) return l;
        const next = { ...l, ...patch };
        if (patch.optionType || patch.strike !== undefined || patch.expiryCode) {
          const ct = next.optionType === 'call' ? 'call_options' : 'put_options';
          const match = chain.find(
            (c) =>
              c.contractType === ct &&
              c.expiryCode === next.expiryCode &&
              (patch.strike !== undefined ? c.strike === patch.strike : true),
          );
          if (match) {
            next.symbol = match.symbol;
            next.strike = match.strike ?? next.strike;
            next.expiryLabel = match.expiryLabel ?? next.expiryLabel;
            next.contractValue = match.contractValue;
            next.entryPrice =
              next.side === 'buy'
                ? match.bestAsk ?? match.markPrice ?? 0
                : match.bestBid ?? match.markPrice ?? 0;
            next.iv = match.ivMark ?? next.iv;
            next.greeks = match.greeks ?? next.greeks;
          }
        }
        return next;
      }),
    );
  };

  const addCustomLeg = () => {
    if (chain.length === 0 || expiries.length === 0) return;
    if (legs.length >= 12) {
      pushToast('warning', 'Leg limit reached', 'Maximum 12 legs per strategy.');
      return;
    }
    const exp = selectedExpiry || expiries[0].code;
    const calls = chain
      .filter((c) => c.expiryCode === exp && c.contractType === 'call_options' && c.strike)
      .sort((a, b) => Math.abs((a.strike ?? 0) - spotPrice) - Math.abs((b.strike ?? 0) - spotPrice));
    const opt = calls[0];
    if (!opt) return;
    setLegs((prev) => [
      ...prev,
      {
        id: generateId('leg'),
        side: 'buy',
        optionType: 'call',
        symbol: opt.symbol,
        strike: opt.strike ?? 0,
        expiryCode: opt.expiryCode ?? exp,
        expiryLabel: opt.expiryLabel ?? exp,
        quantity: baseQty,
        entryPrice: opt.bestAsk ?? opt.markPrice ?? 0,
        contractValue: opt.contractValue,
        iv: opt.ivMark ?? 0.55,
        greeks: opt.greeks ?? { delta: 0, gamma: 0, theta: 0, vega: 0, isEstimated: true },
      },
    ]);
  };

  const availableStrikesFor = (expiryCode: string, optType: 'call' | 'put') => {
    const ct = optType === 'call' ? 'call_options' : 'put_options';
    return chain
      .filter((c) => c.expiryCode === expiryCode && c.contractType === ct && c.strike !== undefined)
      .map((c) => c.strike as number)
      .sort((a, b) => a - b);
  };

  const handleExecute = async () => {
    setExecuting(true);
    try {
      await executeStrategy(strategyName || 'Custom Strategy', liveLegs);
    } finally {
      setExecuting(false);
    }
  };

  const handleSave = async () => {
    if (liveLegs.length === 0) return;
    await saveStrategy(strategyName, selectedTemplateId, selectedOptionUnderlying, liveLegs);
  };

  const filteredTemplates = STRATEGY_TEMPLATES.filter((t) => t.category === category);

  // Gradient split offset for Profit/Loss zone shading
  const maxY = Math.max(1, ...analysis.payoffCurve.map((p) => p.expiryPnl));
  const minY = Math.min(-1, ...analysis.payoffCurve.map((p) => p.expiryPnl));
  const zeroOffset = maxY <= 0 ? 0 : minY >= 0 ? 1 : maxY / (maxY - minY);

  return (
    <div className="p-3 lg:p-4 space-y-3">
      {/* Header Controls */}
      <div className="bg-[#101823] border border-white/[0.07] rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 bg-[#080D14] p-1 rounded-md">
            {OPTIONS_UNDERLYINGS.map((u) => (
              <button
                key={u}
                type="button"
                onClick={() => {
                  setSelectedOptionUnderlying(u);
                  setLegs([]);
                }}
                className={`px-3 py-1 text-xs font-semibold rounded ${
                  selectedOptionUnderlying === u ? 'bg-[#3987FF] text-white' : 'text-[#8995A5] hover:text-[#E8EDF5]'
                }`}
              >
                {u === 'XAUT' ? 'GOLD' : u}
              </button>
            ))}
          </div>

          <select
            value={selectedExpiry}
            onChange={(e) => setSelectedExpiry(e.target.value)}
            className="bg-[#080D14] border border-white/10 rounded-md px-2.5 py-1.5 text-xs font-num text-[#E8EDF5]"
          >
            {expiries.map((e) => (
              <option key={e.code} value={e.code}>
                Expiry: {e.label}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-1.5 text-xs text-[#8995A5]">
            <span>Qty</span>
            <input
              type="number"
              min={1}
              value={baseQty}
              onChange={(e) => setBaseQty(Math.max(1, Number(e.target.value) || 1))}
              className="w-16 px-2 py-1 rounded bg-[#080D14] border border-white/10 font-num text-[#E8EDF5]"
            />
          </div>

          <div className="text-xs font-num text-[#8995A5]">
            Spot <span className="text-[#E8EDF5] font-semibold">{spotPrice ? `$${formatPrice(spotPrice)}` : '—'}</span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={liveLegs.length === 0}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-[#141F2B] border border-white/10 text-[#E8EDF5] hover:border-[#3987FF] disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Save</span>
          </button>
          <button
            type="button"
            onClick={() => void handleExecute()}
            disabled={executing || liveLegs.length === 0}
            className="flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold rounded-md bg-[#00D68F] text-[#080D14] hover:bg-[#00D68F]/90 disabled:opacity-50"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{executing ? 'Executing...' : `Execute Strategy (${liveLegs.length} legs)`}</span>
          </button>
        </div>
      </div>

      {/* Strategy Templates */}
      <div className="bg-[#101823] border border-white/[0.07] rounded-lg p-3 space-y-2.5">
        <div className="flex flex-wrap items-center gap-1 bg-[#080D14] p-1 rounded-md w-fit">
          {([
            ['basic', 'Basic'],
            ['spreads', 'Spreads'],
            ['combinations', 'Combinations'],
            ['advanced', 'Advanced'],
          ] as const).map(([cat, label]) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={`px-3 py-1 text-xs font-medium rounded ${
                category === cat ? 'bg-[#141F2B] text-[#E8EDF5]' : 'text-[#8995A5] hover:text-[#E8EDF5]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-2">
          {filteredTemplates.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              onClick={() => applyTemplate(tpl.id)}
              className={`text-left p-2.5 rounded-md border transition-colors ${
                selectedTemplateId === tpl.id
                  ? 'bg-[#3987FF]/12 border-[#3987FF] text-[#E8EDF5]'
                  : 'bg-[#080D14] border-white/[0.07] text-[#8995A5] hover:border-white/20 hover:text-[#E8EDF5]'
              }`}
            >
              <div className="text-xs font-semibold truncate">{tpl.name}</div>
              <div className="text-[10px] text-[#8995A5] mt-0.5 truncate">{tpl.outlook}</div>
            </button>
          ))}
        </div>
      </div>

      {/* Main Split: Legs Editor + Payoff Graph */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3">
        {/* Legs Editor */}
        <div className="xl:col-span-5 bg-[#101823] border border-white/[0.07] rounded-lg p-3.5 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <input
              type="text"
              value={strategyName}
              onChange={(e) => setStrategyName(e.target.value)}
              placeholder="Strategy Name"
              className="flex-1 bg-[#080D14] border border-white/10 rounded px-2.5 py-1.5 text-sm font-semibold text-[#E8EDF5] focus:outline-none focus:border-[#3987FF]"
            />
            <button
              type="button"
              onClick={addCustomLeg}
              className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded bg-[#141F2B] border border-white/10 text-[#E8EDF5] hover:border-[#3987FF]"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Leg</span>
            </button>
          </div>

          {loading && chain.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#8995A5]">Loading option chain...</div>
          ) : liveLegs.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#8995A5]">Select a strategy preset or click Add Leg.</div>
          ) : (
            <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
              {liveLegs.map((leg) => {
                const strikes = availableStrikesFor(leg.expiryCode, leg.optionType);
                return (
                  <div
                    key={leg.id}
                    className="p-2.5 rounded-md bg-[#080D14] border border-white/[0.07] space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => updateLeg(leg.id, { side: leg.side === 'buy' ? 'sell' : 'buy' })}
                          className={`px-2 py-0.5 text-[11px] font-semibold rounded ${
                            leg.side === 'buy' ? 'bg-[#00D68F] text-[#080D14]' : 'bg-[#FF4D5A] text-white'
                          }`}
                        >
                          {leg.side === 'buy' ? 'BUY' : 'SELL'}
                        </button>
                        <button
                          type="button"
                          onClick={() => updateLeg(leg.id, { optionType: leg.optionType === 'call' ? 'put' : 'call' })}
                          className="px-2 py-0.5 text-[11px] font-medium rounded bg-[#141F2B] border border-white/10 text-[#E8EDF5]"
                        >
                          {leg.optionType === 'call' ? 'CALL' : 'PUT'}
                        </button>
                        <span className="text-[11px] font-num text-[#8995A5] truncate max-w-[160px]">{leg.symbol}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setLegs((prev) => prev.filter((l) => l.id !== leg.id))}
                        className="text-[#8995A5] hover:text-[#FF4D5A]"
                        aria-label="Remove leg"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="grid grid-cols-3 gap-2 text-xs font-num">
                      <select
                        value={leg.expiryCode}
                        onChange={(e) => updateLeg(leg.id, { expiryCode: e.target.value })}
                        className="px-2 py-1 rounded bg-[#141F2B] border border-white/10 text-[#E8EDF5]"
                      >
                        {expiries.map((ex) => (
                          <option key={ex.code} value={ex.code}>
                            {ex.label}
                          </option>
                        ))}
                      </select>
                      <select
                        value={leg.strike}
                        onChange={(e) => updateLeg(leg.id, { strike: Number(e.target.value) })}
                        className="px-2 py-1 rounded bg-[#141F2B] border border-white/10 text-[#E8EDF5]"
                      >
                        {strikes.map((s) => (
                          <option key={s} value={s}>
                            {s.toLocaleString()}
                          </option>
                        ))}
                      </select>
                      <input
                        type="number"
                        min={1}
                        value={leg.quantity}
                        onChange={(e) => updateLeg(leg.id, { quantity: Math.max(1, Number(e.target.value) || 1) })}
                        className="px-2 py-1 rounded bg-[#141F2B] border border-white/10 text-[#E8EDF5]"
                      />
                    </div>
                    <div className="flex justify-between text-[10px] font-num text-[#8995A5]">
                      <span>Prem ${formatPrice(leg.entryPrice)}</span>
                      <span>IV {(leg.iv * 100).toFixed(1)}%</span>
                      <span>Δ {formatGreek(leg.greeks?.delta, 3)}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Saved strategies list */}
          {strategies.length > 0 && (
            <div className="pt-3 border-t border-white/[0.07]">
              <div className="text-[11px] font-semibold text-[#8995A5] mb-2">Saved Strategies</div>
              <div className="space-y-1.5 max-h-36 overflow-y-auto">
                {strategies.map((s) => (
                  <div
                    key={s.id}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-[#080D14] text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedOptionUnderlying(s.underlying);
                        setStrategyName(s.name);
                        setSelectedTemplateId(s.templateId);
                        setLegs(s.legs);
                      }}
                      className="text-left text-[#E8EDF5] hover:text-[#3987FF] truncate flex-1"
                    >
                      {s.name} · <span className="text-[#8995A5]">{s.underlying} ({s.legs.length} legs)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void removeStrategy(s.id)}
                      className="text-[#8995A5] hover:text-[#FF4D5A]"
                      aria-label={`Delete ${s.name}`}
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Payoff Graph & Risk Analytics */}
        <div className="xl:col-span-7 bg-[#101823] border border-white/[0.07] rounded-lg p-3.5 space-y-3">
          {/* KPIs */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-num">
            <div className="p-2.5 rounded bg-[#080D14] border border-white/[0.05]">
              <div className="text-[10px] font-sans text-[#8995A5]">
                Net {analysis.netPremium >= 0 ? 'Credit' : 'Debit'}
              </div>
              <div className={`font-semibold text-sm ${analysis.netPremium >= 0 ? 'text-[#00D68F]' : 'text-[#FF4D5A]'}`}>
                {formatUsd(analysis.netPremium, 2, true)}
              </div>
            </div>
            <div className="p-2.5 rounded bg-[#080D14] border border-white/[0.05]">
              <div className="text-[10px] font-sans text-[#8995A5]">Max Profit</div>
              <div className="font-semibold text-sm text-[#00D68F]">
                {analysis.maxProfit === 'Unlimited' ? 'Unlimited' : formatUsd(analysis.maxProfit, 2, true)}
              </div>
            </div>
            <div className="p-2.5 rounded bg-[#080D14] border border-white/[0.05]">
              <div className="text-[10px] font-sans text-[#8995A5]">Max Loss</div>
              <div className="font-semibold text-sm text-[#FF4D5A]">
                {analysis.maxLoss === 'Unlimited' ? 'Unlimited' : formatUsd(analysis.maxLoss, 2, true)}
              </div>
            </div>
            <div className="p-2.5 rounded bg-[#080D14] border border-white/[0.05]">
              <div className="text-[10px] font-sans text-[#8995A5]">Margin / Fees</div>
              <div className="font-semibold text-sm text-[#E8EDF5]">
                {formatUsd(analysis.totalMarginRequired, 0)}
                <span className="text-[10px] text-[#8995A5] font-normal"> · {formatUsd(analysis.estimatedFees)}</span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-num text-[#8995A5]">
            <div>
              Breakeven(s):{' '}
              <span className="text-[#E8EDF5]">
                {analysis.breakevens.length > 0
                  ? analysis.breakevens.map((b) => `$${formatPrice(b)}`).join(' · ')
                  : 'None in range'}
              </span>
            </div>
            <div className="flex items-center gap-3">
              <span>Δ <span className="text-[#E8EDF5]">{formatGreek(analysis.netDelta, 4)}</span></span>
              <span>Γ <span className="text-[#E8EDF5]">{formatGreek(analysis.netGamma, 5)}</span></span>
              <span>Θ <span className="text-[#E8EDF5]">{formatGreek(analysis.netTheta, 2)}</span></span>
              <span>ν <span className="text-[#E8EDF5]">{formatGreek(analysis.netVega, 2)}</span></span>
            </div>
          </div>

          {/* Payoff Chart */}
          <div className="h-[340px] w-full bg-[#080D14] rounded-md p-2 border border-white/[0.05]">
            {analysis.payoffCurve.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-[#8995A5]">
                Payoff diagram will render once option legs are loaded.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={analysis.payoffCurve} margin={{ top: 10, right: 18, left: 6, bottom: 5 }}>
                  <defs>
                    <linearGradient id="payoffSplit" x1="0" y1="0" x2="0" y2="1">
                      <stop offset={zeroOffset} stopColor="#00D68F" stopOpacity={0.3} />
                      <stop offset={zeroOffset} stopColor="#FF4D5A" stopOpacity={0.3} />
                    </linearGradient>
                    <linearGradient id="payoffStroke" x1="0" y1="0" x2="0" y2="1">
                      <stop offset={zeroOffset} stopColor="#00D68F" stopOpacity={1} />
                      <stop offset={zeroOffset} stopColor="#FF4D5A" stopOpacity={1} />
                    </linearGradient>
                  </defs>
                  <XAxis
                    dataKey="price"
                    stroke="#8995A5"
                    tick={{ fontSize: 10, fontFamily: 'JetBrains Mono' }}
                    tickFormatter={(v) => `$${Number(v).toLocaleString()}`}
                  />
                  <YAxis
                    stroke="#8995A5"
                    tick={{ fontSize: 10, fontFamily: 'JetBrains Mono' }}
                    tickFormatter={(v) => `$${Number(v).toFixed(0)}`}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#141F2B',
                      border: '1px solid rgba(255,255,255,0.12)',
                      borderRadius: 6,
                      fontSize: 11,
                      fontFamily: 'JetBrains Mono',
                    }}
                    formatter={(val: unknown, name: unknown) => [
                      formatUsd(Number(val), 2, true),
                      name === 'expiryPnl' ? 'Expiry P&L' : 'Current Est. P&L',
                    ]}
                    labelFormatter={(lbl) => `Underlying $${Number(lbl).toLocaleString()}`}
                  />
                  <ReferenceLine y={0} stroke="rgba(255,255,255,0.28)" />
                  {spotPrice > 0 && (
                    <ReferenceLine
                      x={Math.round(spotPrice)}
                      stroke="#3987FF"
                      strokeDasharray="4 4"
                      label={{ value: 'Spot', position: 'top', fill: '#3987FF', fontSize: 10 }}
                    />
                  )}
                  <Area
                    type="monotone"
                    dataKey="expiryPnl"
                    stroke="url(#payoffStroke)"
                    strokeWidth={2}
                    fill="url(#payoffSplit)"
                  />
                  <Line
                    type="monotone"
                    dataKey="currentPnl"
                    stroke="#3987FF"
                    strokeWidth={1.5}
                    strokeDasharray="4 3"
                    dot={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            )}
          </div>
          {analysis.hasEstimatedGreeks && (
            <p className="text-[10px] text-[#8995A5]">
              Note: One or more legs use Black-Scholes estimated Greeks where exchange-provided values are absent.
            </p>
          )}
        </div>
      </div>
    </div>
  );
};
