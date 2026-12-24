import type { MarketTicker, MarginMode, OrderSide, OrderType, UserAccount } from '../types/trading.ts';
import { calculateNotional, calculateTradingFee, getExecutablePrice, getValuationPrice } from './PnLEngine.ts';
import { calculateInitialMargin, estimateLiquidationPrice } from './RiskManagementEngine.ts';

export interface FuturesOrderPreview {
  valid: boolean;
  error?: string;
  executionPrice: number;
  orderValue: number;
  estimatedMargin: number;
  estimatedFee: number;
  liquidationPrice: number | null;
  maxAllowedLeverage: number;
  estimatedPnlAtTarget?: number | null;
}

export function previewFuturesOrder(
  ticker: MarketTicker | undefined,
  account: UserAccount | null,
  params: {
    side: OrderSide;
    orderType: OrderType;
    quantity: number;
    leverage: number;
    marginMode: MarginMode;
    limitPrice?: number;
    stopPrice?: number;
    takeProfit?: number;
  },
  availableBalance: number,
): FuturesOrderPreview {
  if (!ticker) {
    return {
      valid: false,
      error: 'Instrument unavailable.',
      executionPrice: 0,
      orderValue: 0,
      estimatedMargin: 0,
      estimatedFee: 0,
      liquidationPrice: null,
      maxAllowedLeverage: 20,
    };
  }

  const maxAllowedLeverage = ticker.maxLeverage;
  const leverage = Math.min(Math.max(1, params.leverage), maxAllowedLeverage);
  const qty = Number(params.quantity);

  if (!Number.isFinite(qty) || qty <= 0) {
    return {
      valid: false,
      error: 'Enter a valid contract quantity.',
      executionPrice: 0,
      orderValue: 0,
      estimatedMargin: 0,
      estimatedFee: 0,
      liquidationPrice: null,
      maxAllowedLeverage,
    };
  }

  let refPrice = 0;
  try {
    if (params.orderType === 'limit' || params.orderType === 'stop_limit') {
      refPrice = params.limitPrice && params.limitPrice > 0 ? params.limitPrice : getValuationPrice(ticker);
    } else if (params.orderType === 'stop_market') {
      refPrice = params.stopPrice && params.stopPrice > 0 ? params.stopPrice : getValuationPrice(ticker);
    } else {
      refPrice = getExecutablePrice(ticker, params.side, account?.slippageBps ?? 2);
    }
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : 'Live quote unavailable.',
      executionPrice: 0,
      orderValue: 0,
      estimatedMargin: 0,
      estimatedFee: 0,
      liquidationPrice: null,
      maxAllowedLeverage,
    };
  }

  if (refPrice <= 0) {
    return {
      valid: false,
      error: 'Live market price unavailable.',
      executionPrice: 0,
      orderValue: 0,
      estimatedMargin: 0,
      estimatedFee: 0,
      liquidationPrice: null,
      maxAllowedLeverage,
    };
  }

  const orderValue = calculateNotional(refPrice, qty, ticker.contractValue);
  const estimatedMargin = calculateInitialMargin(
    'perpetual_futures',
    params.side,
    refPrice,
    qty,
    ticker.contractValue,
    leverage,
  );
  const feeRate =
    params.orderType === 'limit' || params.orderType === 'stop_limit'
      ? ticker.makerFeeRate ?? account?.makerFeeRate ?? 0.0002
      : ticker.takerFeeRate ?? account?.takerFeeRate ?? 0.0005;
  const estimatedFee = calculateTradingFee(refPrice, qty, ticker.contractValue, feeRate, false);

  const liquidationPrice = estimateLiquidationPrice(
    {
      instrumentType: 'perpetual_futures',
      side: params.side === 'buy' ? 'long' : 'short',
      entryPrice: refPrice,
      quantity: qty,
      contractValue: ticker.contractValue,
      leverage,
      marginMode: params.marginMode,
      marginUsed: estimatedMargin,
    },
    ticker,
    availableBalance - estimatedMargin,
  );

  let estimatedPnlAtTarget: number | null = null;
  if (params.takeProfit && params.takeProfit > 0) {
    const diff = params.side === 'buy' ? params.takeProfit - refPrice : refPrice - params.takeProfit;
    estimatedPnlAtTarget = diff * qty * ticker.contractValue;
  }

  if (account && estimatedMargin + estimatedFee > availableBalance) {
    return {
      valid: false,
      error: `Insufficient balance. Required $${(estimatedMargin + estimatedFee).toFixed(2)}, available $${availableBalance.toFixed(2)}.`,
      executionPrice: refPrice,
      orderValue,
      estimatedMargin,
      estimatedFee,
      liquidationPrice,
      maxAllowedLeverage,
      estimatedPnlAtTarget,
    };
  }

  return {
    valid: true,
    executionPrice: refPrice,
    orderValue,
    estimatedMargin,
    estimatedFee,
    liquidationPrice,
    maxAllowedLeverage,
    estimatedPnlAtTarget,
  };
}
