import type {
  HedgePortfolio,
  MarketTicker,
  OrderRequest,
  PaperOrder,
  PaperPosition,
  PaperTrade,
  StrategyLeg,
  TradeAction,
  UserAccount,
} from '../types/trading.ts';
import { generateId } from '../utils/format.ts';
import { commitExecutionBatch } from './FirestoreService.ts';
import { MarketDataService } from './MarketDataService.ts';
import {
  calculateTradingFee,
  calculateUnrealizedPnl,
  getExecutablePrice,
  getTriggerPrice,
  getValuationPrice,
} from './PnLEngine.ts';
import { calculateAccountSummary } from './PortfolioManager.ts';
import { calculateInitialMargin, estimateLiquidationPrice } from './RiskManagementEngine.ts';

export interface ExecutionResult {
  ok: boolean;
  message: string;
  position?: PaperPosition;
  order?: PaperOrder;
}

function tickerMapFromService(): Map<string, MarketTicker> {
  const m = new Map<string, MarketTicker>();
  for (const t of MarketDataService.getAllTickers()) {
    m.set(t.symbol, t);
  }
  return m;
}

/**
 * Core Paper Trading Execution Engine.
 * Enforces live Delta Exchange prices, bid/ask execution + configurable slippage,
 * realistic fees, margin checks, position averaging, partial closes, SL/TP/trailing stops,
 * and atomic multi-leg strategy commits.
 */
