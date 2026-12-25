import type {
  AssetCategory,
  CandlePoint,
  FeedStatus,
  Greeks,
  InstrumentType,
  MarketTicker,
  OrderBookLevel,
  OrderBookSnapshot,
} from '../types/trading.ts';
import { parseOptionSymbol, safeNumber, yearsToExpiry } from '../utils/format.ts';
import { computeBlackScholesGreeks } from './OptionsStrategyEngine.ts';

// Core watched instruments mapped to live Delta Exchange symbols
export const CORE_WATCHLIST_SYMBOLS = [
  'BTCUSD',
  'ETHUSD',
  'SOLUSD',
  'XAUTUSD', // Gold (Tether Gold perpetual)
  'PAXGUSD', // Gold (PAX Gold perpetual)
  'SILVERUSD', // Silver perpetual
  'SLVONUSD', // Silver tokenized ETF perpetual
];

export const OPTIONS_UNDERLYINGS = ['BTC', 'ETH', 'XAUT'] as const;

const METAL_UNDERLYINGS = new Set(['XAUT', 'PAXG', 'SILVER', 'SLVON', 'GOLD', 'XAG']);
const DELTA_WS_URL = 'wss://socket.india.delta.exchange';
const DELTA_REST_BASES = [
  'https://api.india.delta.exchange',
  'https://api.delta.exchange',
];
const CANDLE_DURATION_SEC: Record<string, number> = {
  '1m': 60 * 300,
  '3m': 180 * 300,
  '5m': 300 * 300,
  '15m': 900 * 240,
  '30m': 1800 * 240,
  '1h': 3600 * 240,
  '2h': 7200 * 240,
  '4h': 14400 * 240,
  '6h': 21600 * 240,
  '1d': 86400 * 180,
  '1w': 604800 * 100,
};

interface RawDeltaTicker {
  symbol: string;
  product_id?: number;
  description?: string;
  underlying_asset_symbol?: string;
  contract_type?: string;
  close?: number | string | null;
  mark_price?: number | string | null;
  spot_price?: number | string | null;
  index_price?: number | string | null;
  quotes?: {
    best_bid?: string | number | null;
    best_ask?: string | number | null;
    bid_size?: string | number | null;
    ask_size?: string | number | null;
    mark_iv?: string | number | null;
    bid_iv?: string | number | null;
    ask_iv?: string | number | null;
  } | null;
  greeks?: {
    delta?: string | number | null;
    gamma?: string | number | null;
    theta?: string | number | null;
    vega?: string | number | null;
    rho?: string | number | null;
  } | null;
  ltp_change_24h?: string | number | null;
  mark_change_24h?: string | number | null;
  high?: string | number | null;
  low?: string | number | null;
  turnover_usd?: string | number | null;
  size?: string | number | null;
  volume?: string | number | null;
  funding_rate?: string | number | null;
  oi_value_usd?: string | number | null;
  oi_contracts?: string | number | null;
  contract_value?: string | number | null;
  tick_size?: string | number | null;
  leverage?: string | number | null;
  product_trading_status?: string;
  strike_price?: string | number | null;
  timestamp?: number;
}

interface RawDeltaProduct {
  id: number;
  symbol: string;
  contract_value?: string | number;
  tick_size?: string | number;
  initial_margin?: string | number;
  maintenance_margin?: string | number;
  taker_commission_rate?: string | number;
  maker_commission_rate?: string | number;
  default_leverage?: string | number;
}

type TickListener = () => void;

export interface MarketFeedSnapshot {
  status: FeedStatus;
  lastUpdateAt: number | null;
  error: string | null;
  source: string;
  wsConnected: boolean;
}

/**
 * Single authoritative live market data feed for HedgeX Pro.
 * Combines our cached Express proxy to Delta Exchange REST API with direct
 * Delta Exchange WebSocket streaming, automatic exponential reconnection,
 * and stale-data protection. Never fabricates or randomizes prices.
 */
class MarketDataServiceImpl {
  private tickers = new Map<string, MarketTicker>();
  private productMeta = new Map<string, RawDeltaProduct>();
  private orderBooks = new Map<string, OrderBookSnapshot>();
  private optionsLoadedFor = new Set<string>();
  private listeners = new Set<TickListener>();
  private ws: WebSocket | null = null;
  private subscribedSymbols = new Set<string>();
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private restPollTimer: ReturnType<typeof setInterval> | null = null;
  private staleCheckTimer: ReturnType<typeof setInterval> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private started = false;
  private notifyScheduled = false;
  private proxyUnavailableUntil = 0;

