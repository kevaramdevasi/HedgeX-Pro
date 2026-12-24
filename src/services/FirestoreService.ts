import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from '../lib/firebase.ts';
import type {
  HedgePortfolio,
  PaperOrder,
  PaperPosition,
  PaperTrade,
  SavedStrategy,
  UserAccount,
} from '../types/trading.ts';
import { DEFAULT_INITIAL_BALANCE } from './PortfolioManager.ts';

function stripUndefined<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}

function makeTraderId(uid: string): string {
  const clean = uid.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 8) || 'USER';
  return `HX-${clean}`;
}

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export async function ensureUserAccount(user: User): Promise<UserAccount> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const data = snap.data() as UserAccount;
      // Rotate daily baseline if day changed without modifying balance/history
      const today = todayIsoDate();
      if (data.dailyStartDate !== today) {
        const updated = {
          dailyStartDate: today,
          dailyStartEquity: Math.max(0, data.walletBalance),
          updatedAt: new Date().toISOString(),
        };
        await updateDoc(ref, updated);
        return { ...data, ...updated };
      }
      return data;
    }

    const now = new Date().toISOString();
    const fresh: UserAccount = {
      uid: user.uid,
      email: (user.email ?? 'trader@hedgex.local').slice(0, 200),
      displayName: (user.displayName ?? user.email?.split('@')[0] ?? 'Trader').slice(0, 100),
      traderId: makeTraderId(user.uid),
      initialBalance: DEFAULT_INITIAL_BALANCE,
      walletBalance: DEFAULT_INITIAL_BALANCE,
      realizedPnl: 0,
      totalFeesPaid: 0,
      totalFundingPaid: 0,
      peakEquity: DEFAULT_INITIAL_BALANCE,
      dailyStartEquity: DEFAULT_INITIAL_BALANCE,
      dailyStartDate: todayIsoDate(),
      defaultLeverage: 10,
      slippageBps: 2,
      triggerPriceType: 'mark',
      takerFeeRate: 0.0005,
      makerFeeRate: 0.0002,
      createdAt: now,
      updatedAt: now,
    };
    await setDoc(ref, fresh);
    return fresh;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export function subscribeUserAccount(uid: string, cb: (acc: UserAccount | null) => void): Unsubscribe {
  const path = `users/${uid}`;
  return onSnapshot(
    doc(db, 'users', uid),
    (snap) => cb(snap.exists() ? (snap.data() as UserAccount) : null),
    (err) => handleFirestoreError(err, OperationType.GET, path),
  );
}

export function subscribePositions(uid: string, cb: (items: PaperPosition[]) => void): Unsubscribe {
  const path = `users/${uid}/positions`;
  const q = query(collection(db, 'users', uid, 'positions'), orderBy('updatedAt', 'desc'), limit(200));
  return onSnapshot(
    q,
    (snap) => cb(snap.docs.map((d) => d.data() as PaperPosition)),
    (err) => handleFirestoreError(err, OperationType.LIST, path),
  );
}

export function subscribeOrders(uid: string, cb: (items: PaperOrder[]) => void): Unsubscribe {
  const path = `users/${uid}/orders`;
  const q = query(collection(db, 'users', uid, 'orders'), orderBy('createdAt', 'desc'), limit(200));
  return onSnapshot(
    q,
    (snap) => cb(snap.docs.map((d) => d.data() as PaperOrder)),
    (err) => handleFirestoreError(err, OperationType.LIST, path),
  );
}

export function subscribeTrades(uid: string, cb: (items: PaperTrade[]) => void): Unsubscribe {
  const path = `users/${uid}/trades`;
  const q = query(collection(db, 'users', uid, 'trades'), orderBy('executedAt', 'desc'), limit(200));
  return onSnapshot(
    q,
    (snap) => cb(snap.docs.map((d) => d.data() as PaperTrade)),
    (err) => handleFirestoreError(err, OperationType.LIST, path),
  );
}

export function subscribeStrategies(uid: string, cb: (items: SavedStrategy[]) => void): Unsubscribe {
  const path = `users/${uid}/strategies`;
  const q = query(collection(db, 'users', uid, 'strategies'), orderBy('updatedAt', 'desc'), limit(100));
  return onSnapshot(
    q,
    (snap) => cb(snap.docs.map((d) => d.data() as SavedStrategy)),
    (err) => handleFirestoreError(err, OperationType.LIST, path),
  );
}

