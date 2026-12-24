import type { MarketTicker, OrderSide, PaperPosition, TriggerPriceType } from '../types/trading.ts';

/**
 * Returns the authoritative mark price for valuation/P&L.
 * Never fabricates a mark price if unavailable.
 */
export function getValuationPrice(ticker: MarketTicker | undefined, fallback?: number): number {
  if (ticker) {
    if (ticker.markPrice !== null && ticker.markPrice > 0) return ticker.markPrice;
    if (ticker.ltp !== null && ticker.ltp > 0) return ticker.ltp;
    if (ticker.bestBid !== null && ticker.bestAsk !== null && ticker.bestBid > 0 && ticker.bestAsk > 0) {
      return (ticker.bestBid + ticker.bestAsk) / 2;
    }
  }
  return fallback && fallback > 0 ? fallback : 0;
}

/**
 * Returns the trigger price (mark or last) used for SL/TP/Trailing Stop monitoring.
 */
export function getTriggerPrice(
  ticker: MarketTicker | undefined,
  triggerType: TriggerPriceType,
): number | null {
  if (!ticker) return null;
  if (triggerType === 'mark') {
    return ticker.markPrice ?? ticker.ltp ?? null;
  }
  return ticker.ltp ?? ticker.markPrice ?? null;
}

/**
 * Executable simulated entry/exit price using real Bid/Ask quotes + configurable slippage.
 * Buy lifts Ask; Sell hits Bid.
 */
export function getExecutablePrice(
  ticker: MarketTicker,
  side: OrderSide,
  slippageBps: number,
): number {
  const slipFactor = Math.max(0, slippageBps) / 10000;
  let base: number | null = null;
  if (side === 'buy') {
    base = ticker.bestAsk ?? ticker.markPrice ?? ticker.ltp;
  } else {
    base = ticker.bestBid ?? ticker.markPrice ?? ticker.ltp;
  }
  if (base === null || base <= 0) {
    throw new Error(`No executable live quote available for ${ticker.symbol}`);
  }
  return side === 'buy' ? base * (1 + slipFactor) : base * (1 - slipFactor);
}

/**
 * Position notional in USD: Price * Quantity * ContractMultiplier
 */
export function calculateNotional(price: number, quantity: number, contractValue: number): number {
  return Math.abs(price * quantity * contractValue);
}

/**
 * Centralized unrealized P&L calculation.
 * Works identically for Futures, Long Options, and Short Options:
 * - Long:  (CurrentPrice - EntryPrice) * Quantity * ContractValue
 * - Short: (EntryPrice - CurrentPrice) * Quantity * ContractValue
 */
export function calculateUnrealizedPnl(
  position: Pick<PaperPosition, 'side' | 'entryPrice' | 'quantity' | 'contractValue'>,
  currentPrice: number,
): number {
  if (!currentPrice || currentPrice <= 0 || position.quantity <= 0) return 0;
  const diff =
    position.side === 'long'
      ? currentPrice - position.entryPrice
      : position.entryPrice - currentPrice;
  return diff * position.quantity * position.contractValue;
}

export function calculateRoePct(unrealizedPnl: number, marginUsed: number): number {
  if (!marginUsed || marginUsed <= 0) return 0;
  return (unrealizedPnl / marginUsed) * 100;
}

export function calculateTradingFee(
  price: number,
  quantity: number,
  contractValue: number,
  feeRate: number,
  isOption = false,
): number {
  const notional = calculateNotional(price, quantity, contractValue);
  // Options fees on Delta are capped at 10% of option premium to prevent distorted fees on cheap OTM options
  const rawFee = notional * feeRate;
  if (isOption) {
    return Math.min(rawFee, notional * 0.1);
  }
  return rawFee;
}

export function estimateFundingPayment(
  position: PaperPosition,
  ticker: MarketTicker | undefined,
): number {
  if (position.instrumentType !== 'perpetual_futures' || !ticker || ticker.fundingRate === null) {
    return 0;
  }
  const price = getValuationPrice(ticker, position.entryPrice);
  const notional = calculateNotional(price, position.quantity, position.contractValue);
  // fundingRate from Delta is percentage (e.g., 0.01 = 0.01% per 8h).
  // Long pays positive funding; Short receives positive funding.
  const payment = notional * (ticker.fundingRate / 100);
  return position.side === 'long' ? -payment : payment;
}