  private async fetchDeltaJson<T>(
    proxyUrl: string,
    directPath: string,
    errorLabel: string,
  ): Promise<{ json: T; sourceBase?: string }> {
    const now = Date.now();
    // Try same-origin proxy first (/api/delta/*) when not recently marked unavailable (e.g. 404 on static hosts)
    if (now >= this.proxyUnavailableUntil) {
      try {
        const res = await fetch(proxyUrl);
        if (res.ok) {
          const ct = res.headers.get('content-type') ?? '';
          if (ct.includes('application/json')) {
            const json = (await res.json()) as T & { meta?: { sourceBase?: string } };
            return { json, sourceBase: json?.meta?.sourceBase };
          }
          this.proxyUnavailableUntil = now + 60_000;
        } else if (res.status === 404) {
          this.proxyUnavailableUntil = now + 60_000;
        }
      } catch {
        // Fall through to direct Delta Exchange REST API
      }
    }

    // Fallback directly to Delta Exchange public REST endpoints (CORS *)
    let lastError: unknown = null;
    for (const base of DELTA_REST_BASES) {
      try {
        const res = await fetch(`${base}${directPath}`, {
          headers: { Accept: 'application/json' },
        });
        if (!res.ok) {
          lastError = new Error(`${errorLabel} HTTP ${res.status}`);
          continue;
        }
        const json = (await res.json()) as T & { success?: boolean };
        if (json && json.success === false) {
          lastError = new Error(`${errorLabel} returned success=false`);
          continue;
        }
        return { json, sourceBase: base };
      } catch (err) {
        lastError = err;
      }
    }

    throw lastError instanceof Error ? lastError : new Error(`${errorLabel} unavailable`);
  }

  private status: FeedStatus = 'connecting';
  private lastUpdateAt: number | null = null;
  private error: string | null = null;
  private source = 'Delta Exchange';
  private wsConnected = false;

  public start(): void {
    if (this.started) return;
    this.started = true;
    this.setStatus('connecting');

    void this.bootstrap();

    // Regular lightweight REST reconciliation (every 4s) keeps OI, volume, funding,
    // and mark prices fresh even if WS drops in restricted browser environments.
    this.restPollTimer = setInterval(() => {
      void this.refreshCoreTickers();
    }, 4000);

    // Check for stale feed every 5s
    this.staleCheckTimer = setInterval(() => {
      if (this.lastUpdateAt && Date.now() - this.lastUpdateAt > 20000) {
        if (this.status === 'live') {
          this.status = 'stale';
          this.scheduleNotify();
        }
      }
    }, 5000);
  }

  public stop(): void {
    this.started = false;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.restPollTimer) clearInterval(this.restPollTimer);
    if (this.staleCheckTimer) clearInterval(this.staleCheckTimer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.wsConnected = false;
  }