export function subscribeHedges(uid: string, cb: (items: HedgePortfolio[]) => void): Unsubscribe {
  const path = `users/${uid}/hedges`;
  const q = query(collection(db, 'users', uid, 'hedges'), orderBy('updatedAt', 'desc'), limit(100));
  return onSnapshot(
    q,
    (snap) => cb(snap.docs.map((d) => d.data() as HedgePortfolio)),
    (err) => handleFirestoreError(err, OperationType.LIST, path),
  );
}

export async function updateAccountPreferences(
  uid: string,
  patch: Partial<Pick<UserAccount, 'displayName' | 'defaultLeverage' | 'slippageBps' | 'triggerPriceType'>>,
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      ...stripUndefined(patch),
      updatedAt: new Date().toISOString(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function commitExecutionBatch(
  uid: string,
  ops: {
    accountPatch?: Partial<UserAccount>;
    positionsToSet?: PaperPosition[];
    positionsToUpdate?: Array<{ id: string; patch: Partial<PaperPosition> }>;
    ordersToSet?: PaperOrder[];
    ordersToUpdate?: Array<{ id: string; patch: Partial<PaperOrder> }>;
    tradesToSet?: PaperTrade[];
    hedgesToSet?: HedgePortfolio[];
    hedgesToUpdate?: Array<{ id: string; patch: Partial<HedgePortfolio> }>;
  },
): Promise<void> {
  const path = `users/${uid}/batch`;
  try {
    const batch = writeBatch(db);
    const now = new Date().toISOString();

    if (ops.accountPatch) {
      batch.update(doc(db, 'users', uid), {
        ...stripUndefined(ops.accountPatch as Record<string, unknown>),
        updatedAt: now,
      });
    }
    for (const pos of ops.positionsToSet ?? []) {
      batch.set(doc(db, 'users', uid, 'positions', pos.id), stripUndefined({ ...pos, updatedAt: now }));
    }
    for (const { id, patch } of ops.positionsToUpdate ?? []) {
      batch.update(doc(db, 'users', uid, 'positions', id), stripUndefined({ ...patch, updatedAt: now }));
    }
    for (const ord of ops.ordersToSet ?? []) {
      batch.set(doc(db, 'users', uid, 'orders', ord.id), stripUndefined({ ...ord, updatedAt: now }));
    }
    for (const { id, patch } of ops.ordersToUpdate ?? []) {
      batch.update(doc(db, 'users', uid, 'orders', id), stripUndefined({ ...patch, updatedAt: now }));
    }
    for (const tr of ops.tradesToSet ?? []) {
      batch.set(doc(db, 'users', uid, 'trades', tr.id), stripUndefined({ ...tr }));
    }
    for (const h of ops.hedgesToSet ?? []) {
      batch.set(doc(db, 'users', uid, 'hedges', h.id), stripUndefined({ ...h, updatedAt: now }));
    }
    for (const { id, patch } of ops.hedgesToUpdate ?? []) {
      batch.update(doc(db, 'users', uid, 'hedges', id), stripUndefined({ ...patch, updatedAt: now }));
    }

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function saveStrategyDoc(uid: string, strategy: SavedStrategy): Promise<void> {
  const path = `users/${uid}/strategies/${strategy.id}`;
  try {
    await setDoc(doc(db, 'users', uid, 'strategies', strategy.id), stripUndefined({ ...strategy }));
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteStrategyDoc(uid: string, strategyId: string): Promise<void> {
  const path = `users/${uid}/strategies/${strategyId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'strategies', strategyId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function saveHedgeDoc(uid: string, hedge: HedgePortfolio): Promise<void> {
  const path = `users/${uid}/hedges/${hedge.id}`;
  try {
    await setDoc(doc(db, 'users', uid, 'hedges', hedge.id), stripUndefined({ ...hedge }));
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function resetUserPaperAccount(uid: string): Promise<void> {
  const path = `users/${uid}`;
  try {
    const subcollections = ['positions', 'orders', 'trades', 'hedges'];
    for (const sub of subcollections) {
      const snap = await getDocs(query(collection(db, 'users', uid, sub), limit(500)));
      if (!snap.empty) {
        const b = writeBatch(db);
        for (const d of snap.docs) {
          b.delete(d.ref);
        }
        await b.commit();
      }
    }
    await updateDoc(doc(db, 'users', uid), {
      walletBalance: DEFAULT_INITIAL_BALANCE,
      realizedPnl: 0,
      totalFeesPaid: 0,
      totalFundingPaid: 0,
      peakEquity: DEFAULT_INITIAL_BALANCE,
      dailyStartEquity: DEFAULT_INITIAL_BALANCE,
      dailyStartDate: todayIsoDate(),
      updatedAt: new Date().toISOString(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}
