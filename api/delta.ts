const DELTA_BASES = [
  'https://api.india.delta.exchange',
  'https://api.delta.exchange',
];

const SYMBOL_RE = /^[A-Z0-9._-]{2,40}$/;
const UNDERLYING_RE = /^[A-Z0-9]{2,12}$/;
const RESOLUTION_ALLOWLIST = new Set(['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '1d', '1D', '1w']);

interface MinimalReq {
  url?: string;
  query?: Record<string, string | string[] | undefined>;
}

interface MinimalRes {
  setHeader(name: string, value: string): void;
  status(code: number): MinimalRes;
  json(body: unknown): void;
  end(): void;
}

function getQueryParam(req: MinimalReq, key: string): string {
  const fromQuery = req.query?.[key];
  if (typeof fromQuery === 'string') return fromQuery;
  if (Array.isArray(fromQuery) && typeof fromQuery[0] === 'string') return fromQuery[0];
  if (req.url) {
    try {
      const u = new URL(req.url, 'https://localhost');
      return u.searchParams.get(key) ?? '';
    } catch {
      return '';
    }
  }
  return '';
}

async function fetchUpstream(endpointPath: string): Promise<{ data: unknown; sourceBase: string }> {
  let lastError: unknown = null;
  for (const base of DELTA_BASES) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    try {
      const res = await fetch(`${base}${endpointPath}`, {
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
          'User-Agent': 'HedgeX-Pro/1.0',
        },
      });
      if (!res.ok) {
        lastError = new Error(`HTTP ${res.status} from ${base}`);
        continue;
      }
      const json = (await res.json()) as { success?: boolean };
      if (json && json.success === false) {
        lastError = new Error(`Delta API returned success=false from ${base}`);
        continue;
      }
      return { data: json, sourceBase: base };
    } catch (err) {
      lastError = err;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Upstream Delta Exchange API unavailable');
}

export default async function handler(req: MinimalReq, res: MinimalRes) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  // Extract route path from ?path=... (via vercel.json rewrite) or req.url pathname
  let routePath = getQueryParam(req, 'path').replace(/^\/+/, '');
  if (!routePath && req.url) {
    try {
      const pathname = new URL(req.url, 'https://localhost').pathname;
      routePath = pathname.replace(/^\/api\/delta\/?/, '').replace(/^\/+/, '');
    } catch {
      routePath = '';
    }
  }

  const parts = routePath.split('/').filter(Boolean);
  const head = parts[0] ?? '';

  try {
    if (head === 'health' || head === '') {
      res.status(200).json({
        ok: true,
        timestamp: Date.now(),
        primaryRest: DELTA_BASES[0],
        wsEndpoint: 'wss://socket.india.delta.exchange',
      });
      return;
    }

    if (head === 'tickers') {
      const contractTypesRaw = getQueryParam(req, 'contract_types');
      const underlyingRaw = getQueryParam(req, 'underlying_asset_symbols');
      const params = new URLSearchParams();
      if (contractTypesRaw && /^[a-z_,]{3,120}$/.test(contractTypesRaw)) {
        params.set('contract_types', contractTypesRaw);
      }
      if (underlyingRaw && /^[A-Z0-9,]{2,60}$/.test(underlyingRaw)) {
        params.set('underlying_asset_symbols', underlyingRaw);
      }
      const qs = params.toString();
      const { data, sourceBase } = await fetchUpstream(`/v2/tickers${qs ? `?${qs}` : ''}`);
      res.setHeader('Cache-Control', 's-maxage=2, stale-while-revalidate=6');
      res.status(200).json({ ...(data as Record<string, unknown>), meta: { sourceBase, cached: false, fetchedAt: Date.now() } });
      return;
    }

    if (head === 'options' && parts[1]) {
      const underlying = decodeURIComponent(parts[1]).toUpperCase();
      if (!UNDERLYING_RE.test(underlying)) {
        res.status(400).json({ success: false, error: 'Invalid underlying asset symbol.' });
        return;
      }
      const endpoint = `/v2/tickers?contract_types=call_options,put_options&underlying_asset_symbols=${encodeURIComponent(underlying)}`;
      const { data, sourceBase } = await fetchUpstream(endpoint);
      res.setHeader('Cache-Control', 's-maxage=3, stale-while-revalidate=8');
      res.status(200).json({ ...(data as Record<string, unknown>), meta: { sourceBase, cached: false, fetchedAt: Date.now() } });
      return;
    }

    if (head === 'products') {
      const contractTypesRaw = getQueryParam(req, 'contract_types') || 'perpetual_futures,futures';
      const params = new URLSearchParams();
      if (/^[a-z_,]{3,120}$/.test(contractTypesRaw)) {
        params.set('contract_types', contractTypesRaw);
      }
      params.set('states', 'live');
      const { data, sourceBase } = await fetchUpstream(`/v2/products?${params.toString()}`);
      res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=120');
      res.status(200).json({ ...(data as Record<string, unknown>), meta: { sourceBase, cached: false, fetchedAt: Date.now() } });
      return;
    }

    if (head === 'product' && parts[1]) {
      const symbol = decodeURIComponent(parts[1]).toUpperCase();
      if (!SYMBOL_RE.test(symbol)) {
        res.status(400).json({ success: false, error: 'Invalid product symbol.' });
        return;
      }
      const { data, sourceBase } = await fetchUpstream(`/v2/products/${encodeURIComponent(symbol)}`);
      res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=120');
      res.status(200).json({ ...(data as Record<string, unknown>), meta: { sourceBase, cached: false, fetchedAt: Date.now() } });
      return;
    }

    if (head === 'orderbook' && parts[1]) {
      const symbol = decodeURIComponent(parts[1]).toUpperCase();
      if (!SYMBOL_RE.test(symbol)) {
        res.status(400).json({ success: false, error: 'Invalid symbol.' });
        return;
      }
      const depthRaw = Number(getQueryParam(req, 'depth') || 15);
      const depth = Number.isFinite(depthRaw) ? Math.min(Math.max(Math.round(depthRaw), 5), 50) : 15;
      const { data, sourceBase } = await fetchUpstream(`/v2/l2orderbook/${encodeURIComponent(symbol)}?depth=${depth}`);
      res.setHeader('Cache-Control', 's-maxage=1, stale-while-revalidate=3');
      res.status(200).json({ ...(data as Record<string, unknown>), meta: { sourceBase, cached: false, fetchedAt: Date.now() } });
      return;
    }

    if (head === 'candles') {
      const symbol = (getQueryParam(req, 'symbol') || 'BTCUSD').toUpperCase();
      const resolutionRaw = getQueryParam(req, 'resolution') || '15m';
      if (!SYMBOL_RE.test(symbol)) {
        res.status(400).json({ success: false, error: 'Invalid symbol.' });
        return;
      }
      if (!RESOLUTION_ALLOWLIST.has(resolutionRaw)) {
        res.status(400).json({ success: false, error: 'Invalid candle resolution.' });
        return;
      }
      const resolution = resolutionRaw === '1D' ? '1d' : resolutionRaw;
      const nowSec = Math.floor(Date.now() / 1000);
      const durationMap: Record<string, number> = {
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
      const endNum = Number(getQueryParam(req, 'end') || nowSec);
      const startNum = Number(getQueryParam(req, 'start') || endNum - (durationMap[resolution] ?? 86400 * 7));
      const end = Number.isFinite(endNum) ? Math.floor(endNum) : nowSec;
      const start = Number.isFinite(startNum) && startNum < end ? Math.floor(startNum) : end - 86400 * 7;
      const endpoint = `/v2/history/candles?resolution=${encodeURIComponent(resolution)}&symbol=${encodeURIComponent(symbol)}&start=${start}&end=${end}`;
      const { data, sourceBase } = await fetchUpstream(endpoint);
      res.setHeader('Cache-Control', 's-maxage=4, stale-while-revalidate=10');
      res.status(200).json({ ...(data as Record<string, unknown>), meta: { sourceBase, cached: false, fetchedAt: Date.now() } });
      return;
    }

    res.status(404).json({ success: false, error: 'Unknown Delta proxy route.' });
  } catch (err) {
    console.error('Vercel Delta proxy error:', err);
    res.status(502).json({
      success: false,
      error: err instanceof Error ? err.message : 'Delta Exchange feed temporarily unavailable.',
    });
  }
}
