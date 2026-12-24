import type {
  AccountSummary,
  MarketTicker,
  PaperPosition,
  PortfolioRiskSnapshot,
  RiskWarning,
} from '../types/trading.ts';
import { calculateNotional, calculateUnrealizedPnl, getValuationPrice } from './PnLEngine.ts';

/**
 * Computes Initial Margin for a Futures or Options order.
 * Futures: Initial Margin = Position Notional / Selected Leverage
 * Long Options: Full premium paid
 * Short Options: Conservative margin model (~12% of underlying spot notional + premium buffer)
 */
export function calculateInitialMargin(
  instrumentType: 'perpetual_futures' | 'call_options' | 'put_options',
  side: 'buy' | 'sell',
  price: number,
  quantity: number,
  contractValue: number,
  leverage: number,
  underlyingSpot = 0,
): number {
  const notional = calculateNotional(price, quantity, contractValue);
  if (instrumentType === 'perpetual_futures') {
    const safeLev = Math.max(1, leverage);
    return notional / safeLev;
  }
  if (side === 'buy') {
    return notional;
  }
  const spotRef = underlyingSpot > 0 ? underlyingSpot : price * 10;
  return Math.max(spotRef * quantity * contractValue * 0.12, notional * 2) + notional * 0.1;
}

/**
 * Maintenance margin rate derived from instrument metadata or realistic fallback tier.
 */
export function getMaintenanceMarginRate(
  ticker: MarketTicker | undefined,
  leverage: number,
): number {
  if (ticker?.maintenanceMarginPct && ticker.maintenanceMarginPct > 0) {
    return ticker.maintenanceMarginPct / 100;
  }
  // Realistic fallback: half of initial margin fraction, min 0.25%
  return Math.max(0.0025, Math.min(0.05, 0.5 / Math.max(1, leverage)));
}

/**
 * Estimates liquidation price for a Futures or Short Option position.
 * Clearly labelled as an estimated simulation liquidation price.
 */
export function estimateLiquidationPrice(
  position: Pick<
    PaperPosition,
    'instrumentType' | 'side' | 'entryPrice' | 'quantity' | 'contractValue' | 'leverage' | 'marginMode' | 'marginUsed'
  >,
  ticker: MarketTicker | undefined,
  availableBalanceForCross = 0,
): number | null {
  if (position.quantity <= 0 || position.entryPrice <= 0) return null;
  // Long options cannot be liquidated (max loss capped at premium paid)
  if (
    (position.instrumentType === 'call_options' || position.instrumentType === 'put_options') &&
    position.side === 'long'
  ) {
    return null;
  }

  const mult = position.quantity * position.contractValue;
  const mmRate = getMaintenanceMarginRate(ticker, position.leverage);
  const notional = position.entryPrice * mult;
  const maintenanceMargin = notional * mmRate;
  const effectiveMargin =
    position.marginMode === 'cross'
      ? position.marginUsed + Math.max(0, availableBalanceForCross)
      : position.marginUsed;

  const buffer = effectiveMargin - maintenanceMargin;
  if (buffer <= 0) return position.entryPrice;

  if (position.instrumentType === 'perpetual_futures') {
    if (position.side === 'long') {
      return Math.max(0, position.entryPrice - buffer / mult);
    }
    return position.entryPrice + buffer / mult;
  }

  // Short options liquidation occurs if option mark price rises enough to consume margin
  return position.entryPrice + buffer / mult;
}

