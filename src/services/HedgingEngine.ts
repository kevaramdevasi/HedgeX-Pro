import type { MarketTicker, PaperPosition } from '../types/trading.ts';
import { calculateNotional, calculateUnrealizedPnl, getValuationPrice } from './PnLEngine.ts';
import { blackScholesPrice } from './OptionsStrategyEngine.ts';
import { yearsToExpiry } from '../utils/format.ts';

export interface HedgePreset {
  id: string;
  name: string;
  description: string;
  legs: Array<{
    kind: 'futures' | 'call' | 'put';
    underlying: string;
    side: 'buy' | 'sell';
    quantityRatio: number;
    strikeHint?: 'atm' | 'otm_up' | 'otm_down';
  }>;
}

export const HEDGE_PRESETS: HedgePreset[] = [
  {
    id: 'protective_put_btc',
    name: 'BTC Protective Put',
    description: 'Long BTC Perpetual hedged with Long BTC Put for downside floor.',
    legs: [
      { kind: 'futures', underlying: 'BTC', side: 'buy', quantityRatio: 10 },
      { kind: 'put', underlying: 'BTC', side: 'buy', quantityRatio: 10, strikeHint: 'otm_down' },
    ],
  },
  {
    id: 'covered_call_btc',
    name: 'BTC Covered Call',
    description: 'Long BTC Perpetual paired with Short OTM Call to earn yield.',
    legs: [
      { kind: 'futures', underlying: 'BTC', side: 'buy', quantityRatio: 10 },
      { kind: 'call', underlying: 'BTC', side: 'sell', quantityRatio: 10, strikeHint: 'otm_up' },
    ],
  },
  {
    id: 'short_hedge_call_btc',
    name: 'BTC Short + Call Hedge',
    description: 'Short BTC Perpetual protected against upside squeezes with Long Call.',
    legs: [
      { kind: 'futures', underlying: 'BTC', side: 'sell', quantityRatio: 10 },
      { kind: 'call', underlying: 'BTC', side: 'buy', quantityRatio: 10, strikeHint: 'otm_up' },
    ],
  },
  {
    id: 'eth_short_put_hedge',
    name: 'ETH Long + Put Write',
    description: 'Long ETH Perpetual combined with Short OTM Put to lower basis.',
    legs: [
      { kind: 'futures', underlying: 'ETH', side: 'buy', quantityRatio: 5 },
      { kind: 'put', underlying: 'ETH', side: 'sell', quantityRatio: 5, strikeHint: 'otm_down' },
    ],
  },
  {
    id: 'btc_eth_pair',
    name: 'BTC Long / ETH Short Pair',
    description: 'Cross-asset relative strength hedge between BTC and ETH perpetuals.',
    legs: [
      { kind: 'futures', underlying: 'BTC', side: 'buy', quantityRatio: 10 },
      { kind: 'futures', underlying: 'ETH', side: 'sell', quantityRatio: 30 },
    ],
  },
  {
    id: 'gold_put_hedge',
    name: 'GOLD Protective Put',
    description: 'Long XAUT (Gold) Perpetual hedged with Gold Put option (if available).',
    legs: [
      { kind: 'futures', underlying: 'XAUT', side: 'buy', quantityRatio: 50 },
      { kind: 'put', underlying: 'XAUT', side: 'buy', quantityRatio: 50, strikeHint: 'otm_down' },
    ],
  },
  {
    id: 'btc_gold_macro_hedge',
    name: 'BTC + GOLD Hedge',
    description: 'Cross-asset hedge combining digital BTC exposure with precious metal Gold.',
    legs: [
      { kind: 'futures', underlying: 'BTC', side: 'buy', quantityRatio: 10 },
      { kind: 'futures', underlying: 'XAUT', side: 'sell', quantityRatio: 120 },
    ],
  },
];

export interface CombinedHedgeMetrics {
  futuresPnl: number;
  optionsPnl: number;
  combinedUnrealizedPnl: number;
  combinedRealizedPnl: number;
  netPortfolioPnl: number;
  netDelta: number;
  netGamma: number;
  netTheta: number;
  netVega: number;
  totalExposure: number;
  totalMarginUsed: number;
  hedgeRatioPct: number;
  scenarioCurve: Array<{
    movePct: number;
    futuresPnl: number;
    optionsPnl: number;
    combinedPnl: number;
  }>;
}

/**
 * Evaluates a set of positions (Futures + Options, multi-asset) using EACH leg's own
 * live market price, multiplier, direction, and Greeks.
 */
