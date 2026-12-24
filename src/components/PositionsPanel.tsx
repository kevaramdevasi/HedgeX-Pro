import React, { useMemo, useState } from 'react';
import { Layers, ShieldAlert, X } from 'lucide-react';
import { useTrading } from '../context/TradingContext.tsx';
import type { PaperPosition } from '../types/trading.ts';
import {
  calculateRoePct,
  calculateUnrealizedPnl,
  getValuationPrice,
} from '../services/PnLEngine.ts';
import { estimateLiquidationPrice } from '../services/RiskManagementEngine.ts';
import { formatDateTime, formatPrice, formatUsd } from '../utils/format.ts';

type HoldingTab =
  | 'all'
  | 'futures'
  | 'options'
  | 'hedged'
  | 'orders'
  | 'closed'
  | 'history';

interface Props {
  defaultTab?: HoldingTab;
}

export const PositionsPanel: React.FC<Props> = ({ defaultTab = 'all' }) => {
  const {
    openPositions,
    closedPositions,
    pendingOrders,
    trades,
    hedges,
    tickersMap,
    accountSummary,
    closePosition,
    closeHedgePortfolio,
    cancelOrder,
    updatePositionSlTp,
    createHedgeGroup,
    requireAuth,
    authUser,
  } = useTrading();

  const [tab, setTab] = useState<HoldingTab>(defaultTab);
  const [slTpTarget, setSlTpTarget] = useState<PaperPosition | null>(null);
  const [slVal, setSlVal] = useState('');
  const [tpVal, setTpVal] = useState('');
  const [trailVal, setTrailVal] = useState('');
  const [triggerVal, setTriggerVal] = useState<'mark' | 'last'>('mark');

  const [selectedForGroup, setSelectedForGroup] = useState<string[]>([]);
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [groupDesc, setGroupDesc] = useState('');

  const filteredOpen = useMemo(() => {
    if (tab === 'futures') return openPositions.filter((p) => p.instrumentType === 'perpetual_futures');
    if (tab === 'options') return openPositions.filter((p) => p.instrumentType !== 'perpetual_futures');
    return openPositions;
  }, [openPositions, tab]);

  const hedgeGroups = useMemo(() => {
    return hedges
      .map((h) => {
        const legs = openPositions.filter((p) => p.hedgeId === h.id);
        const closedLegs = closedPositions.filter((p) => p.hedgeId === h.id);
        let combinedUnrealizedPnl = 0;
        let combinedMargin = 0;
        for (const p of legs) {
          const valPrice = getValuationPrice(tickersMap.get(p.symbol), p.entryPrice);
          combinedUnrealizedPnl += calculateUnrealizedPnl(p, valPrice);
          combinedMargin += p.marginUsed;
        }
        let combinedRealizedPnl = 0;
        for (const p of [...legs, ...closedLegs]) {
          combinedRealizedPnl += p.realizedPnl;
        }
        const combinedPnl = combinedUnrealizedPnl + combinedRealizedPnl;
        return { hedge: h, legs, combinedPnl, combinedUnrealizedPnl, combinedRealizedPnl, combinedMargin };
      })
      .filter((g) => g.legs.length > 0 || g.hedge.status === 'active');
  }, [hedges, openPositions, closedPositions, tickersMap]);

  const openSlTp = (pos: PaperPosition) => {
    setSlTpTarget(pos);
    setSlVal(pos.stopLoss ? String(pos.stopLoss) : '');
    setTpVal(pos.takeProfit ? String(pos.takeProfit) : '');
    setTrailVal(pos.trailingStopPct ? String(pos.trailingStopPct) : '');
    setTriggerVal(pos.triggerType);
  };

  const handleSaveSlTp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!slTpTarget) return;
    await updatePositionSlTp(slTpTarget.id, {
      stopLoss: slVal ? Number(slVal) : undefined,
      takeProfit: tpVal ? Number(tpVal) : undefined,
      trailingStopPct: trailVal ? Number(trailVal) : undefined,
      triggerType: triggerVal,
    });
    setSlTpTarget(null);
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!requireAuth() || selectedForGroup.length === 0) return;
    await createHedgeGroup(groupName, groupDesc, selectedForGroup);
    setSelectedForGroup([]);
    setGroupName('');
    setGroupDesc('');
    setGroupModalOpen(false);
    setTab('hedged');
  };

  const tabs: Array<{ id: HoldingTab; label: string; count: number }> = [
    { id: 'all', label: 'All Positions', count: openPositions.length },
    {
      id: 'futures',
      label: 'Futures',
      count: openPositions.filter((p) => p.instrumentType === 'perpetual_futures').length,
    },
    {
      id: 'options',
      label: 'Options',
      count: openPositions.filter((p) => p.instrumentType !== 'perpetual_futures').length,
    },
    { id: 'hedged', label: 'Hedged Portfolios', count: hedgeGroups.length },
    { id: 'orders', label: 'Open Orders', count: pendingOrders.length },
    { id: 'closed', label: 'Closed', count: closedPositions.length },
    { id: 'history', label: 'Trade History', count: trades.length },
  ];

  const calcRR = (pos: PaperPosition) => {
    if (!pos.stopLoss || !pos.takeProfit) return '—';
    const risk = Math.abs(pos.entryPrice - pos.stopLoss);
    const reward = Math.abs(pos.takeProfit - pos.entryPrice);
    if (risk <= 0) return '—';
    return `1:${(reward / risk).toFixed(2)}`;
  };

  return (
    <div className="bg-[#101823] border border-white/[0.07] rounded-lg overflow-hidden">
      {/* Tabs bar */}
      <div className="px-3 py-2 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 overflow-x-auto">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-2.5 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                tab === t.id
                  ? 'bg-[#141F2B] text-[#E8EDF5]'
                  : 'text-[#8995A5] hover:text-[#E8EDF5]'
              }`}
            >
              {t.label}
              {t.count > 0 && <span className="ml-1.5 font-num text-[10px] text-[#3987FF]">{t.count}</span>}
            </button>
          ))}
        </div>

        {selectedForGroup.length >= 2 && (
          <button
            type="button"
            onClick={() => setGroupModalOpen(true)}
            className="flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-md bg-[#3987FF] text-white hover:bg-[#3987FF]/90 whitespace-nowrap"
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Group {selectedForGroup.length} as Hedge</span>
          </button>
        )}
      </div>

      {/* Content */}
      <div className="overflow-x-auto">
        {!authUser ? (
          <div className="py-10 px-4 text-center text-xs text-[#8995A5]">
            Sign in to view your open positions, pending orders, hedge portfolios, and trade history.
          </div>
        ) : tab === 'all' || tab === 'futures' || tab === 'options' ? (
          filteredOpen.length === 0 ? (
            <div className="py-10 px-4 text-center text-xs text-[#8995A5]">
              No open {tab === 'all' ? '' : `${tab} `}positions yet.
            </div>
          ) : (
            <div>
              {(tab === 'all' || tab === 'futures' || tab === 'options') &&
                hedgeGroups.filter((g) => g.legs.length > 0).length > 0 && (
                <div className="px-3 py-2 bg-[#0B121B] border-b border-white/[0.06] flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-medium text-[#8995A5] flex items-center gap-1 mr-1">
                    <Layers className="w-3.5 h-3.5 text-[#3987FF]" />
                    Active Baskets / Hedges:
                  </span>
                  {hedgeGroups
                    .filter((g) => g.legs.length > 0)
                    .map(({ hedge, legs, combinedUnrealizedPnl, combinedMargin }) => (
                      <div
                        key={hedge.id}
                        className="inline-flex items-center gap-2 px-2.5 py-1 rounded bg-[#141F2B] border border-white/10 text-[11px] font-num"
                      >
                        <button
                          type="button"
                          onClick={() => setTab('hedged')}
                          className="font-sans font-semibold text-[#E8EDF5] hover:text-[#3987FF]"
                          title="View combined basket details"
                        >
                          {hedge.name}
                        </button>
                        <span className="text-[#8995A5]">{legs.length}L · {formatUsd(combinedMargin)}</span>
                        <span className={`font-semibold ${combinedUnrealizedPnl >= 0 ? 'text-[#00D68F]' : 'text-[#FF4D5A]'}`}>
                          {formatUsd(combinedUnrealizedPnl, 2, true)}
                        </span>
                        <button
                          type="button"
                          onClick={() => void closeHedgePortfolio(hedge.id)}
                          className="font-sans text-[10px] px-1.5 py-0.5 rounded border border-[#FF4D5A]/40 text-[#FF4D5A] hover:bg-[#FF4D5A]/15"
                        >
                          Close All
                        </button>
                      </div>
                    ))}
                </div>
              )}
              <table className="w-full text-left border-collapse">
              <thead className="border-b border-white/[0.06] text-[11px] text-[#8995A5] font-medium">
                <tr>
                  <th className="py-2 px-3 w-8" />
                  <th className="py-2 px-3">Contract</th>
                  <th className="py-2 px-3">Side</th>
                  <th className="py-2 px-3 text-right">Qty</th>
                  <th className="py-2 px-3 text-right">Entry</th>
                  <th className="py-2 px-3 text-right">Mark / LTP</th>
                  <th className="py-2 px-3 text-right">Margin</th>
                  <th className="py-2 px-3 text-right">Est. Liq</th>
                  <th className="py-2 px-3 text-right">Unrealized P&L</th>
                  <th className="py-2 px-3 text-right">SL / TP (R:R)</th>
                  <th className="py-2 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05] text-xs font-num">
                {filteredOpen.map((pos) => {
                  const ticker = tickersMap.get(pos.symbol);
                  const valPrice = getValuationPrice(ticker, pos.entryPrice);
                  const uPnl = calculateUnrealizedPnl(pos, valPrice);
                  const roe = calculateRoePct(uPnl, pos.marginUsed);
                  const liq = estimateLiquidationPrice(pos, ticker, accountSummary.availableBalance);
                  const pnlColor = uPnl >= 0 ? 'text-[#00D68F]' : 'text-[#FF4D5A]';
                  const checked = selectedForGroup.includes(pos.id);
                  const isOpt = pos.instrumentType !== 'perpetual_futures';

                  return (
                    <tr key={pos.id} className="hover:bg-white/[0.02]">
                      <td className="py-2.5 px-3">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setSelectedForGroup((prev) =>
                              e.target.checked ? [...prev, pos.id] : prev.filter((id) => id !== pos.id),
                            )
                          }
                          aria-label={`Select ${pos.symbol} for hedge group`}
                          className="accent-[#3987FF]"
                        />
                      </td>
                      <td className="py-2.5 px-3 font-sans">
                        <div className="font-semibold text-[#E8EDF5] whitespace-nowrap">{pos.symbol}</div>
                        <div className="text-[10px] text-[#8995A5]">
                          {isOpt
                            ? `${pos.instrumentType === 'call_options' ? 'Call' : 'Put'} · Strike ${pos.strike ?? '—'} · ${pos.expiry ?? ''}`
                            : `${pos.leverage}x · ${pos.marginMode}`}
                          {pos.strategyName ? ` · ${pos.strategyName}` : ''}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-sans">
                        <span className={pos.side === 'long' ? 'text-[#00D68F] font-semibold' : 'text-[#FF4D5A] font-semibold'}>
                          {pos.side === 'long' ? 'Long' : 'Short'}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right text-[#E8EDF5]">
                        {pos.quantity} <span className="text-[10px] text-[#8995A5]">({(pos.quantity * pos.contractValue).toFixed(4)})</span>
                      </td>
                      <td className="py-2.5 px-3 text-right text-[#E8EDF5]">
                        {formatPrice(pos.entryPrice, ticker?.tickSize)}
                      </td>
                      <td className="py-2.5 px-3 text-right text-[#3987FF]">
                        {formatPrice(valPrice, ticker?.tickSize)}
                        <div className="text-[10px] text-[#8995A5]">{ticker?.ltp ? formatPrice(ticker.ltp, ticker.tickSize) : '—'}</div>
                      </td>
                      <td className="py-2.5 px-3 text-right text-[#E8EDF5]">
                        {formatUsd(pos.marginUsed)}
                      </td>
                      <td className="py-2.5 px-3 text-right text-amber-400">
                        {liq ? formatPrice(liq, ticker?.tickSize) : 'N/A'}
                      </td>
                      <td className={`py-2.5 px-3 text-right font-semibold ${pnlColor}`}>
                        <div>{formatUsd(uPnl, 2, true)}</div>
                        <div className="text-[10px] font-normal">{roe >= 0 ? '+' : ''}{roe.toFixed(1)}%</div>
                      </td>
                      <td className="py-2.5 px-3 text-right text-[11px] text-[#8995A5]">
                        <div>
                          <span className="text-[#FF4D5A]">{pos.stopLoss ? formatPrice(pos.stopLoss, ticker?.tickSize) : '—'}</span>
                          {' / '}
                          <span className="text-[#00D68F]">{pos.takeProfit ? formatPrice(pos.takeProfit, ticker?.tickSize) : '—'}</span>
                        </div>
                        <div className="text-[10px]">
                          {pos.trailingStopPct ? `Trail ${pos.trailingStopPct}% · ` : ''}
                          R:R {calcRR(pos)}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-sans whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openSlTp(pos)}
                            className="px-2 py-1 text-[10px] font-medium rounded bg-[#141F2B] border border-white/10 text-[#E8EDF5] hover:border-[#3987FF]"
                          >
                            SL/TP
                          </button>
                          {([0.25, 0.5, 0.75, 1] as const).map((frac) => (
                            <button
                              key={frac}
                              type="button"
                              onClick={() => void closePosition(pos, frac)}
                              className={`px-1.5 py-1 text-[10px] font-medium rounded border transition-colors ${
                                frac === 1
                                  ? 'border-[#FF4D5A]/40 text-[#FF4D5A] hover:bg-[#FF4D5A]/15'
                                  : 'border-white/10 text-[#8995A5] hover:text-[#E8EDF5] hover:border-white/25'
                              }`}
                            >
                              {frac === 1 ? 'Close' : `${frac * 100}%`}
                            </button>
                          ))}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
          )
        ) : tab === 'hedged' ? (
          hedgeGroups.length === 0 ? (
            <div className="py-10 px-4 text-center text-xs text-[#8995A5]">
              No named hedge portfolios yet. Select 2+ positions above to group them, or execute a hedge in the Strategy Builder / Hedging Terminal.
            </div>
          ) : (
            <div className="p-3 space-y-3">
              {hedgeGroups.map(({ hedge, legs, combinedPnl, combinedUnrealizedPnl, combinedRealizedPnl, combinedMargin }) => (
                <div key={hedge.id} className="bg-[#080D14] border border-white/[0.08] rounded-md p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-white/[0.06]">
                    <div>
                      <div className="text-sm font-semibold text-[#E8EDF5]">{hedge.name}</div>
                      <div className="text-[11px] text-[#8995A5]">
                        {hedge.description || `${legs.length} leg(s)`} · Margin {formatUsd(combinedMargin)}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-4">
                      <div className="text-right">
                        <div className="text-[10px] text-[#8995A5]">Unrealized</div>
                        <div className={`font-num text-xs font-medium ${combinedUnrealizedPnl >= 0 ? 'text-[#00D68F]' : 'text-[#FF4D5A]'}`}>
                          {formatUsd(combinedUnrealizedPnl, 2, true)}
                        </div>
                      </div>
                      {combinedRealizedPnl !== 0 && (
                        <div className="text-right">
                          <div className="text-[10px] text-[#8995A5]">Realized</div>
                          <div className={`font-num text-xs font-medium ${combinedRealizedPnl >= 0 ? 'text-[#00D68F]' : 'text-[#FF4D5A]'}`}>
                            {formatUsd(combinedRealizedPnl, 2, true)}
                          </div>
                        </div>
                      )}
                      <div className="text-right">
                        <div className="text-[10px] text-[#8995A5]">Combined P&L</div>
                        <div className={`font-num text-sm font-semibold ${combinedPnl >= 0 ? 'text-[#00D68F]' : 'text-[#FF4D5A]'}`}>
                          {formatUsd(combinedPnl, 2, true)}
                        </div>
                      </div>
                      {legs.length > 0 && (
                        <button
                          type="button"
                          onClick={() => void closeHedgePortfolio(hedge.id)}
                          className="px-3 py-1.5 text-xs font-medium rounded-md border border-[#FF4D5A]/50 text-[#FF4D5A] hover:bg-[#FF4D5A]/15"
                        >
                          Close Entire Basket
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="mt-2 divide-y divide-white/[0.04] text-xs font-num">
                    {legs.map((leg) => {
                      const val = getValuationPrice(tickersMap.get(leg.symbol), leg.entryPrice);
                      const pnl = calculateUnrealizedPnl(leg, val);
                      return (
                        <div key={leg.id} className="py-1.5 flex items-center justify-between gap-3">
                          <div className="font-sans">
                            <span className={leg.side === 'long' ? 'text-[#00D68F] font-semibold' : 'text-[#FF4D5A] font-semibold'}>
                              {leg.side.toUpperCase()}
                            </span>{' '}
                            <span className="text-[#E8EDF5]">{leg.symbol}</span>{' '}
                            <span className="text-[#8995A5]">× {leg.quantity}</span>
                          </div>
                          <div className="flex items-center gap-3">
                            <span className="text-[#8995A5]">Mark {formatPrice(val)}</span>
                            <span className={pnl >= 0 ? 'text-[#00D68F]' : 'text-[#FF4D5A]'}>{formatUsd(pnl, 2, true)}</span>
                            <button
                              type="button"
                              onClick={() => void closePosition(leg, 1)}
                              className="font-sans text-[10px] px-2 py-0.5 rounded border border-white/10 text-[#8995A5] hover:text-[#FF4D5A]"
                            >
                              Close Leg
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )
        ) : tab === 'orders' ? (
          pendingOrders.length === 0 ? (
            <div className="py-10 px-4 text-center text-xs text-[#8995A5]">No pending orders.</div>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead className="border-b border-white/[0.06] text-[11px] text-[#8995A5]">
                <tr>
                  <th className="py-2 px-3">Contract</th>
                  <th className="py-2 px-3">Type</th>
                  <th className="py-2 px-3">Side</th>
                  <th className="py-2 px-3 text-right">Qty</th>
                  <th className="py-2 px-3 text-right">Trigger / Limit</th>
                  <th className="py-2 px-3 text-right">Est. Margin</th>
                  <th className="py-2 px-3 text-right">Created</th>
                  <th className="py-2 px-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05] text-xs font-num">
                {pendingOrders.map((ord) => (
                  <tr key={ord.id}>
                    <td className="py-2.5 px-3 font-sans font-semibold text-[#E8EDF5]">{ord.symbol}</td>
                    <td className="py-2.5 px-3 font-sans text-[#8995A5]">{ord.orderType.replace('_', ' ')}</td>
                    <td className={`py-2.5 px-3 font-sans font-semibold ${ord.side === 'buy' ? 'text-[#00D68F]' : 'text-[#FF4D5A]'}`}>
                      {ord.side.toUpperCase()}
                    </td>
                    <td className="py-2.5 px-3 text-right">{ord.quantity}</td>
                    <td className="py-2.5 px-3 text-right">
                      {ord.stopPrice ? `S:${formatPrice(ord.stopPrice)} ` : ''}
                      {ord.limitPrice ? `L:${formatPrice(ord.limitPrice)}` : ''}
                    </td>
                    <td className="py-2.5 px-3 text-right">{formatUsd(ord.estimatedMargin)}</td>
                    <td className="py-2.5 px-3 text-right text-[#8995A5]">{formatDateTime(ord.createdAt)}</td>
                    <td className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => void cancelOrder(ord.id)}
                        className="px-2 py-1 text-[10px] rounded border border-[#FF4D5A]/40 text-[#FF4D5A] hover:bg-[#FF4D5A]/15"
                      >
                        Cancel
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        ) : tab === 'closed' ? (
          closedPositions.length === 0 ? (
            <div className="py-10 px-4 text-center text-xs text-[#8995A5]">No closed positions yet.</div>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead className="border-b border-white/[0.06] text-[11px] text-[#8995A5]">
                <tr>
                  <th className="py-2 px-3">Contract</th>
                  <th className="py-2 px-3">Side</th>
                  <th className="py-2 px-3 text-right">Qty Closed</th>
                  <th className="py-2 px-3 text-right">Entry</th>
                  <th className="py-2 px-3 text-right">Exit</th>
                  <th className="py-2 px-3 text-right">Realized P&L</th>
                  <th className="py-2 px-3 text-right">Fees</th>
                  <th className="py-2 px-3 text-right">Reason</th>
                  <th className="py-2 px-3 text-right">Closed At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05] text-xs font-num">
                {closedPositions.map((pos) => (
                  <tr key={pos.id}>
                    <td className="py-2.5 px-3 font-sans font-semibold text-[#E8EDF5]">{pos.symbol}</td>
                    <td className={`py-2.5 px-3 font-sans ${pos.side === 'long' ? 'text-[#00D68F]' : 'text-[#FF4D5A]'}`}>
                      {pos.side.toUpperCase()}
                    </td>
                    <td className="py-2.5 px-3 text-right">{pos.closedQuantity}</td>
                    <td className="py-2.5 px-3 text-right">{formatPrice(pos.entryPrice)}</td>
                    <td className="py-2.5 px-3 text-right">{formatPrice(pos.exitPrice)}</td>
                    <td className={`py-2.5 px-3 text-right font-semibold ${pos.realizedPnl >= 0 ? 'text-[#00D68F]' : 'text-[#FF4D5A]'}`}>
                      {formatUsd(pos.realizedPnl, 2, true)}
                    </td>
                    <td className="py-2.5 px-3 text-right text-[#8995A5]">{formatUsd(pos.feesPaid)}</td>
                    <td className="py-2.5 px-3 text-right font-sans text-[#8995A5]">{pos.closeReason ?? 'close'}</td>
                    <td className="py-2.5 px-3 text-right text-[#8995A5]">{formatDateTime(pos.closedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        ) : trades.length === 0 ? (
          <div className="py-10 px-4 text-center text-xs text-[#8995A5]">No trade fills recorded yet.</div>
        ) : (
          <table className="w-full text-left border-collapse">
            <thead className="border-b border-white/[0.06] text-[11px] text-[#8995A5]">
              <tr>
                <th className="py-2 px-3">Time</th>
                <th className="py-2 px-3">Contract</th>
                <th className="py-2 px-3">Side</th>
                <th className="py-2 px-3">Action</th>
                <th className="py-2 px-3 text-right">Qty</th>
                <th className="py-2 px-3 text-right">Price</th>
                <th className="py-2 px-3 text-right">Fee</th>
                <th className="py-2 px-3 text-right">Realized P&L</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05] text-xs font-num">
              {trades.map((tr) => (
                <tr key={tr.id}>
                  <td className="py-2 px-3 text-[#8995A5] whitespace-nowrap">{formatDateTime(tr.executedAt)}</td>
                  <td className="py-2 px-3 font-sans font-semibold text-[#E8EDF5]">{tr.symbol}</td>
                  <td className={`py-2 px-3 font-sans font-semibold ${tr.side === 'buy' ? 'text-[#00D68F]' : 'text-[#FF4D5A]'}`}>
                    {tr.side.toUpperCase()}
                  </td>
                  <td className="py-2 px-3 font-sans text-[#8995A5]">{tr.action}</td>
                  <td className="py-2 px-3 text-right">{tr.quantity}</td>
                  <td className="py-2 px-3 text-right">{formatPrice(tr.price)}</td>
                  <td className="py-2 px-3 text-right text-[#8995A5]">{formatUsd(tr.fee)}</td>
                  <td className={`py-2 px-3 text-right ${tr.realizedPnl > 0 ? 'text-[#00D68F]' : tr.realizedPnl < 0 ? 'text-[#FF4D5A]' : 'text-[#8995A5]'}`}>
                    {tr.realizedPnl !== 0 ? formatUsd(tr.realizedPnl, 2, true) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* SL/TP Modal */}
      {slTpTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <form onSubmit={handleSaveSlTp} className="w-full max-w-md bg-[#141F2B] border border-white/10 rounded-lg p-5 space-y-4">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="font-display text-base font-semibold text-[#E8EDF5] flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 text-[#3987FF]" />
                  <span>SL / TP Protection · {slTpTarget.symbol}</span>
                </h3>
                <p className="text-xs text-[#8995A5] mt-0.5 font-num">
                  {slTpTarget.side.toUpperCase()} · Entry {formatPrice(slTpTarget.entryPrice)} · Mark{' '}
                  {formatPrice(getValuationPrice(tickersMap.get(slTpTarget.symbol), slTpTarget.entryPrice))}
                </p>
              </div>
              <button type="button" onClick={() => setSlTpTarget(null)} className="text-[#8995A5] hover:text-[#E8EDF5]">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-[#8995A5] mb-1">Stop Loss Price</label>
                <input
                  type="number"
                  step="any"
                  value={slVal}
                  onChange={(e) => setSlVal(e.target.value)}
                  placeholder="Optional"
                  className="w-full px-3 py-2 text-sm font-num rounded-md bg-[#080D14] border border-white/10 text-[#E8EDF5] focus:outline-none focus:border-[#FF4D5A]"
                />
              </div>
              <div>
                <label className="block text-xs text-[#8995A5] mb-1">Take Profit Price</label>
                <input
                  type="number"
                  step="any"
                  value={tpVal}
                  onChange={(e) => setTpVal(e.target.value)}
                  placeholder="Optional"
                  className="w-full px-3 py-2 text-sm font-num rounded-md bg-[#080D14] border border-white/10 text-[#E8EDF5] focus:outline-none focus:border-[#00D68F]"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-[#8995A5] mb-1">Trailing Stop (%)</label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max="50"
                  value={trailVal}
                  onChange={(e) => setTrailVal(e.target.value)}
                  placeholder="e.g. 2.5"
                  className="w-full px-3 py-2 text-sm font-num rounded-md bg-[#080D14] border border-white/10 text-[#E8EDF5] focus:outline-none focus:border-[#3987FF]"
                />
              </div>
              <div>
                <label className="block text-xs text-[#8995A5] mb-1">Trigger Price</label>
                <select
                  value={triggerVal}
                  onChange={(e) => setTriggerVal(e.target.value as 'mark' | 'last')}
                  className="w-full px-3 py-2 text-sm rounded-md bg-[#080D14] border border-white/10 text-[#E8EDF5] focus:outline-none focus:border-[#3987FF]"
                >
                  <option value="mark">Mark Price</option>
                  <option value="last">Last Price</option>
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSlTpTarget(null)}
                className="px-4 py-2 text-xs rounded-md border border-white/10 text-[#8995A5] hover:text-[#E8EDF5]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold rounded-md bg-[#3987FF] text-white hover:bg-[#3987FF]/90"
              >
                Save Triggers
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Create Hedge Portfolio Modal */}
      {groupModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <form onSubmit={handleCreateGroup} className="w-full max-w-md bg-[#141F2B] border border-white/10 rounded-lg p-5 space-y-4">
            <div className="flex items-start justify-between">
              <h3 className="font-display text-base font-semibold text-[#E8EDF5]">
                Create Hedge Portfolio ({selectedForGroup.length} legs)
              </h3>
              <button type="button" onClick={() => setGroupModalOpen(false)} className="text-[#8995A5] hover:text-[#E8EDF5]">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs text-[#8995A5] mb-1">Portfolio Name</label>
              <input
                type="text"
                required
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                placeholder="e.g. BTC Delta Neutral Hedge"
                className="w-full px-3 py-2 text-sm rounded-md bg-[#080D14] border border-white/10 text-[#E8EDF5] focus:outline-none focus:border-[#3987FF]"
              />
            </div>
            <div>
              <label className="block text-xs text-[#8995A5] mb-1">Notes</label>
              <input
                type="text"
                value={groupDesc}
                onChange={(e) => setGroupDesc(e.target.value)}
                placeholder="Optional description"
                className="w-full px-3 py-2 text-sm rounded-md bg-[#080D14] border border-white/10 text-[#E8EDF5] focus:outline-none focus:border-[#3987FF]"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setGroupModalOpen(false)}
                className="px-4 py-2 text-xs rounded-md border border-white/10 text-[#8995A5]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold rounded-md bg-[#3987FF] text-white"
              >
                Create Portfolio
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
