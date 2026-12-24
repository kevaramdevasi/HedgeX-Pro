export type InstrumentType = 'perpetual_futures' | 'call_options' | 'put_options';
export type AssetCategory = 'crypto' | 'metals';
export type MarginMode = 'isolated' | 'cross';
export type OrderSide = 'buy' | 'sell';
export type PositionSide = 'long' | 'short';
export type OrderType = 'market' | 'limit' | 'stop_market' | 'stop_limit';
export type OrderStatus = 'pending' | 'filled' | 'cancelled' | 'rejected';
export type TriggerPriceType = 'mark' | 'last';
export type FeedStatus = 'connecting' | 'live' | 'reconnecting' | 'stale' | 'offline';
export type AppTab =
  | 'dashboard'
  | 'futures'
  | 'options'
  | 'strategies'
  | 'hedging'
  | 'portfolio'
  | 'history';

export interface Greeks {
  delta: number | null;
  gamma: number | null;
  theta: number | null;
  vega: number | null;
  rho?: number | null;
  isEstimated: boolean;
}

export interface MarketTicker {
  symbol: string;
  productId: number;
  description: string;
  underlying: string;
  contractType: InstrumentType;
  category: AssetCategory;
  // Core 5 separately displayed prices from Delta Exchange
  ltp: number | null;
  markPrice: number | null;
  indexPrice: number | null;
  bestBid: number | null;
  bestAsk: number | null;
  bidSize: number | null;
  askSize: number | null;
  // Stats
  change24hPct: number | null;
  markChange24hPct: number | null;
  high24h: number | null;
  low24h: number | null;
  volume24hUsd: number | null;
  volumeContracts: number | null;
  fundingRate: number | null;
  oiUsd: number | null;
  oiContracts: number | null;
  // Contract metadata
  contractValue: number;
  tickSize: number;
  maxLeverage: number;
  initialMarginPct: number | null;
  maintenanceMarginPct: number | null;
  takerFeeRate: number;
  makerFeeRate: number;
  tradingStatus: string;
  // Options-specific
  strike?: number;
  expiryCode?: string; // e.g. '251226' (DDMMYY)
  expiryIso?: string; // e.g. '2026-12-25'
  expiryLabel?: string; // e.g. '25 Dec 26'
  ivMark?: number | null; // Decimal e.g. 0.55 = 55%
  ivBid?: number | null;
  ivAsk?: number | null;
  greeks?: Greeks;
  // Timestamp from exchange/receipt
  updatedAt: number;
}

export interface OrderBookLevel {
  price: number;
  size: number;
  depth: number;
}

export interface OrderBookSnapshot {
  symbol: string;
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
  updatedAt: number;
}

export interface CandlePoint {
  time: number; // unix seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface UserAccount {
  uid: string;
  email: string;
  displayName: string;
  traderId: string;
  initialBalance: number;
  walletBalance: number;
  realizedPnl: number;
  totalFeesPaid: number;
  totalFundingPaid: number;
  peakEquity: number;
  dailyStartEquity: number;
  dailyStartDate: string;
  defaultLeverage: number;
  slippageBps: number;
  triggerPriceType: TriggerPriceType;
  takerFeeRate: number;
  makerFeeRate: number;
  createdAt: string;
  updatedAt: string;
}

export interface PaperPosition {
  id: string;
  ownerId: string;
  symbol: string;
  underlying: string;
  instrumentType: InstrumentType;
  side: PositionSide;
  status: 'open' | 'closed';
  quantity: number;
  closedQuantity: number;
  contractValue: number;
  entryPrice: number;
  exitPrice?: number;
  leverage: number;
  marginMode: MarginMode;
  marginUsed: number;
  realizedPnl: number;
  feesPaid: number;
  fundingPaid: number;
  strike?: number;
  expiry?: string;
  stopLoss?: number;
  takeProfit?: number;
  trailingStopPct?: number;
  trailingHighWater?: number;
  triggerType: TriggerPriceType;
  hedgeId?: string;
  strategyName?: string;
  closeReason?: string;
  openedAt: string;
  closedAt?: string;
  updatedAt: string;
}

