import type { Greeks, MarketTicker, StrategyLeg } from '../types/trading.ts';
import { yearsToExpiry } from '../utils/format.ts';

// Standard normal PDF & CDF approximations (Abramowitz & Stegun 26.2.17)
function normPdf(x: number): number {
  return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
}

function normCdf(x: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989423 * Math.exp((-x * x) / 2);
  const p =
    d *
    t *
    (0.3193815 +
      t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - p : p;
}

export function blackScholesPrice(
  type: 'call' | 'put',
  spot: number,
  strike: number,
  timeYears: number,
  rate: number,
  sigma: number,
): number {
  if (timeYears <= 0 || sigma <= 0 || spot <= 0 || strike <= 0) {
    return type === 'call' ? Math.max(0, spot - strike) : Math.max(0, strike - spot);
  }
  const sqrtT = Math.sqrt(timeYears);
  const d1 = (Math.log(spot / strike) + (rate + 0.5 * sigma * sigma) * timeYears) / (sigma * sqrtT);
  const d2 = d1 - sigma * sqrtT;
  if (type === 'call') {
    return spot * normCdf(d1) - strike * Math.exp(-rate * timeYears) * normCdf(d2);
  }
  return strike * Math.exp(-rate * timeYears) * normCdf(-d2) - spot * normCdf(-d1);
}

/**
 * Documented Black-Scholes Greeks estimator.
 * Used ONLY when Delta Exchange does not supply live Greeks on a contract;
 * always flagged with isEstimated: true so the UI clearly distinguishes estimates.
 */
export function computeBlackScholesGreeks(
  type: 'call' | 'put',
  spot: number,
  strike: number,
  timeYears: number,
  rate: number,
  sigma: number,
): Greeks {
  const T = Math.max(timeYears, 1 / (365.25 * 24));
  const v = Math.max(sigma, 0.05);
  const sqrtT = Math.sqrt(T);
  const d1 = (Math.log(spot / strike) + (rate + 0.5 * v * v) * T) / (v * sqrtT);
  const d2 = d1 - v * sqrtT;
  const pdf = normPdf(d1);

  const delta = type === 'call' ? normCdf(d1) : normCdf(d1) - 1;
  const gamma = pdf / (spot * v * sqrtT);
  const thetaAnnual =
    type === 'call'
      ? -(spot * pdf * v) / (2 * sqrtT) - rate * strike * Math.exp(-rate * T) * normCdf(d2)
      : -(spot * pdf * v) / (2 * sqrtT) + rate * strike * Math.exp(-rate * T) * normCdf(-d2);
  const theta = thetaAnnual / 365;
  // Vega per 1% IV change
  const vega = (spot * pdf * sqrtT) / 100;

  return {
    delta: Number.isFinite(delta) ? delta : 0,
    gamma: Number.isFinite(gamma) ? gamma : 0,
    theta: Number.isFinite(theta) ? theta : 0,
    vega: Number.isFinite(vega) ? vega : 0,
    isEstimated: true,
  };
}

export type StrategyCategory = 'basic' | 'spreads' | 'combinations' | 'advanced';

export interface StrategyTemplate {
  id: string;
  name: string;
  category: StrategyCategory;
  description: string;
  outlook: string;
  legsSpec: Array<{
    side: 'buy' | 'sell';
    optionType: 'call' | 'put';
    strikeOffset: number; // steps from ATM strike index
    expiryOffset?: number; // 0 = selected expiry, 1 = next available expiry
    ratio: number;
  }>;
}

export const STRATEGY_TEMPLATES: StrategyTemplate[] = [
  // Basic
  {
    id: 'long_call',
    name: 'Long Call',
    category: 'basic',
    description: 'Unlimited upside with loss capped at premium paid.',
    outlook: 'Bullish',
    legsSpec: [{ side: 'buy', optionType: 'call', strikeOffset: 0, ratio: 1 }],
  },
  {
    id: 'long_put',
    name: 'Long Put',
    category: 'basic',
    description: 'Downside protection or directional bearish bet with capped risk.',
    outlook: 'Bearish',
    legsSpec: [{ side: 'buy', optionType: 'put', strikeOffset: 0, ratio: 1 }],
  },
  {
    id: 'short_call',
    name: 'Short Call',
    category: 'basic',
    description: 'Collect premium when expecting price to stay below strike.',
    outlook: 'Neutral / Bearish',
    legsSpec: [{ side: 'sell', optionType: 'call', strikeOffset: 1, ratio: 1 }],
  },
  {
    id: 'short_put',
    name: 'Short Put',
    category: 'basic',
    description: 'Collect premium expecting support to hold above strike.',
    outlook: 'Neutral / Bullish',
    legsSpec: [{ side: 'sell', optionType: 'put', strikeOffset: -1, ratio: 1 }],
  },
  // Spreads
  {
    id: 'bull_call_spread',
    name: 'Bull Call Spread',
    category: 'spreads',
    description: 'Buy lower-strike call, sell higher-strike call to lower debit.',
    outlook: 'Moderately Bullish',
    legsSpec: [
      { side: 'buy', optionType: 'call', strikeOffset: 0, ratio: 1 },
      { side: 'sell', optionType: 'call', strikeOffset: 2, ratio: 1 },
    ],
  },
  {
    id: 'bear_call_spread',
    name: 'Bear Call Spread',
    category: 'spreads',
    description: 'Sell lower-strike call, buy higher-strike call for net credit.',
    outlook: 'Moderately Bearish',
    legsSpec: [
      { side: 'sell', optionType: 'call', strikeOffset: 1, ratio: 1 },
      { side: 'buy', optionType: 'call', strikeOffset: 3, ratio: 1 },
    ],
  },
  {
    id: 'bull_put_spread',
    name: 'Bull Put Spread',
    category: 'spreads',
    description: 'Sell higher-strike put, buy lower-strike put for defined-risk credit.',
    outlook: 'Moderately Bullish',
    legsSpec: [
      { side: 'sell', optionType: 'put', strikeOffset: -1, ratio: 1 },
      { side: 'buy', optionType: 'put', strikeOffset: -3, ratio: 1 },
    ],
  },
  {
    id: 'bear_put_spread',
    name: 'Bear Put Spread',
    category: 'spreads',
    description: 'Buy higher-strike put, sell lower-strike put for capped-risk downside.',
    outlook: 'Moderately Bearish',
    legsSpec: [
      { side: 'buy', optionType: 'put', strikeOffset: 0, ratio: 1 },
      { side: 'sell', optionType: 'put', strikeOffset: -2, ratio: 1 },
    ],
  },
  // Combinations
  {
    id: 'long_straddle',
    name: 'Long Straddle',
    category: 'combinations',
    description: 'Buy ATM call and ATM put to profit from large volatility expansion.',
    outlook: 'High Volatility',
    legsSpec: [
      { side: 'buy', optionType: 'call', strikeOffset: 0, ratio: 1 },
      { side: 'buy', optionType: 'put', strikeOffset: 0, ratio: 1 },
    ],
  },
  {
    id: 'short_straddle',
    name: 'Short Straddle',
    category: 'combinations',
    description: 'Sell ATM call and ATM put to harvest theta in a tight range.',
    outlook: 'Low Volatility',
    legsSpec: [
      { side: 'sell', optionType: 'call', strikeOffset: 0, ratio: 1 },
      { side: 'sell', optionType: 'put', strikeOffset: 0, ratio: 1 },
    ],
  },
  {
    id: 'long_strangle',
    name: 'Long Strangle',
    category: 'combinations',
    description: 'Buy OTM call and OTM put for cheaper breakout volatility exposure.',
    outlook: 'High Volatility',
    legsSpec: [
      { side: 'buy', optionType: 'call', strikeOffset: 2, ratio: 1 },
      { side: 'buy', optionType: 'put', strikeOffset: -2, ratio: 1 },
    ],
  },
  {
    id: 'short_strangle',
    name: 'Short Strangle',
    category: 'combinations',
    description: 'Sell OTM call and OTM put for wider range premium collection.',
    outlook: 'Range-Bound',
    legsSpec: [
      { side: 'sell', optionType: 'call', strikeOffset: 2, ratio: 1 },
      { side: 'sell', optionType: 'put', strikeOffset: -2, ratio: 1 },
    ],
  },
  // Advanced
  {
    id: 'iron_condor',
    name: 'Iron Condor',
    category: 'advanced',
    description: 'Defined-risk short strangle hedged with protective outer wings.',
    outlook: 'Range-Bound',
    legsSpec: [
      { side: 'buy', optionType: 'put', strikeOffset: -4, ratio: 1 },
      { side: 'sell', optionType: 'put', strikeOffset: -2, ratio: 1 },
      { side: 'sell', optionType: 'call', strikeOffset: 2, ratio: 1 },
      { side: 'buy', optionType: 'call', strikeOffset: 4, ratio: 1 },
    ],
  },
  {
    id: 'iron_butterfly',
    name: 'Iron Butterfly',
    category: 'advanced',
    description: 'Sell ATM straddle with protective OTM call and put wings.',
    outlook: 'Low Volatility Pin',
    legsSpec: [
      { side: 'buy', optionType: 'put', strikeOffset: -2, ratio: 1 },
      { side: 'sell', optionType: 'put', strikeOffset: 0, ratio: 1 },
      { side: 'sell', optionType: 'call', strikeOffset: 0, ratio: 1 },
      { side: 'buy', optionType: 'call', strikeOffset: 2, ratio: 1 },
    ],
  },
  {
    id: 'call_ratio_spread',
    name: 'Call Ratio Spread',
    category: 'advanced',
    description: 'Buy 1 ATM call, sell 2 higher-strike calls.',
    outlook: 'Slightly Bullish',
    legsSpec: [
      { side: 'buy', optionType: 'call', strikeOffset: 0, ratio: 1 },
      { side: 'sell', optionType: 'call', strikeOffset: 2, ratio: 2 },
    ],
  },
  {
    id: 'put_ratio_spread',
    name: 'Put Ratio Spread',
    category: 'advanced',
    description: 'Buy 1 ATM put, sell 2 lower-strike puts.',
    outlook: 'Slightly Bearish',
    legsSpec: [
      { side: 'buy', optionType: 'put', strikeOffset: 0, ratio: 1 },
      { side: 'sell', optionType: 'put', strikeOffset: -2, ratio: 2 },
    ],
  },
  {
    id: 'call_calendar_spread',
    name: 'Call Calendar Spread',
    category: 'advanced',
    description: 'Sell near-term ATM call, buy longer-dated ATM call.',
    outlook: 'Neutral / Vol Rise',
    legsSpec: [
      { side: 'sell', optionType: 'call', strikeOffset: 0, expiryOffset: 0, ratio: 1 },
      { side: 'buy', optionType: 'call', strikeOffset: 0, expiryOffset: 1, ratio: 1 },
    ],
  },
  {
    id: 'put_calendar_spread',
    name: 'Put Calendar Spread',
    category: 'advanced',
    description: 'Sell near-term ATM put, buy longer-dated ATM put.',
    outlook: 'Neutral / Vol Rise',
    legsSpec: [
      { side: 'sell', optionType: 'put', strikeOffset: 0, expiryOffset: 0, ratio: 1 },
      { side: 'buy', optionType: 'put', strikeOffset: 0, expiryOffset: 1, ratio: 1 },
    ],
  },
  {
    id: 'call_diagonal_spread',
    name: 'Call Diagonal Spread',
    category: 'advanced',
    description: 'Sell near-term OTM call, buy longer-dated ATM call.',
    outlook: 'Moderately Bullish',
    legsSpec: [
      { side: 'sell', optionType: 'call', strikeOffset: 2, expiryOffset: 0, ratio: 1 },
      { side: 'buy', optionType: 'call', strikeOffset: 0, expiryOffset: 1, ratio: 1 },
    ],
  },
  {
    id: 'put_diagonal_spread',
    name: 'Put Diagonal Spread',
    category: 'advanced',
    description: 'Sell near-term OTM put, buy longer-dated ATM put.',
    outlook: 'Moderately Bearish',
    legsSpec: [
      { side: 'sell', optionType: 'put', strikeOffset: -2, expiryOffset: 0, ratio: 1 },
      { side: 'buy', optionType: 'put', strikeOffset: 0, expiryOffset: 1, ratio: 1 },
    ],
  },
];

export interface PayoffPoint {
  price: number;
  expiryPnl: number;
  currentPnl: number;
}

export interface StrategyAnalysis {
  netPremium: number; // positive = net credit, negative = net debit
  maxProfit: number | 'Unlimited';
  maxLoss: number | 'Unlimited';
  breakevens: number[];
  netDelta: number;
  netGamma: number;
  netTheta: number;
  netVega: number;
  totalMarginRequired: number;
  estimatedFees: number;
  payoffCurve: PayoffPoint[];
  hasEstimatedGreeks: boolean;
}

export function buildLegsFromTemplate(
  template: StrategyTemplate,
  chain: MarketTicker[],
  expiries: string[],
  selectedExpiry: string,
  spotPrice: number,
  baseQty: number,
): StrategyLeg[] {
  if (chain.length === 0 || expiries.length === 0) return [];
  const expIdx = Math.max(0, expiries.indexOf(selectedExpiry));

  const legs: StrategyLeg[] = [];
  for (const spec of template.legsSpec) {
    const targetExp = expiries[Math.min(expiries.length - 1, expIdx + (spec.expiryOffset ?? 0))];
    const contractType = spec.optionType === 'call' ? 'call_options' : 'put_options';
    const matching = chain
      .filter((c) => c.expiryCode === targetExp && c.contractType === contractType && c.strike !== undefined)
      .sort((a, b) => (a.strike ?? 0) - (b.strike ?? 0));

    if (matching.length === 0) continue;

    // Find ATM index
    let atmIdx = 0;
    let minDiff = Infinity;
    for (let i = 0; i < matching.length; i++) {
      const diff = Math.abs((matching[i].strike ?? 0) - spotPrice);
      if (diff < minDiff) {
        minDiff = diff;
        atmIdx = i;
      }
    }

    const idx = Math.max(0, Math.min(matching.length - 1, atmIdx + spec.strikeOffset));
    const opt = matching[idx];
    const entryPrice =
      spec.side === 'buy'
        ? opt.bestAsk ?? opt.markPrice ?? opt.ltp ?? 0
        : opt.bestBid ?? opt.markPrice ?? opt.ltp ?? 0;

    legs.push({
      id: `leg_${Date.now().toString(36)}_${legs.length}_${Math.random().toString(36).slice(2, 6)}`,
      side: spec.side,
      optionType: spec.optionType,
      symbol: opt.symbol,
      strike: opt.strike ?? 0,
      expiryCode: opt.expiryCode ?? targetExp,
      expiryLabel: opt.expiryLabel ?? targetExp,
      quantity: Math.max(1, baseQty * spec.ratio),
      entryPrice: entryPrice > 0 ? entryPrice : opt.markPrice ?? 0,
      contractValue: opt.contractValue,
      iv: opt.ivMark ?? 0.55,
      greeks: opt.greeks ?? { delta: 0, gamma: 0, theta: 0, vega: 0, isEstimated: true },
    });
  }
  return legs;
}

export function analyzeStrategy(
  legs: StrategyLeg[],
  spotPrice: number,
  feeRate = 0.0005,
): StrategyAnalysis {
  if (legs.length === 0 || spotPrice <= 0) {
    return {
      netPremium: 0,
      maxProfit: 0,
      maxLoss: 0,
      breakevens: [],
      netDelta: 0,
      netGamma: 0,
      netTheta: 0,
      netVega: 0,
      totalMarginRequired: 0,
      estimatedFees: 0,
      payoffCurve: [],
      hasEstimatedGreeks: false,
    };
  }

  let netPremium = 0;
  let netDelta = 0;
  let netGamma = 0;
  let netTheta = 0;
  let netVega = 0;
  let totalMarginRequired = 0;
  let estimatedFees = 0;
  let hasEstimatedGreeks = false;

  let shortCallUnits = 0;
  let longCallUnits = 0;
  let shortPutUnits = 0;
  let longPutUnits = 0;

  for (const leg of legs) {
    const sign = leg.side === 'buy' ? 1 : -1;
    const mult = leg.quantity * leg.contractValue;
    // Buying pays premium (-), selling receives premium (+)
    netPremium += -sign * leg.entryPrice * mult;

    if (leg.greeks?.isEstimated) hasEstimatedGreeks = true;
    netDelta += sign * (leg.greeks?.delta ?? 0) * mult;
    netGamma += sign * (leg.greeks?.gamma ?? 0) * mult;
    netTheta += sign * (leg.greeks?.theta ?? 0) * mult;
    netVega += sign * (leg.greeks?.vega ?? 0) * mult;

    const notionalPrem = leg.entryPrice * mult;
    estimatedFees += Math.min(notionalPrem * feeRate, notionalPrem * 0.1);

    if (leg.side === 'buy') {
      totalMarginRequired += notionalPrem;
    } else {
      // Short option margin requirement: 15% of underlying spot notional + premium received (simplified realistic estimate)
      const shortMargin = Math.max(spotPrice * mult * 0.12, notionalPrem * 2) + notionalPrem * 0.1;
      totalMarginRequired += shortMargin;
    }

    if (leg.optionType === 'call') {
      if (leg.side === 'buy') longCallUnits += mult;
      else shortCallUnits += mult;
    } else {
      if (leg.side === 'buy') longPutUnits += mult;
      else shortPutUnits += mult;
    }
  }

  // Generate payoff price grid around spot & strikes
  const strikes = legs.map((l) => l.strike).filter((s) => s > 0);
  const minRef = Math.min(spotPrice, ...strikes);
  const maxRef = Math.max(spotPrice, ...strikes);
  const span = Math.max(maxRef - minRef, spotPrice * 0.28);
  const low = Math.max(0.01, minRef - span * 0.55);
  const high = maxRef + span * 0.55;
  const steps = 100;

  const nearestExpDays = Math.min(
    ...legs.map((l) => {
      const m = l.expiryCode.match(/^(\d{2})(\d{2})(\d{2})$/);
      if (!m) return 7;
      return Math.max(0.1, yearsToExpiry(`20${m[3]}-${m[2]}-${m[1]}`) * 365);
    }),
  );

  const payoffCurve: PayoffPoint[] = [];
  let minPnl = Infinity;
  let maxPnl = -Infinity;

  for (let i = 0; i <= steps; i++) {
    const price = low + ((high - low) * i) / steps;
    let expiryPnl = 0;
    let currentPnl = 0;

    for (const leg of legs) {
      const sign = leg.side === 'buy' ? 1 : -1;
      const mult = leg.quantity * leg.contractValue;
      const intrinsic =
        leg.optionType === 'call' ? Math.max(0, price - leg.strike) : Math.max(0, leg.strike - price);
      expiryPnl += sign * (intrinsic - leg.entryPrice) * mult;

      const m = leg.expiryCode.match(/^(\d{2})(\d{2})(\d{2})$/);
      const totalDays = m ? Math.max(0.1, yearsToExpiry(`20${m[3]}-${m[2]}-${m[1]}`) * 365) : 7;
      // Time remaining at nearest expiry simulation (T+0 curve uses remaining duration / 2 for intuitive visual)
      const simT = Math.max(0.01 / 365, (totalDays - nearestExpDays * 0.35) / 365);
      const theo = blackScholesPrice(
        leg.optionType,
        price,
        leg.strike,
        simT,
        0,
        Math.max(0.1, leg.iv || 0.55),
      );
      currentPnl += sign * (theo - leg.entryPrice) * mult;
    }

    if (expiryPnl < minPnl) minPnl = expiryPnl;
    if (expiryPnl > maxPnl) maxPnl = expiryPnl;

    payoffCurve.push({
      price: Number(price.toFixed(price >= 1000 ? 0 : 2)),
      expiryPnl: Number(expiryPnl.toFixed(2)),
      currentPnl: Number(currentPnl.toFixed(2)),
    });
  }

  // Detect breakevens via zero-crossings
  const breakevens: number[] = [];
  for (let i = 1; i < payoffCurve.length; i++) {
    const a = payoffCurve[i - 1];
    const b = payoffCurve[i];
    if ((a.expiryPnl < 0 && b.expiryPnl >= 0) || (a.expiryPnl > 0 && b.expiryPnl <= 0)) {
      const ratio = Math.abs(a.expiryPnl) / (Math.abs(a.expiryPnl) + Math.abs(b.expiryPnl) || 1);
      const be = a.price + (b.price - a.price) * ratio;
      breakevens.push(Number(be.toFixed(be >= 100 ? 0 : 2)));
    }
  }

  const unlimitedProfit = longCallUnits > shortCallUnits + 1e-9;
  const unlimitedLoss = shortCallUnits > longCallUnits + 1e-9;

  return {
    netPremium,
    maxProfit: unlimitedProfit ? 'Unlimited' : maxPnl,
    maxLoss: unlimitedLoss ? 'Unlimited' : minPnl,
    breakevens,
    netDelta,
    netGamma,
    netTheta,
    netVega,
    totalMarginRequired,
    estimatedFees,
    payoffCurve,
    hasEstimatedGreeks,
  };
}
