import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { auth, consumeRedirectSignIn, testConnection } from '../lib/firebase.ts';
import type {
  AccountSummary,
  AppTab,
  BasketLeg,
  HedgePortfolio,
  MarketTicker,
  OrderBasket,
  OrderRequest,
  PaperOrder,
  PaperPosition,
  PaperTrade,
  PortfolioRiskSnapshot,
  SavedStrategy,
  ToastMessage,
  UserAccount,
} from '../types/trading.ts';
import { MarketDataService, type MarketFeedSnapshot } from '../services/MarketDataService.ts';
import {
  commitExecutionBatch,
  deleteStrategyDoc,
  ensureUserAccount,
  resetUserPaperAccount,
  saveHedgeDoc,
  saveStrategyDoc,
  subscribeHedges,
  subscribeOrders,
  subscribePositions,
  subscribeStrategies,
  subscribeTrades,
  subscribeUserAccount,
  updateAccountPreferences,
} from '../services/FirestoreService.ts';
import { calculateAccountSummary } from '../services/PortfolioManager.ts';
import { computePortfolioRisk } from '../services/RiskManagementEngine.ts';
import {
  closePositionFraction,
  evaluateLiveTriggers,
  executeMultiLegStrategy,
  executePaperOrder,
} from '../services/PaperOrderExecutionEngine.ts';
import type { StrategyLeg } from '../types/trading.ts';
import { generateId } from '../utils/format.ts';

interface TradingContextValue {
  // Navigation
  activeTab: AppTab;
  setActiveTab: (tab: AppTab) => void;
  selectedSymbol: string;
  setSelectedSymbol: (symbol: string) => void;
  selectedOptionUnderlying: string;
  setSelectedOptionUnderlying: (u: string) => void;

  // Auth & Account
  authUser: User | null;
  authReady: boolean;
  account: UserAccount | null;
  authModalOpen: boolean;
  setAuthModalOpen: (open: boolean) => void;
  accountModalOpen: boolean;
  setAccountModalOpen: (open: boolean) => void;

  // Market feed
  feedSnapshot: MarketFeedSnapshot;
  tickVersion: number;
  tickersMap: Map<string, MarketTicker>;
  futuresTickers: MarketTicker[];
  getTicker: (symbol: string) => MarketTicker | undefined;

  // User data
  positions: PaperPosition[];
  openPositions: PaperPosition[];
  closedPositions: PaperPosition[];
  orders: PaperOrder[];
  pendingOrders: PaperOrder[];
  trades: PaperTrade[];
  strategies: SavedStrategy[];
  hedges: HedgePortfolio[];
  accountSummary: AccountSummary;
  riskSnapshot: PortfolioRiskSnapshot;

  // Actions
  refreshBalance: () => Promise<void>;
  placeOrder: (req: OrderRequest) => Promise<{ ok: boolean; message: string }>;
  closePosition: (position: PaperPosition, fraction: number) => Promise<void>;
  closeHedgePortfolio: (hedgeId: string) => Promise<void>;
  cancelOrder: (orderId: string) => Promise<void>;
  updatePositionSlTp: (
    positionId: string,
    patch: { stopLoss?: number; takeProfit?: number; trailingStopPct?: number; triggerType?: 'mark' | 'last' },
  ) => Promise<void>;
  executeStrategy: (
    name: string,
    legs: StrategyLeg[],
    futuresLegs?: Array<{ symbol: string; side: 'buy' | 'sell'; quantity: number; leverage: number }>,
  ) => Promise<{ ok: boolean; message: string }>;
  saveStrategy: (name: string, templateId: string, underlying: string, legs: StrategyLeg[], notes?: string) => Promise<void>;
  removeStrategy: (strategyId: string) => Promise<void>;
  createHedgeGroup: (name: string, description: string, positionIds: string[]) => Promise<void>;
  savePreferences: (
    patch: Partial<Pick<UserAccount, 'displayName' | 'defaultLeverage' | 'slippageBps' | 'triggerPriceType'>>,
  ) => Promise<void>;
  resetAccount: () => Promise<void>;