export interface PaperOrder {
  id: string;
  ownerId: string;
  symbol: string;
  underlying: string;
  instrumentType: InstrumentType;
  side: OrderSide;
  orderType: OrderType;
  status: OrderStatus;
  quantity: number;
  filledQuantity: number;
  contractValue: number;
  limitPrice?: number;
  stopPrice?: number;
  avgFillPrice?: number;
  leverage: number;
  marginMode: MarginMode;
  reduceOnly: boolean;
  estimatedMargin: number;
  estimatedFee: number;
  triggerType: TriggerPriceType;
  positionId?: string;
  hedgeId?: string;
  strategyName?: string;
  note?: string;
  createdAt: string;
  updatedAt: string;
}

export type TradeAction =
  | 'open'
  | 'increase'
  | 'reduce'
  | 'close'
  | 'sl'
  | 'tp'
  | 'trailing_sl'
  | 'liquidation'
  | 'funding';

export interface PaperTrade {
  id: string;
  ownerId: string;
  orderId: string;
  positionId: string;
  symbol: string;
  underlying: string;
  instrumentType: InstrumentType;
  side: OrderSide;
  action: TradeAction;
  quantity: number;
  contractValue: number;
  price: number;
  fee: number;
  realizedPnl: number;
  hedgeId?: string;
  strategyName?: string;
  executedAt: string;
}

export interface StrategyLeg {
  id: string;
  side: OrderSide;
  optionType: 'call' | 'put';
  symbol: string;
  strike: number;
  expiryCode: string;
  expiryLabel: string;
  quantity: number;
  entryPrice: number; // mark or executable bid/ask
  contractValue: number;
  iv: number;
  greeks: Greeks;
}

export interface SavedStrategy {
  id: string;
  ownerId: string;
  name: string;
  templateId: string;
  underlying: string;
  legs: StrategyLeg[];
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface HedgePortfolio {
  id: string;
  ownerId: string;
  name: string;
  description?: string;
  status: 'active' | 'closed';
  createdAt: string;
  updatedAt: string;
}

export interface AccountSummary {
  walletBalance: number;
  availableBalance: number;
  usedMargin: number;
  unrealizedPnl: number;
  futuresUnrealizedPnl: number;
  optionsUnrealizedPnl: number;
  realizedPnl: number;
  totalPnl: number;
  todayPnl: number;
  totalEquity: number;
  availableMargin: number;
  marginUtilizationPct: number;
  totalExposure: number;
  maxDrawdownPct: number;
  totalFeesPaid: number;
  totalFundingPaid: number;
}

export interface RiskWarning {
  id: string;
  severity: 'info' | 'warning' | 'critical';
  title: string;
  detail: string;
}

export interface PortfolioRiskSnapshot {
  netDelta: number;
  netGamma: number;
  netTheta: number;
  netVega: number;
  totalMaintenanceMargin: number;
  hedgeRatioPct: number;
  warnings: RiskWarning[];
}

export interface OrderRequest {
  symbol: string;
  side: OrderSide;
  orderType: OrderType;
  quantity: number;
  leverage: number;
  marginMode: MarginMode;
  limitPrice?: number;
  stopPrice?: number;
  stopLoss?: number;
  takeProfit?: number;
  trailingStopPct?: number;
  triggerType: TriggerPriceType;
  reduceOnly?: boolean;
  hedgeId?: string;
  strategyName?: string;
}

export interface BasketLeg {
  id: string;
  symbol: string;
  underlying: string;
  instrumentType: InstrumentType;
  side: OrderSide;
  quantity: number;
  leverage: number;
  contractValue: number;
  strike?: number;
  expiryCode?: string;
  expiryLabel?: string;
}

export interface OrderBasket {
  id: string;
  name: string;
  legs: BasketLeg[];
  createdAt: string;
  updatedAt: string;
}

export interface ToastMessage {
  id: string;
  kind: 'success' | 'error' | 'info' | 'warning';
  title: string;
  message?: string;
}