export async function executePaperOrder(
  account: UserAccount,
  currentPositions: PaperPosition[],
  req: OrderRequest,
): Promise<ExecutionResult> {
  const ticker = MarketDataService.getTicker(req.symbol);
  if (!ticker) {
    return { ok: false, message: `Instrument ${req.symbol} is currently unavailable.` };
  }
  if (!Number.isFinite(req.quantity) || req.quantity <= 0) {
    return { ok: false, message: 'Order quantity must be greater than zero.' };
  }

  const isOption = ticker.contractType === 'call_options' || ticker.contractType === 'put_options';
  const leverage = isOption ? 1 : Math.min(Math.max(1, req.leverage), ticker.maxLeverage);
  const tickers = tickerMapFromService();
  const summary = calculateAccountSummary(account, currentPositions, tickers);
  const spotRef = ticker.indexPrice ?? getValuationPrice(ticker);

  // Pending order handling (limit / stop_market / stop_limit)
  if (req.orderType !== 'market') {
    const refPrice =
      req.orderType === 'stop_market'
        ? req.stopPrice ?? getValuationPrice(ticker)
        : req.limitPrice ?? getValuationPrice(ticker);
    if (!refPrice || refPrice <= 0) {
      return { ok: false, message: 'Enter a valid limit/stop price.' };
    }
    const estMargin = calculateInitialMargin(
      ticker.contractType,
      req.side,
      refPrice,
      req.quantity,
      ticker.contractValue,
      leverage,
      spotRef,
    );
    const feeRate =
      req.orderType === 'limit' || req.orderType === 'stop_limit'
        ? ticker.makerFeeRate ?? account.makerFeeRate
        : ticker.takerFeeRate ?? account.takerFeeRate;
    const estFee = calculateTradingFee(refPrice, req.quantity, ticker.contractValue, feeRate, isOption);

    if (!req.reduceOnly && estMargin + estFee > summary.availableBalance) {
      return {
        ok: false,
        message: `Insufficient available balance ($${summary.availableBalance.toFixed(2)}) for order margin ($${(estMargin + estFee).toFixed(2)}).`,
      };
    }

    const now = new Date().toISOString();
    const order: PaperOrder = {
      id: generateId('ord'),
      ownerId: account.uid,
      symbol: ticker.symbol,
      underlying: ticker.underlying,
      instrumentType: ticker.contractType,
      side: req.side,
      orderType: req.orderType,
      status: 'pending',
      quantity: req.quantity,
      filledQuantity: 0,
      contractValue: ticker.contractValue,
      limitPrice: req.limitPrice,
      stopPrice: req.stopPrice,
      leverage,
      marginMode: req.marginMode,
      reduceOnly: Boolean(req.reduceOnly),
      estimatedMargin: estMargin,
      estimatedFee: estFee,
      triggerType: req.triggerType,
      hedgeId: req.hedgeId,
      strategyName: req.strategyName,
      createdAt: now,
      updatedAt: now,
    };

    await commitExecutionBatch(account.uid, { ordersToSet: [order] });
    return {
      ok: true,
      message: `${req.orderType.replace('_', ' ').toUpperCase()} ${req.side.toUpperCase()} ${req.quantity} ${ticker.symbol} placed.`,
      order,
    };
  }

  // Market order execution using real executable bid/ask + configured slippage
  let fillPrice = 0;
  try {
    fillPrice = getExecutablePrice(ticker, req.side, account.slippageBps);
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : 'No executable quote available.' };
  }

  const fee = calculateTradingFee(
    fillPrice,
    req.quantity,
    ticker.contractValue,
    ticker.takerFeeRate ?? account.takerFeeRate,
    isOption,
  );
  const newMargin = calculateInitialMargin(
    ticker.contractType,
    req.side,
    fillPrice,
    req.quantity,
    ticker.contractValue,
    leverage,
    spotRef,
  );

  // Check if user already has an open position on the same symbol & hedgeId to average into
  const desiredSide = req.side === 'buy' ? 'long' : 'short';
  const samePos = currentPositions.find(
    (p) =>
      p.status === 'open' &&
      p.symbol === ticker.symbol &&
      p.side === desiredSide &&
      (p.hedgeId ?? '') === (req.hedgeId ?? ''),
  );

  if (!req.reduceOnly && newMargin + fee > summary.availableBalance) {
    return {
      ok: false,
      message: `Insufficient margin. Required $${(newMargin + fee).toFixed(2)}, available $${summary.availableBalance.toFixed(2)}.`,
    };
  }

  const now = new Date().toISOString();
  const orderId = generateId('ord');
  let position: PaperPosition;
  let action: TradeAction = 'open';
  const positionsToSet: PaperPosition[] = [];
  const positionsToUpdate: Array<{ id: string; patch: Partial<PaperPosition> }> = [];

  if (samePos) {
    action = 'increase';
    const totalQty = samePos.quantity + req.quantity;
    const avgEntry = (samePos.entryPrice * samePos.quantity + fillPrice * req.quantity) / totalQty;
    const combinedMargin = samePos.marginUsed + newMargin;
    position = {
      ...samePos,
      quantity: totalQty,
      entryPrice: avgEntry,
      leverage,
      marginMode: req.marginMode,
      marginUsed: combinedMargin,
      feesPaid: samePos.feesPaid + fee,
      stopLoss: req.stopLoss ?? samePos.stopLoss,
      takeProfit: req.takeProfit ?? samePos.takeProfit,
      trailingStopPct: req.trailingStopPct ?? samePos.trailingStopPct,
      updatedAt: now,
    };
    positionsToUpdate.push({
      id: samePos.id,
      patch: {
        quantity: position.quantity,
        entryPrice: position.entryPrice,
        leverage: position.leverage,
        marginMode: position.marginMode,
        marginUsed: position.marginUsed,
        feesPaid: position.feesPaid,
        stopLoss: position.stopLoss,
        takeProfit: position.takeProfit,
        trailingStopPct: position.trailingStopPct,
      },
    });
  } else {
    position = {
      id: generateId('pos'),
      ownerId: account.uid,
      symbol: ticker.symbol,
      underlying: ticker.underlying,
      instrumentType: ticker.contractType,
      side: desiredSide,
      status: 'open',
      quantity: req.quantity,
      closedQuantity: 0,
      contractValue: ticker.contractValue,
      entryPrice: fillPrice,
      leverage,
      marginMode: req.marginMode,
      marginUsed: newMargin,
      realizedPnl: 0,
      feesPaid: fee,
      fundingPaid: 0,
      strike: ticker.strike,
      expiry: ticker.expiryLabel,
      stopLoss: req.stopLoss,
      takeProfit: req.takeProfit,
      trailingStopPct: req.trailingStopPct,
      trailingHighWater: fillPrice,
      triggerType: req.triggerType,
      hedgeId: req.hedgeId,
      strategyName: req.strategyName,
      openedAt: now,
      updatedAt: now,
    };
    positionsToSet.push(position);
  }

  const order: PaperOrder = {
    id: orderId,
    ownerId: account.uid,
    symbol: ticker.symbol,
    underlying: ticker.underlying,
    instrumentType: ticker.contractType,
    side: req.side,
    orderType: 'market',
    status: 'filled',
    quantity: req.quantity,
    filledQuantity: req.quantity,
    contractValue: ticker.contractValue,
    avgFillPrice: fillPrice,
    leverage,
    marginMode: req.marginMode,
    reduceOnly: Boolean(req.reduceOnly),
    estimatedMargin: newMargin,
    estimatedFee: fee,
    triggerType: req.triggerType,
    positionId: position.id,
    hedgeId: req.hedgeId,
    strategyName: req.strategyName,
    createdAt: now,
    updatedAt: now,
  };

  const trade: PaperTrade = {
    id: generateId('trd'),
    ownerId: account.uid,
    orderId,
    positionId: position.id,
    symbol: ticker.symbol,
    underlying: ticker.underlying,
    instrumentType: ticker.contractType,
    side: req.side,
    action,
    quantity: req.quantity,
    contractValue: ticker.contractValue,
    price: fillPrice,
    fee,
    realizedPnl: 0,
    hedgeId: req.hedgeId,
    strategyName: req.strategyName,
    executedAt: now,
  };

  const nextWallet = Math.max(0, account.walletBalance - fee);
  await commitExecutionBatch(account.uid, {
    accountPatch: {
      walletBalance: nextWallet,
      totalFeesPaid: account.totalFeesPaid + fee,
    },
    positionsToSet,
    positionsToUpdate,
    ordersToSet: [order],
    tradesToSet: [trade],
  });

  return {
    ok: true,
    message: `Filled ${req.side.toUpperCase()} ${req.quantity} ${ticker.symbol} @ $${fillPrice.toFixed(fillPrice >= 100 ? 2 : 4)}`,
    position,
    order,
  };
}