export function computeCombinedHedgeMetrics(
  positions: PaperPosition[],
  tickers: Map<string, MarketTicker>,
): CombinedHedgeMetrics {
  let futuresPnl = 0;
  let optionsPnl = 0;
  let combinedRealizedPnl = 0;
  let netDelta = 0;
  let netGamma = 0;
  let netTheta = 0;
  let netVega = 0;
  let totalExposure = 0;
  let totalMarginUsed = 0;
  let longDeltaUsd = 0;
  let shortDeltaUsd = 0;

  const openPositions = positions.filter((p) => p.status === 'open' && p.quantity > 0);
  for (const p of positions) {
    combinedRealizedPnl += p.realizedPnl;
  }

  for (const pos of openPositions) {
    const ticker = tickers.get(pos.symbol);
    const valPrice = getValuationPrice(ticker, pos.entryPrice);
    const uPnl = calculateUnrealizedPnl(pos, valPrice);
    const sign = pos.side === 'long' ? 1 : -1;
    const mult = pos.quantity * pos.contractValue;
    const spotRef = ticker?.indexPrice && ticker.indexPrice > 0 ? ticker.indexPrice : valPrice;

    totalMarginUsed += pos.marginUsed;
    totalExposure += calculateNotional(valPrice, pos.quantity, pos.contractValue);

    if (pos.instrumentType === 'perpetual_futures') {
      futuresPnl += uPnl;
      const d = sign * mult;
      netDelta += d;
      const dUsd = d * spotRef;
      if (dUsd >= 0) longDeltaUsd += dUsd;
      else shortDeltaUsd += Math.abs(dUsd);
    } else {
      optionsPnl += uPnl;
      const g = ticker?.greeks;
      const optDelta = (g?.delta ?? (pos.instrumentType === 'call_options' ? 0.5 : -0.5)) * sign * mult;
      netDelta += optDelta;
      netGamma += (g?.gamma ?? 0) * sign * mult;
      netTheta += (g?.theta ?? 0) * sign * mult;
      netVega += (g?.vega ?? 0) * sign * mult;
      const dUsd = optDelta * spotRef;
      if (dUsd >= 0) longDeltaUsd += dUsd;
      else shortDeltaUsd += Math.abs(dUsd);
    }
  }

  const maxSide = Math.max(longDeltaUsd, shortDeltaUsd);
  const minSide = Math.min(longDeltaUsd, shortDeltaUsd);
  const hedgeRatioPct = maxSide > 0 ? (minSide / maxSide) * 100 : 0;

  // Multi-asset shocked P&L scenario curve (-25% to +25% parallel market move)
  const scenarioCurve: CombinedHedgeMetrics['scenarioCurve'] = [];
  for (let movePct = -25; movePct <= 25; movePct += 2.5) {
    const shock = 1 + movePct / 100;
    let fPnl = 0;
    let oPnl = 0;
    for (const pos of openPositions) {
      const ticker = tickers.get(pos.symbol);
      const valPrice = getValuationPrice(ticker, pos.entryPrice);
      const spotRef = ticker?.indexPrice && ticker.indexPrice > 0 ? ticker.indexPrice : valPrice;
      const mult = pos.quantity * pos.contractValue;
      const sign = pos.side === 'long' ? 1 : -1;

      if (pos.instrumentType === 'perpetual_futures') {
        const shockedPrice = valPrice * shock;
        fPnl += sign * (shockedPrice - pos.entryPrice) * mult;
      } else {
        const shockedSpot = Math.max(0.01, spotRef * shock);
        const strike = pos.strike ?? spotRef;
        const iv = ticker?.ivMark && ticker.ivMark > 0.05 ? ticker.ivMark : 0.55;
        const T = yearsToExpiry(ticker?.expiryIso);
        const type = pos.instrumentType === 'call_options' ? 'call' : 'put';
        const theo = blackScholesPrice(type, shockedSpot, strike, T, 0, iv);
        oPnl += sign * (theo - pos.entryPrice) * mult;
      }
    }
    scenarioCurve.push({
      movePct,
      futuresPnl: Number(fPnl.toFixed(2)),
      optionsPnl: Number(oPnl.toFixed(2)),
      combinedPnl: Number((fPnl + oPnl).toFixed(2)),
    });
  }

  const combinedUnrealizedPnl = futuresPnl + optionsPnl;
  return {
    futuresPnl,
    optionsPnl,
    combinedUnrealizedPnl,
    combinedRealizedPnl,
    netPortfolioPnl: combinedUnrealizedPnl + combinedRealizedPnl,
    netDelta,
    netGamma,
    netTheta,
    netVega,
    totalExposure,
    totalMarginUsed,
    hedgeRatioPct,
    scenarioCurve,
  };
}
