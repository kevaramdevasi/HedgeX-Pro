import type { AccountSummary, MarketTicker, PaperPosition, UserAccount } from '../types/trading.ts';
import { calculateNotional, calculateUnrealizedPnl, getValuationPrice } from './PnLEngine.ts';

export const DEFAULT_INITIAL_BALANCE = 10000;

/**
 * Recalculates the complete virtual account summary strictly from
 * actual wallet balance + open positions + authoritative live mark prices.
 * Refreshing never resets funds or erases trading history.
 */
export function calculateAccountSummary(
  account: UserAccount | null,
  positions: PaperPosition[],
  tickers: Map<string, MarketTicker>,
): AccountSummary {
  const walletBalance = account?.walletBalance ?? DEFAULT_INITIAL_BALANCE;
  const realizedPnl = account?.realizedPnl ?? 0;
  const totalFeesPaid = account?.totalFeesPaid ?? 0;
  const totalFundingPaid = account?.totalFundingPaid ?? 0;

  let usedMargin = 0;
  let futuresUnrealizedPnl = 0;
  let optionsUnrealizedPnl = 0;
  let totalExposure = 0;

  for (const pos of positions) {
    if (pos.status !== 'open' || pos.quantity <= 0) continue;
    const ticker = tickers.get(pos.symbol);
    const valPrice = getValuationPrice(ticker, pos.entryPrice);
    const uPnl = calculateUnrealizedPnl(pos, valPrice);
    usedMargin += Math.max(0, pos.marginUsed);
    totalExposure += calculateNotional(valPrice, pos.quantity, pos.contractValue);

    if (pos.instrumentType === 'perpetual_futures') {
      futuresUnrealizedPnl += uPnl;
    } else {
      optionsUnrealizedPnl += uPnl;
    }
  }

  const unrealizedPnl = futuresUnrealizedPnl + optionsUnrealizedPnl;
  const totalEquity = Math.max(0, walletBalance + unrealizedPnl);
  const availableBalance = Math.max(0, walletBalance - usedMargin);
  const availableMargin = Math.max(0, totalEquity - usedMargin);
  const marginUtilizationPct = totalEquity > 0 ? Math.min(100, (usedMargin / totalEquity) * 100) : 0;

  const peakEquity = Math.max(account?.peakEquity ?? DEFAULT_INITIAL_BALANCE, totalEquity, DEFAULT_INITIAL_BALANCE);
  const maxDrawdownPct = peakEquity > 0 ? Math.max(0, ((peakEquity - totalEquity) / peakEquity) * 100) : 0;

  const dailyStartEquity = account?.dailyStartEquity ?? DEFAULT_INITIAL_BALANCE;
  const todayPnl = totalEquity - dailyStartEquity;
  const totalPnl = realizedPnl + unrealizedPnl;

  return {
    walletBalance,
    availableBalance,
    usedMargin,
    unrealizedPnl,
    futuresUnrealizedPnl,
    optionsUnrealizedPnl,
    realizedPnl,
    totalPnl,
    todayPnl,
    totalEquity,
    availableMargin,
    marginUtilizationPct,
    totalExposure,
    maxDrawdownPct,
    totalFeesPaid,
    totalFundingPaid,
  };
}