/**
 * Closes a fraction (e.g. 0.25, 0.5, 0.75, 1.0) of an open position.
 */
export async function closePositionFraction(
  account: UserAccount,
  position: PaperPosition,
  fraction: number,
  reason: TradeAction = 'close',
): Promise<ExecutionResult> {
  if (position.status !== 'open' || position.quantity <= 0) {
    return { ok: false, message: 'Position is already closed.' };
  }
  const ticker = MarketDataService.getTicker(position.symbol);
  if (!ticker) {
    return { ok: false, message: `Live price unavailable for ${position.symbol}.` };
  }

  const clampedFrac = Math.min(1, Math.max(0.01, fraction));
  const closeQty = clampedFrac >= 0.999 ? position.quantity : Number((position.quantity * clampedFrac).toFixed(4));
  if (closeQty <= 0) {
    return { ok: false, message: 'Close quantity too small.' };
  }

  const exitSide = position.side === 'long' ? 'sell' : 'buy';
  let exitPrice = 0;
  try {
    exitPrice = getExecutablePrice(ticker, exitSide, account.slippageBps);
  } catch {
    exitPrice = getValuationPrice(ticker, position.entryPrice);
  }
  if (exitPrice <= 0) {
    return { ok: false, message: `No valid exit quote for ${position.symbol}.` };
  }

  const isOption = position.instrumentType === 'call_options' || position.instrumentType === 'put_options';
  const fee = calculateTradingFee(
    exitPrice,
    closeQty,
    position.contractValue,
    ticker.takerFeeRate ?? account.takerFeeRate,
    isOption,
  );
  const pnl = calculateUnrealizedPnl(
    {
      side: position.side,
      entryPrice: position.entryPrice,
      quantity: closeQty,
      contractValue: position.contractValue,
    },
    exitPrice,
  );

  const remainQty = Math.max(0, position.quantity - closeQty);
  const isFullClose = remainQty <= 1e-6;
  const releasedMargin = isFullClose ? position.marginUsed : position.marginUsed * (closeQty / position.quantity);
  const now = new Date().toISOString();
  const orderId = generateId('ord');

  const order: PaperOrder = {
    id: orderId,
    ownerId: account.uid,
    symbol: position.symbol,
    underlying: position.underlying,
    instrumentType: position.instrumentType,
    side: exitSide,
    orderType: 'market',
    status: 'filled',
    quantity: closeQty,
    filledQuantity: closeQty,
    contractValue: position.contractValue,
    avgFillPrice: exitPrice,
    leverage: position.leverage,
    marginMode: position.marginMode,
    reduceOnly: true,
    estimatedMargin: 0,
    estimatedFee: fee,
    triggerType: position.triggerType,
    positionId: position.id,
    hedgeId: position.hedgeId,
    strategyName: position.strategyName,
    note: reason,
    createdAt: now,
    updatedAt: now,
  };

  const trade: PaperTrade = {
    id: generateId('trd'),
    ownerId: account.uid,
    orderId,
    positionId: position.id,
    symbol: position.symbol,
    underlying: position.underlying,
    instrumentType: position.instrumentType,
    side: exitSide,
    action: isFullClose ? reason : 'reduce',
    quantity: closeQty,
    contractValue: position.contractValue,
    price: exitPrice,
    fee,
    realizedPnl: pnl,
    hedgeId: position.hedgeId,
    strategyName: position.strategyName,
    executedAt: now,
  };

  const nextWallet = Math.max(0, account.walletBalance + pnl - fee);
  const nextRealized = account.realizedPnl + pnl;
  const nextPeak = Math.max(account.peakEquity, nextWallet);

  await commitExecutionBatch(account.uid, {
    accountPatch: {
      walletBalance: nextWallet,
      realizedPnl: nextRealized,
      totalFeesPaid: account.totalFeesPaid + fee,
      peakEquity: nextPeak,
    },
    positionsToUpdate: [
      {
        id: position.id,
        patch: {
          status: isFullClose ? 'closed' : 'open',
          quantity: isFullClose ? 0 : remainQty,
          closedQuantity: position.closedQuantity + closeQty,
          marginUsed: isFullClose ? 0 : Math.max(0, position.marginUsed - releasedMargin),
          realizedPnl: position.realizedPnl + pnl,
          feesPaid: position.feesPaid + fee,
          exitPrice: exitPrice,
          closeReason: isFullClose ? reason : position.closeReason,
          closedAt: isFullClose ? now : undefined,
        },
      },
    ],
    ordersToSet: [order],
    tradesToSet: [trade],
  });

  const sign = pnl >= 0 ? '+' : '';
  return {
    ok: true,
    message: `${isFullClose ? 'Closed' : `Closed ${Math.round(clampedFrac * 100)}%`} ${position.symbol} @ $${exitPrice.toFixed(2)} (${sign}$${pnl.toFixed(2)})`,
  };
}

