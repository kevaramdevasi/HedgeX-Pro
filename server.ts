import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '256kb' }));

// Delta Exchange REST bases (India endpoint provides BTC, ETH, SOL, XAUT, PAXG, SILVER, SLVON + full Options chains)
const DELTA_BASES = [
  'https://api.india.delta.exchange',
  'https://api.delta.exchange',
];

const SYMBOL_RE = /^[A-Z0-9._-]{2,40}$/;
const UNDERLYING_RE = /^[A-Z0-9]{2,12}$/;
const RESOLUTION_ALLOWLIST = new Set(['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '1d', '1D', '1w']);

interface CacheEntry {
  expiresAt: number;
  payload: unknown;
  sourceBase: string;
}

const cache = new Map<string, CacheEntry>();

async function fetchDeltaJson(endpointPath: string, ttlMs: number): Promise<{ data: unknown; sourceBase: string; cached: boolean }> {
  const now = Date.now();
  const hit = cache.get(endpointPath);
  if (hit && hit.expiresAt > now) {
    return { data: hit.payload, sourceBase: hit.sourceBase, cached: true };
  }

  let lastError: unknown = null;
  for (const base of DELTA_BASES) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    try {
      const url = `${base}${endpointPath}`;
      const res = await fetch(url, {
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
      const json = (await res.json()) as { success?: boolean; result?: unknown };
      if (json && json.success === false) {
        lastError = new Error(`Delta API returned success=false from ${base}`);
        continue;
      }
      cache.set(endpointPath, { expiresAt: now + ttlMs, payload: json, sourceBase: base });
      return { data: json, sourceBase: base, cached: false };
    } catch (err) {
      lastError = err;
    } finally {
      clearTimeout(timer);
    }
  }

  // Return stale cache if available during transient upstream issues
  if (hit) {
    return { data: hit.payload, sourceBase: hit.sourceBase, cached: true };
  }

  throw lastError instanceof Error ? lastError : new Error('Upstream Delta Exchange API unavailable');
}

app.get('/api/delta/health', async (_req: Request, res: Response) => {
  res.json({
    ok: true,
    timestamp: Date.now(),
    primaryRest: DELTA_BASES[0],
    wsEndpoint: 'wss://socket.india.delta.exchange',
  });
});

app.get('/api/delta/tickers', async (req: Request, res: Response) => {
  try {
    const contractTypesRaw = typeof req.query.contract_types === 'string' ? req.query.contract_types : '';
    const underlyingRaw = typeof req.query.underlying_asset_symbols === 'string' ? req.query.underlying_asset_symbols : '';

    const params = new URLSearchParams();
    if (contractTypesRaw && /^[a-z_,]{3,120}$/.test(contractTypesRaw)) {
      params.set('contract_types', contractTypesRaw);
    }
    if (underlyingRaw && /^[A-Z0-9,]{2,60}$/.test(underlyingRaw)) {
      params.set('underlying_asset_symbols', underlyingRaw);
    }
    const qs = params.toString();
    const endpoint = `/v2/tickers${qs ? `?${qs}` : ''}`;
    const { data, sourceBase, cached } = await fetchDeltaJson(endpoint, 2500);
    res.json({ ...(data as Record<string, unknown>), meta: { sourceBase, cached, fetchedAt: Date.now() } });
  } catch (err) {
    console.error('Delta tickers proxy error:', err);
    res.status(502).json({ success: false, error: 'Delta Exchange ticker feed temporarily unavailable.' });
  }
});

app.get('/api/delta/options/:underlying', async (req: Request, res: Response) => {
  const underlying = String(req.params.underlying || '').toUpperCase();
  if (!UNDERLYING_RE.test(underlying)) {
    res.status(400).json({ success: false, error: 'Invalid underlying asset symbol.' });
    return;
  }
  try {
    const endpoint = `/v2/tickers?contract_types=call_options,put_options&underlying_asset_symbols=${encodeURIComponent(underlying)}`;
    const { data, sourceBase, cached } = await fetchDeltaJson(endpoint, 3000);
    res.json({ ...(data as Record<string, unknown>), meta: { sourceBase, cached, fetchedAt: Date.now() } });
  } catch (err) {
    console.error('Delta options proxy error:', err);
    res.status(502).json({ success: false, error: `Options data unavailable for ${underlying}.` });
  }
});

app.get('/api/delta/products', async (req: Request, res: Response) => {
  try {
    const contractTypesRaw = typeof req.query.contract_types === 'string' ? req.query.contract_types : 'perpetual_futures,futures';
    const params = new URLSearchParams();
    if (/^[a-z_,]{3,120}$/.test(contractTypesRaw)) {
      params.set('contract_types', contractTypesRaw);
    }
    params.set('states', 'live');
    const endpoint = `/v2/products?${params.toString()}`;
    const { data, sourceBase, cached } = await fetchDeltaJson(endpoint, 60000);
    res.json({ ...(data as Record<string, unknown>), meta: { sourceBase, cached, fetchedAt: Date.now() } });
  } catch (err) {
    console.error('Delta products proxy error:', err);
    res.status(502).json({ success: false, error: 'Product metadata temporarily unavailable.' });
  }
});

app.get('/api/delta/product/:symbol', async (req: Request, res: Response) => {
  const symbol = String(req.params.symbol || '').toUpperCase();
  if (!SYMBOL_RE.test(symbol)) {
    res.status(400).json({ success: false, error: 'Invalid product symbol.' });
    return;
  }
  try {
    const endpoint = `/v2/products/${encodeURIComponent(symbol)}`;
    const { data, sourceBase, cached } = await fetchDeltaJson(endpoint, 60000);
    res.json({ ...(data as Record<string, unknown>), meta: { sourceBase, cached, fetchedAt: Date.now() } });
  } catch (err) {
    console.error('Delta product detail proxy error:', err);
    res.status(502).json({ success: false, error: `Product details unavailable for ${symbol}.` });
  }
});

app.get('/api/delta/orderbook/:symbol', async (req: Request, res: Response) => {
  const symbol = String(req.params.symbol || '').toUpperCase();
  if (!SYMBOL_RE.test(symbol)) {
    res.status(400).json({ success: false, error: 'Invalid symbol.' });
    return;
  }
  const depthRaw = Number(req.query.depth ?? 15);
  const depth = Number.isFinite(depthRaw) ? Math.min(Math.max(Math.round(depthRaw), 5), 50) : 15;
  try {
    const endpoint = `/v2/l2orderbook/${encodeURIComponent(symbol)}?depth=${depth}`;
    const { data, sourceBase, cached } = await fetchDeltaJson(endpoint, 1500);
    res.json({ ...(data as Record<string, unknown>), meta: { sourceBase, cached, fetchedAt: Date.now() } });
  } catch (err) {
    console.error('Delta orderbook proxy error:', err);
    res.status(502).json({ success: false, error: `Order book unavailable for ${symbol}.` });
  }
});

app.get('/api/delta/candles', async (req: Request, res: Response) => {
  const symbol = String(req.query.symbol || 'BTCUSD').toUpperCase();
  const resolutionRaw = String(req.query.resolution || '15m');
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
  const endNum = Number(req.query.end ?? nowSec);
  const startNum = Number(req.query.start ?? endNum - (durationMap[resolution] ?? 86400 * 7));
  const end = Number.isFinite(endNum) ? Math.floor(endNum) : nowSec;
  const start = Number.isFinite(startNum) && startNum < end ? Math.floor(startNum) : end - 86400 * 7;

  try {
    const endpoint = `/v2/history/candles?resolution=${encodeURIComponent(resolution)}&symbol=${encodeURIComponent(symbol)}&start=${start}&end=${end}`;
    const ttl = resolution === '1m' || resolution === '5m' ? 4000 : 12000;
    const { data, sourceBase, cached } = await fetchDeltaJson(endpoint, ttl);
    res.json({ ...(data as Record<string, unknown>), meta: { sourceBase, cached, fetchedAt: Date.now() } });
  } catch (err) {
    console.error('Delta candles proxy error:', err);
    res.status(502).json({ success: false, error: `Historical candles unavailable for ${symbol}.` });
  }
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';
  const PORT = Number(process.env.PORT || 3000);

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (req: Request, res: Response) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'Not found' });
        return;
      }
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(500).send('Build output missing.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`HedgeX Pro server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