  // Order Basket (Futures + Options multi-order)
  baskets: OrderBasket[];
  activeBasketId: string;
  activeBasket: OrderBasket;
  basketOpen: boolean;
  basketMinimized: boolean;
  setActiveBasketId: (id: string) => void;
  setBasketOpen: (open: boolean) => void;
  setBasketMinimized: (min: boolean) => void;
  createBasket: (name: string) => void;
  renameBasket: (id: string, name: string) => void;
  deleteBasket: (id: string) => void;
  addBasketLeg: (leg: Omit<BasketLeg, 'id'>) => void;
  updateBasketLeg: (legId: string, patch: Partial<Pick<BasketLeg, 'side' | 'quantity' | 'leverage'>>) => void;
  removeBasketLeg: (legId: string) => void;
  clearActiveBasket: () => void;
  executeActiveBasket: () => Promise<{ ok: boolean; message: string }>;

  // Toasts
  toasts: ToastMessage[];
  pushToast: (kind: ToastMessage['kind'], title: string, message?: string) => void;
  dismissToast: (id: string) => void;
  requireAuth: () => boolean;
}

const BASKETS_STORAGE_KEY = 'hedgex_baskets_v1';

function createDefaultBasket(name = 'My Hedge Basket'): OrderBasket {
  const now = new Date().toISOString();
  return {
    id: generateId('bsk'),
    name,
    legs: [],
    createdAt: now,
    updatedAt: now,
  };
}

function loadSavedBaskets(): OrderBasket[] {
  try {
    const raw = localStorage.getItem(BASKETS_STORAGE_KEY);
    if (!raw) return [createDefaultBasket('BTC Hedge Basket')];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.filter(
        (b): b is OrderBasket =>
          b && typeof b.id === 'string' && typeof b.name === 'string' && Array.isArray(b.legs),
      );
    }
  } catch {
    // ignore corrupted local storage
  }
  return [createDefaultBasket('BTC Hedge Basket')];
}

const TradingContext = createContext<TradingContextValue | null>(null);