/**
 * Atomic multi-leg Strategy Builder execution: creates all legs in ONE Firestore batch
 * tagged with a shared HedgePortfolio so P&L and closing can be managed together or individually.
 */
export async function executeMultiLegStrategy(
  account: UserAccount,
  currentPositions: PaperPosition[],
  strategyName: string,
  legs: StrategyLeg[],
  extraFuturesLegs: Array<{ symbol: string; side: 'buy' | 'sell'; quantity: number; leverage: number }> = [],
): Promise<ExecutionResult> {
  if (legs.length === 0 && extraFuturesLegs.length === 0) {
    return { ok: false, message: 'Add at least one leg to execute.' };
  }

  const tickers = tickerMapFromService();
  const summary = calculateAccountSummary(account, currentPositions, tickers);
  const now = new Date().toISOString();
  const hedgeId = generateId('hdg');

  const hedge: HedgePortfolio = {
    id: hedgeId,
    ownerId: account.uid,
    name: strategyName.slice(0, 100),
    description: `${legs.length} option leg(s)${extraFuturesLegs.length ? ` + ${extraFuturesLegs.length} futures leg(s)` : ''}`,
    status: 'active',
    createdAt: now,
    updatedAt: now,
  };

  let totalRequired = 0;
  let totalFees = 0;
  const positionsToSet: PaperPosition[] = [];
  const ordersToSet: PaperOrder[] = [];
  const tradesToSet: PaperTrade[] = [];

  for (const leg of legs) {
    const ticker = MarketDataService.getTicker(leg.symbol);
    if (!ticker) {
      return { ok: false, message: `Option contract ${leg.symbol} is unavailable in live feed.` };
    }
    let fillPrice = 0;
    try {
      fillPrice = getExecutablePrice(ticker, leg.side, account.slippageBps);
    } catch {
      fillPrice = leg.entryPrice > 0 ? leg.entryPrice : getValuationPrice(ticker);
    }
    if (fillPrice <= 0) {
      return { ok: false, message: `No valid quote for ${leg.symbol}.` };
    }
    const spotRef = ticker.indexPrice ?? getValuationPrice(MarketDataService.getTicker(`${ticker.underlying}USD`));
    const margin = calculateInitialMargin(
      ticker.contractType,
      leg.side,
      fillPrice,
      leg.quantity,
      ticker.contractValue,
      1,
      spotRef,
    );
    const fee = calculateTradingFee(fillPrice, leg.quantity, ticker.contractValue, ticker.takerFeeRate ?? account.takerFeeRate, true);
    totalRequired += margin + fee;
    totalFees += fee;

    const posId = generateId('pos');
    const ordId = generateId('ord');
    positionsToSet.push({
      id: posId,
      ownerId: account.uid,
      symbol: ticker.symbol,
      underlying: ticker.underlying,
      instrumentType: ticker.contractType,
      side: leg.side === 'buy' ? 'long' : 'short',
      status: 'open',
      quantity: leg.quantity,
      closedQuantity: 0,
      contractValue: ticker.contractValue,
      entryPrice: fillPrice,
      leverage: 1,
      marginMode: 'isolated',
      marginUsed: margin,
      realizedPnl: 0,
      feesPaid: fee,
      fundingPaid: 0,
      strike: ticker.strike ?? leg.strike,
      expiry: ticker.expiryLabel ?? leg.expiryLabel,
      triggerType: account.triggerPriceType,
      hedgeId,
      strategyName,
      openedAt: now,
      updatedAt: now,
    });
    ordersToSet.push({
      id: ordId,
      ownerId: account.uid,
      symbol: ticker.symbol,
      underlying: ticker.underlying,
      instrumentType: ticker.contractType,
      side: leg.side,
      orderType: 'market',
      status: 'filled',
      quantity: leg.quantity,
      filledQuantity: leg.quantity,
      contractValue: ticker.contractValue,
      avgFillPrice: fillPrice,
      leverage: 1,
      marginMode: 'isolated',
      reduceOnly: false,
      estimatedMargin: margin,
      estimatedFee: fee,
      triggerType: account.triggerPriceType,
      positionId: posId,
      hedgeId,
      strategyName,
      createdAt: now,
      updatedAt: now,
    });
    tradesToSet.push({
      id: generateId('trd'),
      ownerId: account.uid,
      orderId: ordId,
      positionId: posId,
      symbol: ticker.symbol,
      underlying: ticker.underlying,
      instrumentType: ticker.contractType,
      side: leg.side,
      action: 'open',
      quantity: leg.quantity,
      contractValue: ticker.contractValue,
      price: fillPrice,
      fee,
      realizedPnl: 0,
      hedgeId,
      strategyName,
      executedAt: now,
    });
  }

  for (const fLeg of extraFuturesLegs) {
    const ticker = MarketDataService.getTicker(fLeg.symbol);
    if (!ticker) {
      return { ok: false, message: `Futures contract ${fLeg.symbol} is unavailable.` };
    }
    const lev = Math.min(Math.max(1, fLeg.leverage), ticker.maxLeverage);
    const fillPrice = getExecutablePrice(ticker, fLeg.side, account.slippageBps);
    const margin = calculateInitialMargin('perpetual_futures', fLeg.side, fillPrice, fLeg.quantity, ticker.contractValue, lev);
    const fee = calculateTradingFee(fillPrice, fLeg.quantity, ticker.contractValue, ticker.takerFeeRate ?? account.takerFeeRate, false);
    totalRequired += margin + fee;
    totalFees += fee;

    const posId = generateId('pos');
    const ordId = generateId('ord');
    positionsToSet.push({
      id: posId,
      ownerId: account.uid,
      symbol: ticker.symbol,
      underlying: ticker.underlying,
      instrumentType: 'perpetual_futures',
      side: fLeg.side === 'buy' ? 'long' : 'short',
      status: 'open',
      quantity: fLeg.quantity,
      closedQuantity: 0,
      contractValue: ticker.contractValue,
      entryPrice: fillPrice,
      leverage: lev,
      marginMode: 'cross',
      marginUsed: margin,
      realizedPnl: 0,
      feesPaid: fee,
      fundingPaid: 0,
      triggerType: account.triggerPriceType,
      hedgeId,
      strategyName,
      openedAt: now,
      updatedAt: now,
    });
    ordersToSet.push({
      id: ordId,
      ownerId: account.uid,
      symbol: ticker.symbol,
      underlying: ticker.underlying,
      instrumentType: 'perpetual_futures',
      side: fLeg.side,
      orderType: 'market',
      status: 'filled',
      quantity: fLeg.quantity,
      filledQuantity: fLeg.quantity,
      contractValue: ticker.contractValue,
      avgFillPrice: fillPrice,
      leverage: lev,
      marginMode: 'cross',
      reduceOnly: false,
      estimatedMargin: margin,
      estimatedFee: fee,
      triggerType: account.triggerPriceType,
      positionId: posId,
      hedgeId,
      strategyName,
      createdAt: now,
      updatedAt: now,
    });
    tradesToSet.push({
      id: generateId('trd'),
      ownerId: account.uid,
      orderId: ordId,
      positionId: posId,
      symbol: ticker.symbol,
      underlying: ticker.underlying,
      instrumentType: 'perpetual_futures',
      side: fLeg.side,
      action: 'open',
      quantity: fLeg.quantity,
      contractValue: ticker.contractValue,
      price: fillPrice,
      fee,
      realizedPnl: 0,
      hedgeId,
      strategyName,
      executedAt: now,
    });
  }

  if (totalRequired > summary.availableBalance) {
    return {
      ok: false,
      message: `Insufficient balance for strategy. Required $${totalRequired.toFixed(2)}, available $${summary.availableBalance.toFixed(2)}.`,
    };
  }

  await commitExecutionBatch(account.uid, {
    accountPatch: {
      walletBalance: Math.max(0, account.walletBalance - totalFees),
      totalFeesPaid: account.totalFeesPaid + totalFees,
    },
    hedgesToSet: [hedge],
    positionsToSet,
    ordersToSet,
    tradesToSet,
  });

  return {
    ok: true,
    message: `Executed "${strategyName}" (${positionsToSet.length} legs, margin $${(totalRequired - totalFees).toFixed(2)}).`,
  };
}