  public subscribe(listener: TickListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private scheduleNotify(): void {
    if (this.notifyScheduled) return;
    this.notifyScheduled = true;
    queueMicrotask(() => {
      this.notifyScheduled = false;
      for (const listener of this.listeners) {
        listener();
      }
    });
  }

  private setStatus(status: FeedStatus, error: string | null = null): void {
    this.status = status;
    this.error = error;
    this.scheduleNotify();
  }

  public getSnapshot(): MarketFeedSnapshot {
    return {
      status: this.status,
      lastUpdateAt: this.lastUpdateAt,
      error: this.error,
      source: this.source,
      wsConnected: this.wsConnected,
    };
  }

  public getTicker(symbol: string): MarketTicker | undefined {
    return this.tickers.get(symbol.toUpperCase());
  }

  public getAllTickers(): MarketTicker[] {
    return Array.from(this.tickers.values());
  }

  public getFuturesTickers(): MarketTicker[] {
    const all = Array.from(this.tickers.values()).filter(
      (t) => t.contractType === 'perpetual_futures',
    );
    return all.sort((a, b) => {
      const ia = CORE_WATCHLIST_SYMBOLS.indexOf(a.symbol);
      const ib = CORE_WATCHLIST_SYMBOLS.indexOf(b.symbol);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return (b.volume24hUsd ?? 0) - (a.volume24hUsd ?? 0);
    });
  }

  public getOptionsByUnderlying(underlying: string): MarketTicker[] {
    const u = underlying.toUpperCase();
    return Array.from(this.tickers.values()).filter(
      (t) =>
        t.underlying === u &&
        (t.contractType === 'call_options' || t.contractType === 'put_options'),
    );
  }

  public isOptionsLoaded(underlying: string): boolean {
    return this.optionsLoadedFor.has(underlying.toUpperCase());
  }

  public getOrderBook(symbol: string): OrderBookSnapshot | undefined {
    return this.orderBooks.get(symbol.toUpperCase());
  }

  private async bootstrap(): Promise<void> {
    await Promise.allSettled([this.loadProductMetadata(), this.refreshCoreTickers()]);
    this.connectWebSocket();
  }

  private async loadProductMetadata(): Promise<void> {
    try {
      const { json } = await this.fetchDeltaJson<{ result?: RawDeltaProduct[] }>(
        '/api/delta/products?contract_types=perpetual_futures',
        '/v2/products?contract_types=perpetual_futures&states=live',
        'Products feed',
      );
      for (const p of json.result ?? []) {
        this.productMeta.set(p.symbol.toUpperCase(), p);
      }
      // Patch existing tickers with exact fees & margin metadata
      for (const [sym, ticker] of this.tickers.entries()) {
        const meta = this.productMeta.get(sym);
        if (meta) {
          this.tickers.set(sym, {
            ...ticker,
            contractValue: safeNumber(meta.contract_value) ?? ticker.contractValue,
            tickSize: safeNumber(meta.tick_size) ?? ticker.tickSize,
            initialMarginPct: safeNumber(meta.initial_margin) ?? ticker.initialMarginPct,
            maintenanceMarginPct: safeNumber(meta.maintenance_margin) ?? ticker.maintenanceMarginPct,
            takerFeeRate: safeNumber(meta.taker_commission_rate) ?? ticker.takerFeeRate,
            makerFeeRate: safeNumber(meta.maker_commission_rate) ?? ticker.makerFeeRate,
          });
        }
      }
      this.scheduleNotify();
    } catch {
      // Non-fatal; ticker endpoint provides contract_value and leverage defaults
    }
  }

  public async refreshCoreTickers(): Promise<void> {
    try {
      const { json, sourceBase } = await this.fetchDeltaJson<{
        result?: RawDeltaTicker[];
        meta?: { sourceBase?: string; fetchedAt?: number };
      }>(
        '/api/delta/tickers?contract_types=perpetual_futures',
        '/v2/tickers?contract_types=perpetual_futures',
        'Feed',
      );
      const rows = json.result ?? [];
      if (rows.length > 0) {
        const now = Date.now();
        for (const raw of rows) {
          this.upsertTicker(raw, now);
        }
        this.lastUpdateAt = now;
        const resolvedBase = sourceBase ?? json.meta?.sourceBase ?? DELTA_REST_BASES[0];
        this.source = resolvedBase.includes('india')
          ? 'Delta Exchange India'
          : 'Delta Exchange';
        if (this.status !== 'live') {
          this.status = 'live';
        }
        this.error = null;
        this.scheduleNotify();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to reach Delta Exchange';
      if (!this.lastUpdateAt) {
        this.setStatus('offline', msg);
      } else {
        this.setStatus('stale', msg);
      }
    }
  }

  public async fetchOptionsChain(underlying: string): Promise<MarketTicker[]> {
    const u = underlying.toUpperCase();
    try {
      const { json } = await this.fetchDeltaJson<{ result?: RawDeltaTicker[] }>(
        `/api/delta/options/${encodeURIComponent(u)}`,
        `/v2/tickers?contract_types=call_options,put_options&underlying_asset_symbols=${encodeURIComponent(u)}`,
        'Options feed',
      );
      const rows = json.result ?? [];
      const now = Date.now();
      for (const raw of rows) {
        this.upsertTicker(raw, now);
      }
      this.optionsLoadedFor.add(u);
      this.lastUpdateAt = now;
      this.scheduleNotify();
      return this.getOptionsByUnderlying(u);
    } catch (err) {
      console.error(`Failed to load options chain for ${u}:`, err);
      throw err;
    }
  }

  public async fetchOrderBook(symbol: string, depth = 15): Promise<OrderBookSnapshot | null> {
    const sym = symbol.toUpperCase();
    try {
      const { json } = await this.fetchDeltaJson<{
        result?: {
          buy?: Array<{ price: string | number; size: string | number; depth: string | number }>;
          sell?: Array<{ price: string | number; size: string | number; depth: string | number }>;
        };
      }>(
        `/api/delta/orderbook/${encodeURIComponent(sym)}?depth=${depth}`,
        `/v2/l2orderbook/${encodeURIComponent(sym)}?depth=${depth}`,
        'Order book',
      );
      if (!json.result) return null;
      const mapLevel = (l: { price: string | number; size: string | number; depth: string | number }): OrderBookLevel => ({
        price: Number(l.price) || 0,
        size: Number(l.size) || 0,
        depth: Number(l.depth) || 0,
      });
      const snapshot: OrderBookSnapshot = {
        symbol: sym,
        bids: (json.result.buy ?? []).map(mapLevel),
        asks: (json.result.sell ?? []).map(mapLevel),
        updatedAt: Date.now(),
      };
      this.orderBooks.set(sym, snapshot);
      this.scheduleNotify();
      return snapshot;
    } catch {
      return null;
    }
  }

  public async fetchCandles(symbol: string, resolution: string): Promise<CandlePoint[]> {
    const sym = symbol.toUpperCase();
    const normRes = resolution === '1D' ? '1d' : resolution;
    const end = Math.floor(Date.now() / 1000);
    const start = end - (CANDLE_DURATION_SEC[normRes] ?? 86400 * 7);
    const { json } = await this.fetchDeltaJson<{
      result?: Array<{
        time: number;
        open: number | string;
        high: number | string;
        low: number | string;
        close: number | string;
        volume?: number | string;
      }>;
    }>(
      `/api/delta/candles?symbol=${encodeURIComponent(sym)}&resolution=${encodeURIComponent(normRes)}`,
      `/v2/history/candles?resolution=${encodeURIComponent(normRes)}&symbol=${encodeURIComponent(sym)}&start=${start}&end=${end}`,
      'Candles',
    );
    const raw = json.result ?? [];
    // Delta returns descending or unsorted timestamps; Lightweight Charts requires strict ascending unique times
    const map = new Map<number, CandlePoint>();
    for (const c of raw) {
      const t = Number(c.time);
      if (!Number.isFinite(t)) continue;
      map.set(t, {
        time: t,
        open: Number(c.open),
        high: Number(c.high),
        low: Number(c.low),
        close: Number(c.close),
        volume: Number(c.volume ?? 0),
      });
    }
    return Array.from(map.values()).sort((a, b) => a.time - b.time);
  }

  private upsertTicker(raw: RawDeltaTicker, receivedAt: number): void {
    if (!raw?.symbol) return;
    const symbol = raw.symbol.toUpperCase();
    const prev = this.tickers.get(symbol);
    const meta = this.productMeta.get(symbol);

    const contractTypeRaw = raw.contract_type ?? prev?.contractType ?? 'perpetual_futures';
    const contractType: InstrumentType =
      contractTypeRaw === 'call_options' || contractTypeRaw === 'put_options'
        ? contractTypeRaw
        : 'perpetual_futures';

    const underlying = (raw.underlying_asset_symbol ?? prev?.underlying ?? symbol.replace(/USDT?$/, '')).toUpperCase();
    const category: AssetCategory = METAL_UNDERLYINGS.has(underlying) ? 'metals' : 'crypto';

    const parsedOpt =
      contractType === 'call_options' || contractType === 'put_options'
        ? parseOptionSymbol(symbol)
        : null;

    const ltp = safeNumber(raw.close) ?? prev?.ltp ?? null;
    const markPrice = safeNumber(raw.mark_price) ?? prev?.markPrice ?? null;
    const indexPrice = safeNumber(raw.spot_price ?? raw.index_price) ?? prev?.indexPrice ?? null;
    const bestBid = safeNumber(raw.quotes?.best_bid) ?? prev?.bestBid ?? null;
    const bestAsk = safeNumber(raw.quotes?.best_ask) ?? prev?.bestAsk ?? null;
    const bidSize = safeNumber(raw.quotes?.bid_size) ?? prev?.bidSize ?? null;
    const askSize = safeNumber(raw.quotes?.ask_size) ?? prev?.askSize ?? null;

    const rawIvMark = safeNumber(raw.quotes?.mark_iv);
    const ivMark = rawIvMark !== null && rawIvMark > 0 ? rawIvMark : prev?.ivMark ?? null;
    const ivBid = safeNumber(raw.quotes?.bid_iv) ?? prev?.ivBid ?? null;
    const ivAsk = safeNumber(raw.quotes?.ask_iv) ?? prev?.ivAsk ?? null;

    const contractValue =
      safeNumber(raw.contract_value) ?? safeNumber(meta?.contract_value) ?? prev?.contractValue ?? 1;
    const tickSize =
      safeNumber(raw.tick_size) ?? safeNumber(meta?.tick_size) ?? prev?.tickSize ?? 0.01;
    const maxLeverage =
      safeNumber(raw.leverage) ??
      (meta?.initial_margin ? Math.round(100 / Number(meta.initial_margin)) : null) ??
      prev?.maxLeverage ??
      20;

    // Preserve real exchange-provided Greeks; only use documented Black-Scholes estimate if missing
    let greeks: Greeks | undefined = prev?.greeks;
    if (contractType === 'call_options' || contractType === 'put_options') {
      const exDelta = safeNumber(raw.greeks?.delta);
      const exGamma = safeNumber(raw.greeks?.gamma);
      const exTheta = safeNumber(raw.greeks?.theta);
      const exVega = safeNumber(raw.greeks?.vega);
      if (exDelta !== null || exGamma !== null || exTheta !== null || exVega !== null) {
        greeks = {
          delta: exDelta,
          gamma: exGamma,
          theta: exTheta,
          vega: exVega,
          rho: safeNumber(raw.greeks?.rho),
          isEstimated: false,
        };
      } else if (parsedOpt && indexPrice && indexPrice > 0 && parsedOpt.strike > 0) {
        const sigma = ivMark && ivMark > 0.05 ? ivMark : 0.55;
        const T = yearsToExpiry(parsedOpt.expiryIso);
        greeks = computeBlackScholesGreeks(
          parsedOpt.type,
          indexPrice,
          parsedOpt.strike,
          T,
          0.0,
          sigma,
        );
      }
    }

    const ticker: MarketTicker = {
      symbol,
      productId: raw.product_id ?? prev?.productId ?? 0,
      description: raw.description ?? prev?.description ?? symbol,
      underlying,
      contractType,
      category,
      ltp,
      markPrice,
      indexPrice,
      bestBid,
      bestAsk,
      bidSize,
      askSize,
      change24hPct: safeNumber(raw.ltp_change_24h) ?? prev?.change24hPct ?? null,
      markChange24hPct: safeNumber(raw.mark_change_24h) ?? prev?.markChange24hPct ?? null,
      high24h: safeNumber(raw.high) ?? prev?.high24h ?? null,
      low24h: safeNumber(raw.low) ?? prev?.low24h ?? null,
      volume24hUsd: safeNumber(raw.turnover_usd) ?? prev?.volume24hUsd ?? null,
      volumeContracts: safeNumber(raw.size ?? raw.volume) ?? prev?.volumeContracts ?? null,
      fundingRate: safeNumber(raw.funding_rate) ?? prev?.fundingRate ?? null,
      oiUsd: safeNumber(raw.oi_value_usd) ?? prev?.oiUsd ?? null,
      oiContracts: safeNumber(raw.oi_contracts) ?? prev?.oiContracts ?? null,
      contractValue: contractValue > 0 ? contractValue : 1,
      tickSize: tickSize > 0 ? tickSize : 0.01,
      maxLeverage: Math.max(1, Math.min(200, Math.round(maxLeverage))),
      initialMarginPct: safeNumber(meta?.initial_margin) ?? prev?.initialMarginPct ?? null,
      maintenanceMarginPct: safeNumber(meta?.maintenance_margin) ?? prev?.maintenanceMarginPct ?? null,
      takerFeeRate: safeNumber(meta?.taker_commission_rate) ?? prev?.takerFeeRate ?? 0.0005,
      makerFeeRate: safeNumber(meta?.maker_commission_rate) ?? prev?.makerFeeRate ?? 0.0002,
      tradingStatus: raw.product_trading_status ?? prev?.tradingStatus ?? 'operational',
      strike: safeNumber(raw.strike_price) ?? parsedOpt?.strike ?? prev?.strike,
      expiryCode: parsedOpt?.expiryCode ?? prev?.expiryCode,
      expiryIso: parsedOpt?.expiryIso ?? prev?.expiryIso,
      expiryLabel: parsedOpt?.expiryLabel ?? prev?.expiryLabel,
      ivMark,
      ivBid,
      ivAsk,
      greeks,
      updatedAt: receivedAt,
    };

    this.tickers.set(symbol, ticker);
  }

  public ensureSubscribed(symbols: string[]): void {
    const newOnes: string[] = [];
    for (const s of symbols) {
      const upper = s.toUpperCase();
      if (!this.subscribedSymbols.has(upper)) {
        this.subscribedSymbols.add(upper);
        newOnes.push(upper);
      }
    }
    if (newOnes.length > 0 && this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.sendSubscribe(newOnes);
    }
  }

  private sendSubscribe(symbols: string[]): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || symbols.length === 0) return;
    try {
      this.ws.send(
        JSON.stringify({
          type: 'subscribe',
          payload: {
            channels: [
              { name: 'v2/ticker', symbols },
              { name: 'mark_price', symbols: symbols.map((s) => `MARK:${s}`) },
            ],
          },
        }),
      );
    } catch {
      // ignore send errors during close transitions
    }
  }

