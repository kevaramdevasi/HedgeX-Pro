export function formatUsd(value: number | null | undefined, decimals = 2, showSign = false): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const sign = showSign && value > 0 ? '+' : value < 0 ? '-' : '';
  const abs = Math.abs(value);
  return `${sign}$${abs.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

export function formatPrice(value: number | null | undefined, tickSize?: number): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  let decimals = 2;
  if (tickSize && tickSize > 0) {
    if (tickSize >= 1) decimals = 0;
    else decimals = Math.min(6, Math.max(2, Math.ceil(-Math.log10(tickSize))));
  } else {
    const abs = Math.abs(value);
    if (abs >= 1000) decimals = 2;
    else if (abs >= 10) decimals = 2;
    else if (abs >= 1) decimals = 3;
    else if (abs >= 0.01) decimals = 4;
    else decimals = 6;
  }
  return value.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function formatCompactUsd(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(1)}K`;
  return `${sign}$${abs.toFixed(0)}`;
}

export function formatPct(value: number | null | undefined, decimals = 2, showSign = true): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const sign = showSign && value > 0 ? '+' : '';
  return `${sign}${value.toFixed(decimals)}%`;
}

export function formatFundingRate(rate: number | null | undefined): string {
  if (rate === null || rate === undefined || !Number.isFinite(rate)) return '—';
  // Delta returns funding rate as percentage already in some fields or decimal in others;
  // empirically BTCUSD funding_rate is ~0.004 (0.004% per 8h) or ~0.01. Display directly with 4 decimals.
  const sign = rate > 0 ? '+' : '';
  return `${sign}${rate.toFixed(4)}%`;
}

export function formatGreek(value: number | null | undefined, decimals = 4): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return value.toFixed(decimals);
}

export function formatTimeAgo(timestampMs: number | null | undefined): string {
  if (!timestampMs) return 'Never';
  const diffSec = Math.max(0, Math.floor((Date.now() - timestampMs) / 1000));
  if (diffSec < 5) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  return new Date(timestampMs).toLocaleTimeString();
}

export function formatDateTime(iso: string | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-US', {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

export function generateId(prefix = 'id'): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : Math.random().toString(36).slice(2, 16);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export function parseOptionSymbol(symbol: string): {
  type: 'call' | 'put';
  underlying: string;
  strike: number;
  expiryCode: string;
  expiryIso: string;
  expiryLabel: string;
} | null {
  // Format: C-BTC-49000-251226 or P-XAUT-3760-251226 (DDMMYY)
  const m = symbol.match(/^([CP])-([A-Z0-9]+)-([0-9.]+)-(\d{6})$/);
  if (!m) return null;
  const [, sideChar, underlying, strikeStr, expiryCode] = m;
  const dd = expiryCode.slice(0, 2);
  const mm = expiryCode.slice(2, 4);
  const yy = expiryCode.slice(4, 6);
  const year = 2000 + Number(yy);
  const expiryIso = `${year}-${mm}-${dd}`;
  const dateObj = new Date(`${expiryIso}T08:00:00Z`);
  const expiryLabel = Number.isNaN(dateObj.getTime())
    ? expiryCode
    : dateObj.toLocaleDateString('en-US', { day: '2-digit', month: 'short', year: '2-digit', timeZone: 'UTC' });
  return {
    type: sideChar === 'C' ? 'call' : 'put',
    underlying,
    strike: Number(strikeStr),
    expiryCode,
    expiryIso,
    expiryLabel,
  };
}

export function yearsToExpiry(expiryIso?: string): number {
  if (!expiryIso) return 7 / 365;
  const target = new Date(`${expiryIso}T08:00:00Z`).getTime();
  if (Number.isNaN(target)) return 7 / 365;
  const diffMs = target - Date.now();
  return Math.max(diffMs / (365.25 * 24 * 3600 * 1000), 1 / (365.25 * 24));
}

export function safeNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

export function clamp(val: number, min: number, max: number): number {
  return Math.min(Math.max(val, min), max);
}

/**
 * Formats an underlying asset quantity (e.g. 0.001 BTC, 0.01 ETH) without floating-point noise.
 */
export function formatAssetUnits(amount: number | null | undefined, underlying?: string): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return '—';
  const abs = Math.abs(amount);
  const decimals = abs >= 100 ? 2 : abs >= 1 ? 3 : abs >= 0.01 ? 4 : 6;
  const clean = Number(amount.toFixed(decimals)).toString();
  return underlying ? `${clean} ${underlying}` : clean;
}

/**
 * Delta Exchange style lot breakdown, e.g. "10 lots = 0.01 BTC".
 */
export function formatLotBreakdown(
  lots: number | null | undefined,
  contractValue: number | null | undefined,
  underlying?: string,
): string {
  const safeLots = lots && Number.isFinite(lots) && lots > 0 ? lots : 0;
  const cv = contractValue && Number.isFinite(contractValue) && contractValue > 0 ? contractValue : 0;
  if (cv <= 0) return `${safeLots} lot${safeLots === 1 ? '' : 's'}`;
  return `${safeLots} lot${safeLots === 1 ? '' : 's'} = ${formatAssetUnits(safeLots * cv, underlying)}`;
}
