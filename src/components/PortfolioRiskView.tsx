import React from 'react';
import { AlertTriangle, CheckCircle2, ShieldAlert } from 'lucide-react';
import { useTrading } from '../context/TradingContext.tsx';
import { formatGreek, formatPct, formatUsd } from '../utils/format.ts';
import { PositionsPanel } from './PositionsPanel.tsx';

export const PortfolioRiskView: React.FC = () => {
  const { accountSummary, riskSnapshot, openPositions, refreshBalance } = useTrading();

  const utilPct = Math.min(100, Math.max(0, accountSummary.marginUtilizationPct));
  const utilColor = utilPct >= 80 ? 'bg-[#FF4D5A]' : utilPct >= 60 ? 'bg-amber-400' : 'bg-[#00D68F]';

  return (
    <div className="p-3 lg:p-4 space-y-3">
      {/* Top risk & capital overview */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
        <div className="lg:col-span-8 bg-[#101823] border border-white/[0.07] rounded-lg p-4 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="font-display text-base font-semibold text-[#E8EDF5]">Portfolio & Risk Monitor</h1>
              <p className="text-xs text-[#8995A5]">
                Live margin accounting, Greeks exposure, drawdown, and estimated liquidation risk.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void refreshBalance()}
              className="px-3 py-1.5 text-xs font-medium rounded-md bg-[#141F2B] border border-white/10 text-[#E8EDF5] hover:border-[#3987FF]"
            >
              Recalculate
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs font-num">
            <div className="p-3 rounded bg-[#080D14] border border-white/[0.05]">
              <div className="text-[10px] font-sans text-[#8995A5]">Wallet Balance</div>
              <div className="text-sm font-semibold text-[#E8EDF5] mt-0.5">{formatUsd(accountSummary.walletBalance)}</div>
            </div>
            <div className="p-3 rounded bg-[#080D14] border border-white/[0.05]">
              <div className="text-[10px] font-sans text-[#8995A5]">Total Equity</div>
              <div className="text-sm font-semibold text-[#E8EDF5] mt-0.5">{formatUsd(accountSummary.totalEquity)}</div>
            </div>
            <div className="p-3 rounded bg-[#080D14] border border-white/[0.05]">
              <div className="text-[10px] font-sans text-[#8995A5]">Used / Maint Margin</div>
              <div className="text-sm font-semibold text-[#E8EDF5] mt-0.5">
                {formatUsd(accountSummary.usedMargin, 0)}{' '}
                <span className="text-[10px] text-[#8995A5] font-normal">/ {formatUsd(riskSnapshot.totalMaintenanceMargin, 0)}</span>
              </div>
            </div>
            <div className="p-3 rounded bg-[#080D14] border border-white/[0.05]">
              <div className="text-[10px] font-sans text-[#8995A5]">Max Drawdown</div>
              <div className="text-sm font-semibold text-[#FF4D5A] mt-0.5">
                {formatPct(accountSummary.maxDrawdownPct, 2, false)}
              </div>
            </div>
            <div className="p-3 rounded bg-[#080D14] border border-white/[0.05]">
              <div className="text-[10px] font-sans text-[#8995A5]">Unrealized P&L</div>
              <div className={`text-sm font-semibold mt-0.5 ${accountSummary.unrealizedPnl >= 0 ? 'text-[#00D68F]' : 'text-[#FF4D5A]'}`}>
                {formatUsd(accountSummary.unrealizedPnl, 2, true)}
              </div>
            </div>
            <div className="p-3 rounded bg-[#080D14] border border-white/[0.05]">
              <div className="text-[10px] font-sans text-[#8995A5]">Realized P&L</div>
              <div className={`text-sm font-semibold mt-0.5 ${accountSummary.realizedPnl >= 0 ? 'text-[#00D68F]' : 'text-[#FF4D5A]'}`}>
                {formatUsd(accountSummary.realizedPnl, 2, true)}
              </div>
            </div>
            <div className="p-3 rounded bg-[#080D14] border border-white/[0.05]">
              <div className="text-[10px] font-sans text-[#8995A5]">Total Exposure</div>
              <div className="text-sm font-semibold text-[#E8EDF5] mt-0.5">{formatUsd(accountSummary.totalExposure, 0)}</div>
            </div>
            <div className="p-3 rounded bg-[#080D14] border border-white/[0.05]">
              <div className="text-[10px] font-sans text-[#8995A5]">Fees Paid</div>
              <div className="text-sm font-semibold text-[#8995A5] mt-0.5">{formatUsd(accountSummary.totalFeesPaid)}</div>
            </div>
          </div>

          {/* Margin Utilization Bar */}
          <div className="space-y-1.5">
            <div className="flex justify-between text-xs font-num">
              <span className="text-[#8995A5] font-sans">Margin Utilization</span>
              <span className="text-[#E8EDF5] font-semibold">{formatPct(utilPct, 1, false)}</span>
            </div>
            <div className="h-2.5 w-full rounded bg-[#080D14] overflow-hidden border border-white/[0.05]">
              <div className={`h-full transition-all duration-300 ${utilColor}`} style={{ width: `${utilPct}%` }} />
            </div>
          </div>

          {/* Portfolio Greeks */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs font-num pt-2 border-t border-white/[0.06]">
            <div>
              <div className="text-[10px] font-sans text-[#8995A5]">Portfolio Delta</div>
              <div className="text-[#E8EDF5] font-semibold">{formatGreek(riskSnapshot.netDelta, 4)}</div>
            </div>
            <div>
              <div className="text-[10px] font-sans text-[#8995A5]">Portfolio Gamma</div>
              <div className="text-[#E8EDF5] font-semibold">{formatGreek(riskSnapshot.netGamma, 5)}</div>
            </div>
            <div>
              <div className="text-[10px] font-sans text-[#8995A5]">Portfolio Theta</div>
              <div className="text-[#E8EDF5] font-semibold">{formatGreek(riskSnapshot.netTheta, 2)}</div>
            </div>
            <div>
              <div className="text-[10px] font-sans text-[#8995A5]">Portfolio Vega</div>
              <div className="text-[#E8EDF5] font-semibold">{formatGreek(riskSnapshot.netVega, 2)}</div>
            </div>
            <div>
              <div className="text-[10px] font-sans text-[#8995A5]">Hedge Ratio</div>
              <div className="text-[#3987FF] font-semibold">{formatPct(riskSnapshot.hedgeRatioPct, 1, false)}</div>
            </div>
          </div>
        </div>

        {/* Active Risk Warnings */}
        <div className="lg:col-span-4 bg-[#101823] border border-white/[0.07] rounded-lg p-4 flex flex-col">
          <h2 className="text-xs font-semibold text-[#E8EDF5] mb-3">Risk Alerts</h2>
          {riskSnapshot.warnings.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center p-4 bg-[#080D14] rounded-md border border-white/[0.05]">
              <CheckCircle2 className="w-6 h-6 text-[#00D68F] mb-2" />
              <div className="text-xs font-semibold text-[#E8EDF5]">No Active Warnings</div>
              <div className="text-[11px] text-[#8995A5] mt-1">
                {openPositions.length === 0
                  ? 'No open positions at risk.'
                  : 'All open positions are within healthy margin thresholds.'}
              </div>
            </div>
          ) : (
            <div className="space-y-2 overflow-y-auto max-h-64">
              {riskSnapshot.warnings.map((w) => (
                <div
                  key={w.id}
                  className={`p-2.5 rounded-md bg-[#080D14] border text-xs ${
                    w.severity === 'critical'
                      ? 'border-[#FF4D5A]/50'
                      : w.severity === 'warning'
                        ? 'border-amber-400/40'
                        : 'border-[#3987FF]/40'
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-semibold text-[#E8EDF5]">
                    {w.severity === 'critical' ? (
                      <ShieldAlert className="w-3.5 h-3.5 text-[#FF4D5A] shrink-0" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    )}
                    <span>{w.title}</span>
                  </div>
                  <p className="text-[11px] text-[#8995A5] mt-1">{w.detail}</p>
                </div>
              ))}
            </div>
          )}
          <p className="text-[10px] text-[#8995A5] mt-3">
            Estimated liquidation prices are simulated approximations based on initial/maintenance margin formulas and may differ from live exchange liquidation engines.
          </p>
        </div>
      </div>

      <PositionsPanel defaultTab="all" />
    </div>
  );
};