export function computePortfolioRisk(
  positions: PaperPosition[],
  tickers: Map<string, MarketTicker>,
  account: AccountSummary,
): PortfolioRiskSnapshot {
  let netDelta = 0;
  let netGamma = 0;
  let netTheta = 0;
  let netVega = 0;
  let totalMaintenanceMargin = 0;
  let longDeltaExposureUsd = 0;
  let shortDeltaExposureUsd = 0;
  const warnings: RiskWarning[] = [];

  for (const pos of positions) {
    if (pos.status !== 'open' || pos.quantity <= 0) continue;
    const ticker = tickers.get(pos.symbol);
    const valPrice = getValuationPrice(ticker, pos.entryPrice);
    const mult = pos.quantity * pos.contractValue;
    const sign = pos.side === 'long' ? 1 : -1;

    const spotRef =
      ticker?.indexPrice && ticker.indexPrice > 0
        ? ticker.indexPrice
        : valPrice;

    if (pos.instrumentType === 'perpetual_futures') {
      const posDelta = sign * mult;
      netDelta += posDelta;
      const usdDelta = posDelta * spotRef;
      if (usdDelta >= 0) longDeltaExposureUsd += usdDelta;
      else shortDeltaExposureUsd += Math.abs(usdDelta);

      const mmRate = getMaintenanceMarginRate(ticker, pos.leverage);
      totalMaintenanceMargin += calculateNotional(valPrice, pos.quantity, pos.contractValue) * mmRate;
    } else {
      const g = ticker?.greeks;
      const d = (g?.delta ?? (pos.instrumentType === 'call_options' ? 0.5 : -0.5)) * sign * mult;
      netDelta += d;
      netGamma += (g?.gamma ?? 0) * sign * mult;
      netTheta += (g?.theta ?? 0) * sign * mult;
      netVega += (g?.vega ?? 0) * sign * mult;

      const usdDelta = d * spotRef;
      if (usdDelta >= 0) longDeltaExposureUsd += usdDelta;
      else shortDeltaExposureUsd += Math.abs(usdDelta);

      if (pos.side === 'short') {
        totalMaintenanceMargin += pos.marginUsed * 0.5;
      }
    }

    // Liquidation proximity warning
    const liq = estimateLiquidationPrice(pos, ticker, account.availableBalance);
    if (liq && valPrice > 0) {
      const distPct = Math.abs(valPrice - liq) / valPrice * 100;
      if (distPct < 3) {
        warnings.push({
          id: `liq_${pos.id}`,
          severity: 'critical',
          title: `Liquidation risk on ${pos.symbol}`,
          detail: `Mark price is ${distPct.toFixed(2)}% from estimated liquidation ($${liq.toFixed(2)}).`,
        });
      } else if (distPct < 8) {
        warnings.push({
          id: `liq_warn_${pos.id}`,
          severity: 'warning',
          title: `Elevated margin risk on ${pos.symbol}`,
          detail: `Distance to estimated liquidation is ${distPct.toFixed(2)}%.`,
        });
      }
    }

    // Approaching SL warning
    if (pos.stopLoss && valPrice > 0) {
      const slDistPct = Math.abs(valPrice - pos.stopLoss) / valPrice * 100;
      if (slDistPct < 1.5) {
        warnings.push({
          id: `sl_${pos.id}`,
          severity: 'warning',
          title: `${pos.symbol} near Stop Loss`,
          detail: `Price is ${slDistPct.toFixed(2)}% from SL trigger ($${pos.stopLoss.toFixed(2)}).`,
        });
      }
    }

    // Big loss check
    const uPnl = calculateUnrealizedPnl(pos, valPrice);
    if (pos.marginUsed > 0 && uPnl / pos.marginUsed < -0.5) {
      warnings.push({
        id: `pnl_${pos.id}`,
        severity: 'warning',
        title: `Large drawdown on ${pos.symbol}`,
        detail: `Unrealized loss exceeds 50% of allocated margin.`,
      });
    }
  }

  // Hedge ratio: how well opposing delta exposure offsets gross delta exposure
  const maxSide = Math.max(longDeltaExposureUsd, shortDeltaExposureUsd);
  const minSide = Math.min(longDeltaExposureUsd, shortDeltaExposureUsd);
  const hedgeRatioPct = maxSide > 0 ? (minSide / maxSide) * 100 : 0;

  if (account.marginUtilizationPct >= 80) {
    warnings.unshift({
      id: 'margin_crit',
      severity: 'critical',
      title: 'Critical margin utilization',
      detail: `Using ${account.marginUtilizationPct.toFixed(1)}% of total equity as margin. Reduce exposure or add buffer.`,
    });
  } else if (account.marginUtilizationPct >= 60) {
    warnings.unshift({
      id: 'margin_warn',
      severity: 'warning',
      title: 'High margin utilization',
      detail: `Margin utilization at ${account.marginUtilizationPct.toFixed(1)}%.`,
    });
  }

  if (longDeltaExposureUsd > 5000 && hedgeRatioPct < 15 && positions.length > 1) {
    warnings.push({
      id: 'hedge_imbalance',
      severity: 'info',
      title: 'Directional hedge imbalance',
      detail: `Multi-position book is only ${hedgeRatioPct.toFixed(1)}% delta-hedged.`,
    });
  }

  return {
    netDelta,
    netGamma,
    netTheta,
    netVega,
    totalMaintenanceMargin,
    hedgeRatioPct,
    warnings,
  };
}