/**
 * Monitors open positions for SL / TP / Trailing SL / Liquidation
 * and pending orders for fill triggers.
 */
export async function evaluateLiveTriggers(
  account: UserAccount,
  positions: PaperPosition[],
  orders: PaperOrder[],
): Promise<string[]> {
  const events: string[] = [];
  const tickers = tickerMapFromService();
  const summary = calculateAccountSummary(account, positions, tickers);

  // 1. Evaluate pending orders
  for (const ord of orders) {
    if (ord.status !== 'pending') continue;
    const ticker = tickers.get(ord.symbol);
    if (!ticker) continue;
    const triggerPrice = getTriggerPrice(ticker, ord.triggerType);
    if (!triggerPrice || triggerPrice <= 0) continue;

    let shouldFill = false;
    if (ord.orderType === 'limit' && ord.limitPrice) {
      shouldFill = ord.side === 'buy' ? triggerPrice <= ord.limitPrice : triggerPrice >= ord.limitPrice;
    } else if (ord.orderType === 'stop_market' && ord.stopPrice) {
      shouldFill = ord.side === 'buy' ? triggerPrice >= ord.stopPrice : triggerPrice <= ord.stopPrice;
    } else if (ord.orderType === 'stop_limit' && ord.stopPrice && ord.limitPrice) {
      const stopHit = ord.side === 'buy' ? triggerPrice >= ord.stopPrice : triggerPrice <= ord.stopPrice;
      const limOk = ord.side === 'buy' ? triggerPrice <= ord.limitPrice : triggerPrice >= ord.limitPrice;
      shouldFill = stopHit && limOk;
    }

    if (shouldFill) {
      const res = await executePaperOrder(account, positions, {
        symbol: ord.symbol,
        side: ord.side,
        orderType: 'market',
        quantity: ord.quantity,
        leverage: ord.leverage,
        marginMode: ord.marginMode,
        triggerType: ord.triggerType,
        reduceOnly: ord.reduceOnly,
        hedgeId: ord.hedgeId,
        strategyName: ord.strategyName,
      });
      await commitExecutionBatch(account.uid, {
        ordersToUpdate: [
          {
            id: ord.id,
            patch: {
              status: res.ok ? 'filled' : 'rejected',
              filledQuantity: res.ok ? ord.quantity : 0,
              avgFillPrice: res.position?.entryPrice,
              positionId: res.position?.id,
              note: res.ok ? 'Triggered' : res.message.slice(0, 180),
            },
          },
        ],
      });
      events.push(res.ok ? `Pending order filled: ${ord.symbol}` : `Pending order rejected: ${ord.symbol}`);
      return events; // One trigger action per tick to avoid stale wallet race
    }
  }

  // 2. Evaluate SL / TP / Trailing SL / Liquidation on open positions
  for (const pos of positions) {
    if (pos.status !== 'open' || pos.quantity <= 0) continue;
    const ticker = tickers.get(pos.symbol);
    if (!ticker) continue;
    const triggerPrice = getTriggerPrice(ticker, pos.triggerType);
    if (!triggerPrice || triggerPrice <= 0) continue;

    // Liquidation check
    const liq = estimateLiquidationPrice(pos, ticker, summary.availableBalance);
    if (liq) {
      const hitLiq =
        pos.instrumentType === 'perpetual_futures'
          ? pos.side === 'long'
            ? triggerPrice <= liq
            : triggerPrice >= liq
          : triggerPrice >= liq;
      if (hitLiq) {
        const res = await closePositionFraction(account, pos, 1, 'liquidation');
        events.push(`LIQUIDATED: ${res.message}`);
        return events;
      }
    }

    // Stop Loss
    if (pos.stopLoss && pos.stopLoss > 0) {
      const hitSl = pos.side === 'long' ? triggerPrice <= pos.stopLoss : triggerPrice >= pos.stopLoss;
      if (hitSl) {
        const res = await closePositionFraction(account, pos, 1, 'sl');
        events.push(`Stop Loss triggered: ${res.message}`);
        return events;
      }
    }

    // Take Profit
    if (pos.takeProfit && pos.takeProfit > 0) {
      const hitTp = pos.side === 'long' ? triggerPrice >= pos.takeProfit : triggerPrice <= pos.takeProfit;
      if (hitTp) {
        const res = await closePositionFraction(account, pos, 1, 'tp');
        events.push(`Take Profit triggered: ${res.message}`);
        return events;
      }
    }

    // Trailing Stop Loss
    if (pos.trailingStopPct && pos.trailingStopPct > 0) {
      const hw = pos.trailingHighWater ?? pos.entryPrice;
      if (pos.side === 'long') {
        if (triggerPrice > hw) {
          await commitExecutionBatch(account.uid, {
            positionsToUpdate: [{ id: pos.id, patch: { trailingHighWater: triggerPrice } }],
          });
        } else {
          const stopLvl = hw * (1 - pos.trailingStopPct / 100);
          if (triggerPrice <= stopLvl) {
            const res = await closePositionFraction(account, pos, 1, 'trailing_sl');
            events.push(`Trailing Stop triggered: ${res.message}`);
            return events;
          }
        }
      } else {
        if (triggerPrice < hw) {
          await commitExecutionBatch(account.uid, {
            positionsToUpdate: [{ id: pos.id, patch: { trailingHighWater: triggerPrice } }],
          });
        } else {
          const stopLvl = hw * (1 + pos.trailingStopPct / 100);
          if (triggerPrice >= stopLvl) {
            const res = await closePositionFraction(account, pos, 1, 'trailing_sl');
            events.push(`Trailing Stop triggered: ${res.message}`);
            return events;
          }
        }
      }
    }
  }

  return events;
}
