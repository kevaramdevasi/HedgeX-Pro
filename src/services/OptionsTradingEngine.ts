import type { MarketTicker, OrderSide, OrderType, UserAccount } from '../types/trading.ts';
import { calculateNotional, calculateTradingFee, getExecutablePrice, getValuationPrice } from './PnLEngine.ts';
import { calculateInitialMargin } from './RiskManagementEngine.ts';

export interface OptionsOrderPreview {
  valid: boolean;
  error?: string;
  executionPrice: number;
  markPrice: number;
  premiumValue: number;
  estimatedMargin: number;
  estimatedFee: number;
  maxLossNote: string;
}

export function previewOptionsOrder(
  ticker: MarketTicker | undefined,
  account: UserAccount | null,
  params: {
    side: OrderSide;
    orderType: OrderType;
    quantity: number;
    limitPrice?: number;
    stopPrice?: number;
  },
  availableBalance: number,
  underlyingSpot: number,
): OptionsOrderPreview {
  if (!ticker || (ticker.contractType !== 'call_options' && ticker.contractType !== 'put_options')) {
    return {
      valid: false,
      error: 'Select a valid option contract.',
      executionPrice: 0,
      markPrice: 0,
      premiumValue: 0,
      estimatedMargin: 0,
      estimatedFee: 0,
      maxLossNote: '—',
    };
  }

  const qty = Number(params.quantity);
  if (!Number.isFinite(qty) || qty <= 0) {
    return {
      valid: false,
      error: 'Enter a valid contract quantity.',
      executionPrice: 0,
      markPrice: ticker.markPrice ?? 0,
      premiumValue: 0,
      estimatedMargin: 0,
      estimatedFee: 0,
      maxLossNote: '—',
    };
  }

  const markPrice = getValuationPrice(ticker);
  let execPrice = 0;
  try {
    if (params.orderType === 'limit' || params.orderType === 'stop_limit') {
      execPrice = params.limitPrice && params.limitPrice > 0 ? params.limitPrice : markPrice;
    } else if (params.orderType === 'stop_market') {
      execPrice = params.stopPrice && params.stopPrice > 0 ? params.stopPrice : markPrice;
    } else {
      execPrice = getExecutablePrice(ticker, params.side, account?.slippageBps ?? 2);
    }
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : 'No executable option quote available.',
      executionPrice: 0,
      markPrice,
      premiumValue: 0,
      estimatedMargin: 0,
      estimatedFee: 0,
      maxLossNote: '—',
    };
  }

  const premiumValue = calculateNotional(execPrice, qty, ticker.contractValue);
  const spotRef = underlyingSpot > 0 ? underlyingSpot : ticker.indexPrice ?? execPrice * 10;
  const estimatedMargin = calculateInitialMargin(
    ticker.contractType,
    params.side,
    execPrice,
    qty,
    ticker.contractValue,
    1,
    spotRef,
  );

  const feeRate =
    params.orderType === 'limit' || params.orderType === 'stop_limit'
      ? ticker.makerFeeRate ?? account?.makerFeeRate ?? 0.0002
      : ticker.takerFeeRate ?? account?.takerFeeRate ?? 0.0005;
  const estimatedFee = calculateTradingFee(execPrice, qty, ticker.contractValue, feeRate, true);

  const maxLossNote =
    params.side === 'buy'
      ? `Capped at premium ($${premiumValue.toFixed(2)})`
      : ticker.contractType === 'call_options'
        ? 'Uncapped upside risk (short call)'
        : `Strike risk up to $${((ticker.strike ?? 0) * qty * ticker.contractValue).toFixed(2)}`;

  if (account && estimatedMargin + estimatedFee > availableBalance) {
    return {
      valid: false,
      error: `Insufficient balance. Required $${(estimatedMargin + estimatedFee).toFixed(2)}, available $${availableBalance.toFixed(2)}.`,
      executionPrice: execPrice,
      markPrice,
      premiumValue,
      estimatedMargin,
      estimatedFee,
      maxLossNote,
    };
  }

  return {
    valid: true,
    executionPrice: execPrice,
    markPrice,
    premiumValue,
    estimatedMargin,
    estimatedFee,
    maxLossNote,
  };
}
