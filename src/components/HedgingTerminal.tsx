import React, { useMemo, useState } from 'react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Play } from 'lucide-react';
import { useTrading } from '../context/TradingContext.tsx';
import { MarketDataService } from '../services/MarketDataService.ts';
import { HEDGE_PRESETS, computeCombinedHedgeMetrics } from '../services/HedgingEngine.ts';
import { formatGreek, formatPct, formatUsd } from '../utils/format.ts';
import { PositionsPanel } from './PositionsPanel.tsx';

export const HedgingTerminal: React.FC = () => {
  const { openPositions, tickersMap, accountSummary, executeStrategy, pushToast } = useTrading();
  const [executingPreset, setExecutingPreset] = useState<string | null>(null);

  const metrics = useMemo(
    () => computeCombinedHedgeMetrics(openPositions, tickersMap),
    [openPositions, tickersMap],
  );

  const handleLaunchPreset = async (presetId: string) => {
    const preset = HEDGE_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setExecutingPreset(presetId);
    try {
      const futuresLegs: Array<{ symbol: string; side: 'buy' | 'sell'; quantity: number; leverage: number }> = [];
      const optionLegs = [];

      // Load needed options chains dynamically
      const neededOptUnderlyings = Array.from(
        new Set(preset.legs.filter((l) => l.kind !== 'futures').map((l) => l.underlying)),
      );
      for (const u of neededOptUnderlyings) {
        if (!MarketDataService.isOptionsLoaded(u)) {
          await MarketDataService.fetchOptionsChain(u);
        }
      }

      for (const leg of preset.legs) {
        if (leg.kind === 'futures') {
          const sym = `${leg.underlying}USD`;
          const t = MarketDataService.getTicker(sym);
          if (!t) {
            pushToast('error', 'Instrument unavailable', `${sym} perpetual not found.`);
            return;
          }
          futuresLegs.push({
            symbol: sym,
            side: leg.side,
            quantity: leg.quantityRatio,
            leverage: Math.min(10, t.maxLeverage),
          });
        } else {
          const chain = MarketDataService.getOptionsByUnderlying(leg.underlying).filter((o) =>
            leg.kind === 'call' ? o.contractType === 'call_options' : o.contractType === 'put_options',
          );
          if (chain.length === 0) {
            pushToast('error', 'Options unavailable', `No live ${leg.underlying} ${leg.kind} options found.`);
            return;
          }
          // Pick nearest expiry with liquid quotes
          const sortedExps = Array.from(new Set(chain.map((c) => c.expiryIso ?? ''))).filter(Boolean).sort();
          const nearChain = chain.filter((c) => c.expiryIso === sortedExps[0]);
          const spot = MarketDataService.getTicker(`${leg.underlying}USD`)?.indexPrice ?? nearChain[0].indexPrice ?? 0;
          const ordered = [...nearChain].sort((a, b) => (a.strike ?? 0) - (b.strike ?? 0));
          let atmIdx = 0;
          let minD = Infinity;
          ordered.forEach((o, i) => {
            const d = Math.abs((o.strike ?? 0) - spot);
            if (d < minD) {
              minD = d;
              atmIdx = i;
            }
          });
          const offset = leg.strikeHint === 'otm_up' ? 2 : leg.strikeHint === 'otm_down' ? -2 : 0;
          const chosen = ordered[Math.max(0, Math.min(ordered.length - 1, atmIdx + offset))];
          const entry =
            leg.side === 'buy'
              ? chosen.bestAsk ?? chosen.markPrice ?? chosen.ltp ?? 0
              : chosen.bestBid ?? chosen.markPrice ?? chosen.ltp ?? 0;
          optionLegs.push({
            id: `hleg_${Date.now()}_${optionLegs.length}`,
            side: leg.side,
            optionType: leg.kind,
            symbol: chosen.symbol,
            strike: chosen.strike ?? 0,
            expiryCode: chosen.expiryCode ?? '',
            expiryLabel: chosen.expiryLabel ?? '',
            quantity: leg.quantityRatio,
            entryPrice: entry,
            contractValue: chosen.contractValue,
            iv: chosen.ivMark ?? 0.55,
            greeks: chosen.greeks ?? { delta: 0, gamma: 0, theta: 0, vega: 0, isEstimated: true },
          });
        }
      }

      await executeStrategy(preset.name, optionLegs, futuresLegs);
    } finally {
      setExecutingPreset(null);
    }
  };

  const kpis = [
    { label: 'Futures P&L', value: formatUsd(metrics.futuresPnl, 2, true), color: metrics.futuresPnl >= 0 ? 'text-[#00D68F]' : 'text-[#FF4D5A]' },
    { label: 'Options P&L', value: formatUsd(metrics.optionsPnl, 2, true), color: metrics.optionsPnl >= 0 ? 'text-[#00D68F]' : 'text-[#FF4D5A]' },
    { label: 'Combined Unrealized', value: formatUsd(metrics.combinedUnrealizedPnl, 2, true), color: metrics.combinedUnrealizedPnl >= 0 ? 'text-[#00D68F]' : 'text-[#FF4D5A]' },
    { label: 'Combined Realized', value: formatUsd(metrics.combinedRealizedPnl, 2, true), color: metrics.combinedRealizedPnl >= 0 ? 'text-[#00D68F]' : 'text-[#FF4D5A]' },
    { label: 'Net Portfolio P&L', value: formatUsd(metrics.netPortfolioPnl, 2, true), color: metrics.netPortfolioPnl >= 0 ? 'text-[#00D68F]' : 'text-[#FF4D5A]' },
    { label: 'Hedge Ratio', value: formatPct(metrics.hedgeRatioPct, 1, false), color: 'text-[#3987FF]' },
    { label: 'Total Exposure', value: formatUsd(metrics.totalExposure, 0), color: 'text-[#E8EDF5]' },
    { label: 'Available Margin', value: formatUsd(accountSummary.availableMargin), color: 'text-[#E8EDF5]' },
  ];

  return (
    <div className="p-3 lg:p-4 space-y-3">
      {/* KPI Dashboard */}
      <div className="bg-[#101823] border border-white/[0.07] rounded-lg p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h1 className="font-display text-base font-semibold text-[#E8EDF5]">Multi-Asset Hedging Terminal</h1>
            <p className="text-xs text-[#8995A5]">
              Combine Futures & Options across BTC, ETH, SOL, GOLD (XAUT), and SILVER using each leg&apos;s live Delta mark price.
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs font-num text-[#8995A5]">
            <span>Net Δ <span className="text-[#E8EDF5] font-semibold">{formatGreek(metrics.netDelta, 4)}</span></span>
            <span>Net Γ <span className="text-[#E8EDF5]">{formatGreek(metrics.netGamma, 5)}</span></span>
            <span>Net Θ <span className="text-[#E8EDF5]">{formatGreek(metrics.netTheta, 2)}</span></span>
            <span>Net ν <span className="text-[#E8EDF5]">{formatGreek(metrics.netVega, 2)}</span></span>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5">
          {kpis.map((k) => (
            <div key={k.label} className="p-2.5 rounded-md bg-[#080D14] border border-white/[0.05]">
              <div className="text-[10px] text-[#8995A5] truncate">{k.label}</div>
              <div className={`font-num text-sm font-semibold mt-0.5 ${k.color}`}>{k.value}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Combined P&L Scenario Chart + Hedge Presets */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3">
        <div className="xl:col-span-7 bg-[#101823] border border-white/[0.07] rounded-lg p-3.5">
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-xs font-semibold text-[#E8EDF5]">Combined P&L Offset Simulation (-25% to +25% Parallel Move)</h2>
            <span className="text-[10px] text-[#8995A5] font-num">
              Margin Used {formatUsd(metrics.totalMarginUsed)}
            </span>
          </div>
          <div className="h-[320px] bg-[#080D14] rounded-md p-2 border border-white/[0.05]">
            {openPositions.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-[#8995A5] text-center p-6">
                Open a Futures + Options hedge or launch one of the preset strategies on the right to see real-time combined P&L offset curves.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={metrics.scenarioCurve} margin={{ top: 10, right: 16, left: 6, bottom: 5 }}>
                  <CartesianGrid stroke="rgba(255,255,255,0.05)" strokeDasharray="3 3" />
                  <XAxis
                    dataKey="movePct"
                    stroke="#8995A5"
                    tick={{ fontSize: 10, fontFamily: 'JetBrains Mono' }}
                    tickFormatter={(v) => `${v > 0 ? '+' : ''}${v}%`}
                  />
                  <YAxis
                    stroke="#8995A5"
                    tick={{ fontSize: 10, fontFamily: 'JetBrains Mono' }}
                    tickFormatter={(v) => `$${v}`}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#141F2B',
                      border: '1px solid rgba(255,255,255,0.12)',
                      borderRadius: 6,
                      fontSize: 11,
                      fontFamily: 'JetBrains Mono',
                    }}
                    formatter={(val: unknown, name: unknown) => [formatUsd(Number(val), 2, true), String(name)]}
                    labelFormatter={(lbl) => `Market Shock: ${Number(lbl) > 0 ? '+' : ''}${lbl}%`}
                  />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <ReferenceLine y={0} stroke="rgba(255,255,255,0.28)" />
                  <ReferenceLine x={0} stroke="rgba(255,255,255,0.2)" strokeDasharray="3 3" />
                  <Line type="monotone" dataKey="futuresPnl" name="Futures P&L" stroke="#FF4D5A" strokeWidth={1.5} dot={false} strokeDasharray="4 3" />
                  <Line type="monotone" dataKey="optionsPnl" name="Options P&L" stroke="#3987FF" strokeWidth={1.5} dot={false} strokeDasharray="4 3" />
                  <Line type="monotone" dataKey="combinedPnl" name="Combined Hedged P&L" stroke="#00D68F" strokeWidth={2.5} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        {/* 7 Preset Hedge Strategies */}
        <div className="xl:col-span-5 bg-[#101823] border border-white/[0.07] rounded-lg p-3.5">
          <h2 className="text-xs font-semibold text-[#E8EDF5] mb-2.5">One-Click Hedge Strategies</h2>
          <div className="space-y-2 max-h-[320px] overflow-y-auto pr-1">
            {HEDGE_PRESETS.map((preset) => (
              <div
                key={preset.id}
                className="p-2.5 rounded-md bg-[#080D14] border border-white/[0.07] flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[#E8EDF5] truncate">{preset.name}</div>
                  <div className="text-[11px] text-[#8995A5] mt-0.5 line-clamp-2">{preset.description}</div>
                </div>
                <button
                  type="button"
                  disabled={executingPreset !== null}
                  onClick={() => void handleLaunchPreset(preset.id)}
                  className="shrink-0 flex items-center gap-1 px-3 py-1.5 text-[11px] font-semibold rounded bg-[#3987FF] text-white hover:bg-[#3987FF]/90 disabled:opacity-50"
                >
                  <Play className="w-3 h-3" />
                  <span>{executingPreset === preset.id ? '...' : 'Launch'}</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>

      <PositionsPanel defaultTab="hedged" />
    </div>
  );
};