  private connectWebSocket(): void {
    if (!this.started) return;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    try {
      const ws = new WebSocket(DELTA_WS_URL);
      this.ws = ws;

      ws.onopen = () => {
        this.reconnectAttempts = 0;
        this.wsConnected = true;
        this.setStatus('live', null);

        // Subscribe core watchlist + any requested symbols
        for (const s of CORE_WATCHLIST_SYMBOLS) {
          this.subscribedSymbols.add(s);
        }
        const batch = Array.from(this.subscribedSymbols);
        // Delta WS accepts reasonable batch sizes
        for (let i = 0; i < batch.length; i += 40) {
          this.sendSubscribe(batch.slice(i, i + 40));
        }

        if (this.pingTimer) clearInterval(this.pingTimer);
        this.pingTimer = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            try {
              ws.send(JSON.stringify({ type: 'ping' }));
            } catch {
              // ignore
            }
          }
        }, 25000);
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data)) as RawDeltaTicker & { type?: string };
          if (!msg || msg.type === 'pong' || msg.type === 'subscriptions') return;
          if (msg.type === 'v2/ticker' && msg.symbol) {
            const now = Date.now();
            this.upsertTicker(msg, now);
            this.lastUpdateAt = now;
            this.status = 'live';
            this.scheduleNotify();
          } else if (msg.type === 'mark_price' && msg.symbol) {
            const cleanSym = msg.symbol.replace(/^MARK:/i, '').toUpperCase();
            const existing = this.tickers.get(cleanSym);
            const mp = safeNumber((msg as unknown as { price?: string | number }).price ?? msg.mark_price);
            if (existing && mp !== null) {
              const now = Date.now();
              this.tickers.set(cleanSym, { ...existing, markPrice: mp, updatedAt: now });
              this.lastUpdateAt = now;
              this.status = 'live';
              this.scheduleNotify();
            }
          }
        } catch {
          // ignore malformed frames
        }
      };

      ws.onerror = () => {
        this.wsConnected = false;
      };

      ws.onclose = () => {
        this.wsConnected = false;
        if (this.pingTimer) clearInterval(this.pingTimer);
        if (!this.started) return;
        this.reconnectAttempts += 1;
        // Exponential backoff capped at 30s; REST poll continues supplying real live prices
        const delayMs = Math.min(30000, 1000 * Math.pow(1.6, this.reconnectAttempts));
        this.status = this.lastUpdateAt && Date.now() - this.lastUpdateAt < 15000 ? 'live' : 'reconnecting';
        this.scheduleNotify();
        if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
        this.reconnectTimer = setTimeout(() => this.connectWebSocket(), delayMs);
      };
    } catch {
      this.wsConnected = false;
    }
  }
}

export const MarketDataService = new MarketDataServiceImpl();