export const TradingProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [activeTab, setActiveTab] = useState<AppTab>('dashboard');
  const [selectedSymbol, setSelectedSymbol] = useState<string>('BTCUSD');
  const [selectedOptionUnderlying, setSelectedOptionUnderlying] = useState<string>('BTC');

  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [account, setAccount] = useState<UserAccount | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [accountModalOpen, setAccountModalOpen] = useState(false);

  const [tickVersion, setTickVersion] = useState(0);
  const [feedSnapshot, setFeedSnapshot] = useState<MarketFeedSnapshot>(() => MarketDataService.getSnapshot());

  const [positions, setPositions] = useState<PaperPosition[]>([]);
  const [orders, setOrders] = useState<PaperOrder[]>([]);
  const [trades, setTrades] = useState<PaperTrade[]>([]);
  const [strategies, setStrategies] = useState<SavedStrategy[]>([]);
  const [hedges, setHedges] = useState<HedgePortfolio[]>([]);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  // Draft multi-order baskets persisted locally
  const [baskets, setBaskets] = useState<OrderBasket[]>(() => loadSavedBaskets());
  const [activeBasketId, setActiveBasketId] = useState<string>(() => {
    const init = loadSavedBaskets();
    return init[0]?.id ?? '';
  });
  const [basketOpen, setBasketOpen] = useState<boolean>(false);
  const [basketMinimized, setBasketMinimized] = useState<boolean>(false);

  const evaluatingRef = useRef(false);

  useEffect(() => {
    try {
      localStorage.setItem(BASKETS_STORAGE_KEY, JSON.stringify(baskets));
    } catch {
      // ignore quota errors
    }
  }, [baskets]);

  const activeBasket = useMemo<OrderBasket>(() => {
    return baskets.find((b) => b.id === activeBasketId) ?? baskets[0] ?? createDefaultBasket('BTC Hedge Basket');
  }, [baskets, activeBasketId]);

  const pushToast = useCallback((kind: ToastMessage['kind'], title: string, message?: string) => {
    const id = generateId('toast');
    setToasts((prev) => [...prev.slice(-4), { id, kind, title, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5000);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const requireAuth = useCallback((): boolean => {
    if (!authUser || !account) {
      setAuthModalOpen(true);
      pushToast('info', 'Sign in required', 'Sign in to trade with your $10,000 virtual paper account.');
      return false;
    }
    return true;
  }, [authUser, account, pushToast]);

  // Boot MarketDataService + Firestore connection test
  useEffect(() => {
    void testConnection();
    MarketDataService.start();
    const unsub = MarketDataService.subscribe(() => {
      setFeedSnapshot(MarketDataService.getSnapshot());
      setTickVersion((v) => v + 1);
    });
    return () => {
      unsub();
      MarketDataService.stop();
    };
  }, []);

  // Auth listener + resolve mobile Google redirect sign-in result
  useEffect(() => {
    void consumeRedirectSignIn()
      .then((res) => {
        if (res?.user) {
          pushToast('success', 'Signed In', 'Your $10,000 paper trading account is ready.');
        }
      })
      .catch((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('unauthorized-domain')) {
          const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
          pushToast('error', 'Domain Not Authorized', `Add "${host}" in Firebase Auth Authorized domains.`);
        } else {
          pushToast('error', 'Sign-In Error', msg.replace(/^Firebase:\s*/i, ''));
        }
      });

    const unsub = onAuthStateChanged(auth, async (user) => {
      setAuthUser(user);
      setAuthReady(true);
      if (user) {
        try {
          const acc = await ensureUserAccount(user);
          setAccount(acc);
        } catch (err) {
          console.error('Account init error:', err);
          pushToast('error', 'Account sync error', 'Could not initialize your paper account.');
        }
      } else {
        setAccount(null);
        setPositions([]);
        setOrders([]);
        setTrades([]);
        setStrategies([]);
        setHedges([]);
      }
    });
    return unsub;
  }, [pushToast]);

  // Firestore real-time subscriptions strictly gated on auth
  useEffect(() => {
    if (!authReady || !authUser) return;
    const uid = authUser.uid;
    const unsubs = [
      subscribeUserAccount(uid, setAccount),
      subscribePositions(uid, setPositions),
      subscribeOrders(uid, setOrders),
      subscribeTrades(uid, setTrades),
      subscribeStrategies(uid, setStrategies),
      subscribeHedges(uid, setHedges),
    ];
    return () => {
      for (const u of unsubs) u();
    };
  }, [authReady, authUser]);

  // Keep open position, pending order, and active basket symbols subscribed on the live WebSocket
  useEffect(() => {
    const openSyms = positions.filter((p) => p.status === 'open').map((p) => p.symbol);
    const pendingSyms = orders.filter((o) => o.status === 'pending').map((o) => o.symbol);
    const basketSyms = baskets.flatMap((b) => b.legs.map((l) => l.symbol));
    const toSub = Array.from(new Set([selectedSymbol, ...openSyms, ...pendingSyms, ...basketSyms]));
    if (toSub.length > 0) {
      MarketDataService.ensureSubscribed(toSub);
    }
  }, [positions, orders, selectedSymbol, baskets]);

  // Build authoritative ticker map snapshot on each tick batch
  const tickersMap = useMemo(() => {
    void tickVersion;
    const m = new Map<string, MarketTicker>();
    for (const t of MarketDataService.getAllTickers()) {
      m.set(t.symbol, t);
    }
    return m;
  }, [tickVersion]);

  const futuresTickers = useMemo(() => {
    void tickVersion;
    return MarketDataService.getFuturesTickers();
  }, [tickVersion]);

  const getTicker = useCallback((symbol: string) => tickersMap.get(symbol.toUpperCase()), [tickersMap]);

  const openPositions = useMemo(() => positions.filter((p) => p.status === 'open' && p.quantity > 0), [positions]);
  const closedPositions = useMemo(() => positions.filter((p) => p.status === 'closed'), [positions]);
  const pendingOrders = useMemo(() => orders.filter((o) => o.status === 'pending'), [orders]);

  const accountSummary = useMemo(
    () => calculateAccountSummary(account, positions, tickersMap),
    [account, positions, tickersMap],
  );

  const riskSnapshot = useMemo(
    () => computePortfolioRisk(openPositions, tickersMap, accountSummary),
    [openPositions, tickersMap, accountSummary],
  );

  // Automatic SL/TP/Trailing Stop/Liquidation & pending order evaluator (every 2s when signed in)
  useEffect(() => {
    if (!account || (openPositions.length === 0 && pendingOrders.length === 0)) return;
    const timer = setInterval(async () => {
      if (evaluatingRef.current) return;
      evaluatingRef.current = true;
      try {
        const events = await evaluateLiveTriggers(account, positions, orders);
        for (const ev of events) {
          pushToast(ev.includes('LIQUIDATED') ? 'error' : 'info', 'Trigger Executed', ev);
        }
      } catch (err) {
        console.error('Trigger monitor error:', err);
      } finally {
        evaluatingRef.current = false;
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [account, positions, orders, openPositions.length, pendingOrders.length, pushToast]);

  const refreshBalance = useCallback(async () => {
    await MarketDataService.refreshCoreTickers();
    setTickVersion((v) => v + 1);
    pushToast(
      'success',
      'Balance Refreshed',
      account
        ? `Equity recalculated from live Delta mark prices.`
        : 'Market data refreshed.',
    );
  }, [account, pushToast]);

  const placeOrder = useCallback(
    async (req: OrderRequest) => {
      if (!requireAuth() || !account) return { ok: false, message: 'Sign in required.' };
      try {
        const res = await executePaperOrder(account, positions, req);
        pushToast(res.ok ? 'success' : 'error', res.ok ? 'Order Executed' : 'Order Rejected', res.message);
        return { ok: res.ok, message: res.message };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Execution error';
        pushToast('error', 'Order Failed', msg);
        return { ok: false, message: msg };
      }
    },
    [account, positions, requireAuth, pushToast],
  );

  const closePosition = useCallback(
    async (position: PaperPosition, fraction: number) => {
      if (!requireAuth() || !account) return;
      try {
        const res = await closePositionFraction(account, position, fraction, 'close');
        pushToast(res.ok ? 'success' : 'error', res.ok ? 'Position Updated' : 'Close Failed', res.message);
      } catch (err) {
        pushToast('error', 'Close Failed', err instanceof Error ? err.message : 'Unknown error');
      }
    },
    [account, requireAuth, pushToast],
  );

  const closeHedgePortfolio = useCallback(
    async (hedgeId: string) => {
      if (!requireAuth() || !account) return;
      const legs = openPositions.filter((p) => p.hedgeId === hedgeId);
      if (legs.length === 0) return;
      let closedCount = 0;
      let runningAccount = account;
      for (const leg of legs) {
        const res = await closePositionFraction(runningAccount, leg, 1, 'close');
        if (res.ok) {
          closedCount += 1;
        }
      }
      await commitExecutionBatch(account.uid, {
        hedgesToUpdate: [{ id: hedgeId, patch: { status: 'closed' } }],
      });
      pushToast('success', 'Hedge Portfolio Closed', `Closed ${closedCount} leg(s) in portfolio.`);
    },
    [account, openPositions, requireAuth, pushToast],
  );

  const cancelOrder = useCallback(
    async (orderId: string) => {
      if (!requireAuth() || !account) return;
      await commitExecutionBatch(account.uid, {
        ordersToUpdate: [{ id: orderId, patch: { status: 'cancelled', note: 'Cancelled by user' } }],
      });
      pushToast('info', 'Order Cancelled', 'Pending order removed.');
    },
    [account, requireAuth, pushToast],
  );

  const updatePositionSlTp = useCallback(
    async (
      positionId: string,
      patch: { stopLoss?: number; takeProfit?: number; trailingStopPct?: number; triggerType?: 'mark' | 'last' },
    ) => {
      if (!requireAuth() || !account) return;
      await commitExecutionBatch(account.uid, {
        positionsToUpdate: [{ id: positionId, patch }],
      });
      pushToast('success', 'SL / TP Updated', 'Protection parameters saved and actively monitored.');
    },
    [account, requireAuth, pushToast],
  );

  const executeStrategy = useCallback(
    async (
      name: string,
      legs: StrategyLeg[],
      futuresLegs?: Array<{ symbol: string; side: 'buy' | 'sell'; quantity: number; leverage: number }>,
    ) => {
      if (!requireAuth() || !account) return { ok: false, message: 'Sign in required.' };
      try {
        const res = await executeMultiLegStrategy(account, positions, name, legs, futuresLegs);
        pushToast(res.ok ? 'success' : 'error', res.ok ? 'Strategy Executed' : 'Strategy Failed', res.message);
        return { ok: res.ok, message: res.message };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Strategy execution failed';
        pushToast('error', 'Strategy Error', msg);
        return { ok: false, message: msg };
      }
    },
    [account, positions, requireAuth, pushToast],
  );

  const saveStrategy = useCallback(
    async (name: string, templateId: string, underlying: string, legs: StrategyLeg[], notes?: string) => {
      if (!requireAuth() || !account) return;
      const now = new Date().toISOString();
      const doc: SavedStrategy = {
        id: generateId('str'),
        ownerId: account.uid,
        name: name.trim().slice(0, 100) || 'Custom Strategy',
        templateId,
        underlying,
        legs,
        notes: notes?.slice(0, 300),
        createdAt: now,
        updatedAt: now,
      };
      await saveStrategyDoc(account.uid, doc);
      pushToast('success', 'Strategy Saved', `"${doc.name}" saved to your account.`);
    },
    [account, requireAuth, pushToast],
  );

  const removeStrategy = useCallback(
    async (strategyId: string) => {
      if (!requireAuth() || !account) return;
      await deleteStrategyDoc(account.uid, strategyId);
      pushToast('info', 'Strategy Deleted', 'Saved strategy removed.');
    },
    [account, requireAuth, pushToast],
  );

  const createHedgeGroup = useCallback(
    async (name: string, description: string, positionIds: string[]) => {
      if (!requireAuth() || !account || positionIds.length === 0) return;
      const now = new Date().toISOString();
      const hedgeId = generateId('hdg');
      const hedge: HedgePortfolio = {
        id: hedgeId,
        ownerId: account.uid,
        name: name.trim().slice(0, 100) || 'Named Hedge',
        description: description.trim().slice(0, 240),
        status: 'active',
        createdAt: now,
        updatedAt: now,
      };
      await saveHedgeDoc(account.uid, hedge);
      await commitExecutionBatch(account.uid, {
        positionsToUpdate: positionIds.map((id) => ({ id, patch: { hedgeId, strategyName: hedge.name } })),
      });
      pushToast('success', 'Hedge Portfolio Created', `Grouped ${positionIds.length} position(s) into "${hedge.name}".`);
    },
    [account, requireAuth, pushToast],
  );

  const savePreferences = useCallback(
    async (patch: Partial<Pick<UserAccount, 'displayName' | 'defaultLeverage' | 'slippageBps' | 'triggerPriceType'>>) => {
      if (!requireAuth() || !account) return;
      await updateAccountPreferences(account.uid, patch);
      pushToast('success', 'Settings Saved', 'Trading preferences updated.');
    },
    [account, requireAuth, pushToast],
  );

  const resetAccount = useCallback(async () => {
    if (!requireAuth() || !account) return;
    await resetUserPaperAccount(account.uid);
    pushToast('info', 'Account Reset', 'Virtual balance restored to $10,000.00 USDT.');
  }, [account, requireAuth, pushToast]);

  // --- Basket Management Actions ---
  const createBasket = useCallback(
    (name: string) => {
      const cleanName = name.trim().slice(0, 60) || `Basket ${baskets.length + 1}`;
      const next = createDefaultBasket(cleanName);
      setBaskets((prev) => [...prev, next]);
      setActiveBasketId(next.id);
      setBasketOpen(true);
      setBasketMinimized(false);
      pushToast('success', 'Basket Created', `"${cleanName}" is ready for Futures & Options orders.`);
    },
    [baskets.length, pushToast],
  );

  const renameBasket = useCallback((id: string, name: string) => {
    const cleanName = name.trim().slice(0, 60);
    if (!cleanName) return;
    const now = new Date().toISOString();
    setBaskets((prev) => prev.map((b) => (b.id === id ? { ...b, name: cleanName, updatedAt: now } : b)));
  }, []);

  const deleteBasket = useCallback(
    (id: string) => {
      setBaskets((prev) => {
        const remaining = prev.filter((b) => b.id !== id);
        if (remaining.length === 0) {
          const fresh = createDefaultBasket('BTC Hedge Basket');
          setActiveBasketId(fresh.id);
          return [fresh];
        }
        if (activeBasketId === id) {
          setActiveBasketId(remaining[0].id);
        }
        return remaining;
      });
      pushToast('info', 'Basket Deleted', 'Order basket removed.');
    },
    [activeBasketId, pushToast],
  );

  const addBasketLeg = useCallback(
    (input: Omit<BasketLeg, 'id'>) => {
      const safeQty = Math.max(1, Math.floor(Number(input.quantity) || 1));
      const safeLev = input.instrumentType === 'perpetual_futures' ? Math.max(1, Math.floor(Number(input.leverage) || 1)) : 1;
      const now = new Date().toISOString();
      let merged = false;

      setBaskets((prev) => {
        const targetId = prev.some((b) => b.id === activeBasketId) ? activeBasketId : prev[0]?.id;
        return prev.map((b) => {
          if (b.id !== targetId) return b;
          const existingIdx = b.legs.findIndex((l) => l.symbol === input.symbol && l.side === input.side);
          if (existingIdx >= 0) {
            merged = true;
            const nextLegs = [...b.legs];
            const prevLeg = nextLegs[existingIdx];
            nextLegs[existingIdx] = {
              ...prevLeg,
              quantity: prevLeg.quantity + safeQty,
              leverage: safeLev,
            };
            return { ...b, legs: nextLegs, updatedAt: now };
          }
          const newLeg: BasketLeg = {
            ...input,
            id: generateId('blg'),
            quantity: safeQty,
            leverage: safeLev,
          };
          return { ...b, legs: [...b.legs, newLeg], updatedAt: now };
        });
      });

      MarketDataService.ensureSubscribed([input.symbol]);
      setBasketOpen(true);
      setBasketMinimized(false);
      pushToast(
        'success',
        merged ? 'Basket Leg Updated' : 'Added to Basket',
        `${input.side.toUpperCase()} ${safeQty} ${input.symbol}${input.instrumentType === 'perpetual_futures' ? ` (${safeLev}x)` : ''} in "${activeBasket.name}".`,
      );
    },
    [activeBasketId, activeBasket.name, pushToast],
  );

  const updateBasketLeg = useCallback(
    (legId: string, patch: Partial<Pick<BasketLeg, 'side' | 'quantity' | 'leverage'>>) => {
      const now = new Date().toISOString();
      setBaskets((prev) =>
        prev.map((b) => {
          if (b.id !== activeBasket.id) return b;
          return {
            ...b,
            updatedAt: now,
            legs: b.legs.map((l) => {
              if (l.id !== legId) return l;
              const ticker = MarketDataService.getTicker(l.symbol);
              const maxLev = ticker?.maxLeverage ?? 200;
              return {
                ...l,
                side: patch.side ?? l.side,
                quantity: patch.quantity !== undefined ? Math.max(1, Math.floor(patch.quantity) || 1) : l.quantity,
                leverage:
                  l.instrumentType === 'perpetual_futures' && patch.leverage !== undefined
                    ? Math.min(maxLev, Math.max(1, Math.floor(patch.leverage) || 1))
                    : l.leverage,
              };
            }),
          };
        }),
      );
    },
    [activeBasket.id],
  );

  const removeBasketLeg = useCallback(
    (legId: string) => {
      const now = new Date().toISOString();
      setBaskets((prev) =>
        prev.map((b) =>
          b.id === activeBasket.id ? { ...b, updatedAt: now, legs: b.legs.filter((l) => l.id !== legId) } : b,
        ),
      );
    },
    [activeBasket.id],
  );

  const clearActiveBasket = useCallback(() => {
    const now = new Date().toISOString();
    setBaskets((prev) =>
      prev.map((b) => (b.id === activeBasket.id ? { ...b, updatedAt: now, legs: [] } : b)),
    );
  }, [activeBasket.id]);

  const executeActiveBasket = useCallback(async () => {
    if (!requireAuth() || !account) return { ok: false, message: 'Sign in required.' };
    if (activeBasket.legs.length === 0) {
      pushToast('warning', 'Empty Basket', 'Add at least one Future or Option leg first.');
      return { ok: false, message: 'Basket is empty.' };
    }

    const optionLegs: StrategyLeg[] = [];
    const futuresLegs: Array<{ symbol: string; side: 'buy' | 'sell'; quantity: number; leverage: number }> = [];

    for (const leg of activeBasket.legs) {
      if (leg.instrumentType === 'perpetual_futures') {
        futuresLegs.push({
          symbol: leg.symbol,
          side: leg.side,
          quantity: leg.quantity,
          leverage: leg.leverage,
        });
      } else {
        const ticker = MarketDataService.getTicker(leg.symbol);
        const refPrice =
          leg.side === 'buy'
            ? (ticker?.bestAsk ?? ticker?.markPrice ?? ticker?.ltp ?? 0)
            : (ticker?.bestBid ?? ticker?.markPrice ?? ticker?.ltp ?? 0);
        optionLegs.push({
          id: leg.id,
          side: leg.side,
          optionType: leg.instrumentType === 'call_options' ? 'call' : 'put',
          symbol: leg.symbol,
          strike: ticker?.strike ?? leg.strike ?? 0,
          expiryCode: ticker?.expiryCode ?? leg.expiryCode ?? '',
          expiryLabel: ticker?.expiryLabel ?? leg.expiryLabel ?? '',
          quantity: leg.quantity,
          entryPrice: refPrice,
          contractValue: ticker?.contractValue ?? leg.contractValue,
          iv: ticker?.ivMark ?? 0,
          greeks: ticker?.greeks ?? {
            delta: null,
            gamma: null,
            theta: null,
            vega: null,
            isEstimated: true,
          },
        });
      }
    }

    try {
      const res = await executeMultiLegStrategy(account, positions, activeBasket.name, optionLegs, futuresLegs);
      if (res.ok) {
        clearActiveBasket();
        setBasketMinimized(true);
        pushToast(
          'success',
          'Basket Executed at Market',
          `${activeBasket.legs.length} leg(s) placed in "${activeBasket.name}". View combined P&L in Positions → Hedged Portfolios.`,
        );
      } else {
        pushToast('error', 'Basket Rejected', res.message);
      }
      return { ok: res.ok, message: res.message };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Basket execution error';
      pushToast('error', 'Basket Failed', msg);
      return { ok: false, message: msg };
    }
  }, [account, positions, activeBasket, requireAuth, pushToast, clearActiveBasket]);

  const value: TradingContextValue = {
    activeTab,
    setActiveTab,
    selectedSymbol,
    setSelectedSymbol,
    selectedOptionUnderlying,
    setSelectedOptionUnderlying,
    authUser,
    authReady,
    account,
    authModalOpen,
    setAuthModalOpen,
    accountModalOpen,
    setAccountModalOpen,
    feedSnapshot,
    tickVersion,
    tickersMap,
    futuresTickers,
    getTicker,
    positions,
    openPositions,
    closedPositions,
    orders,
    pendingOrders,
    trades,
    strategies,
    hedges,
    accountSummary,
    riskSnapshot,
    refreshBalance,
    placeOrder,
    closePosition,
    closeHedgePortfolio,
    cancelOrder,
    updatePositionSlTp,
    executeStrategy,
    saveStrategy,
    removeStrategy,
    createHedgeGroup,
    savePreferences,
    resetAccount,
    baskets,
    activeBasketId,
    activeBasket,
    basketOpen,
    basketMinimized,
    setActiveBasketId,
    setBasketOpen,
    setBasketMinimized,
    createBasket,
    renameBasket,
    deleteBasket,
    addBasketLeg,
    updateBasketLeg,
    removeBasketLeg,
    clearActiveBasket,
    executeActiveBasket,
    toasts,
    pushToast,
    dismissToast,
    requireAuth,
  };

  return <TradingContext.Provider value={value}>{children}</TradingContext.Provider>;
};

export function useTrading(): TradingContextValue {
  const ctx = useContext(TradingContext);
  if (!ctx) throw new Error('useTrading must be used inside TradingProvider');
  return ctx;
}
