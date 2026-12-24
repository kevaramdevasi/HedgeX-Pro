import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type UTCTimestamp,
} from 'lightweight-charts';
import {
  AlignJustify,
  Maximize2,
  Minimize2,
  Minus,
  MousePointer2,
  Square,
  Trash2,
  TrendingUp,
  Type,
  Undo2,
} from 'lucide-react';
import { MarketDataService } from '../services/MarketDataService.ts';
import { useTrading } from '../context/TradingContext.tsx';
import type { CandlePoint } from '../types/trading.ts';
import { formatPrice, generateId } from '../utils/format.ts';

const TIMEFRAMES = ['1m', '5m', '15m', '1h', '4h', '1D'] as const;
type Timeframe = (typeof TIMEFRAMES)[number];

type DrawTool = 'cursor' | 'hline' | 'trendline' | 'rect' | 'fib' | 'note';

interface ChartPoint {
  time: number; // unix seconds
  price: number;
}

interface ChartDrawing {
  id: string;
  tool: Exclude<DrawTool, 'cursor'>;
  color: string;
  p1: ChartPoint;
  p2?: ChartPoint;
  label?: string;
}

const DRAW_COLORS = ['#3987FF', '#00D68F', '#FF4D5A', '#F59E0B', '#E8EDF5'];
const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
const STORAGE_PREFIX = 'hedgex_chart_markings_v1:';

function loadDrawings(symbol: string): ChartDrawing[] {
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + symbol.toUpperCase());
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveDrawings(symbol: string, drawings: ChartDrawing[]): void {
  try {
    localStorage.setItem(STORAGE_PREFIX + symbol.toUpperCase(), JSON.stringify(drawings.slice(-100)));
  } catch {
    // ignore storage quota errors
  }
}

function computeEMA(candles: CandlePoint[], period: number): Array<{ time: UTCTimestamp; value: number }> {
  if (candles.length < period) return [];
  const k = 2 / (period + 1);
  let ema = candles.slice(0, period).reduce((acc, c) => acc + c.close, 0) / period;
  const out: Array<{ time: UTCTimestamp; value: number }> = [
    { time: candles[period - 1].time as UTCTimestamp, value: ema },
  ];
  for (let i = period; i < candles.length; i++) {
    ema = candles[i].close * k + ema * (1 - k);
    out.push({ time: candles[i].time as UTCTimestamp, value: ema });
  }
  return out;
}

function computeBollinger(candles: CandlePoint[], period = 20, mult = 2) {
  const upper: Array<{ time: UTCTimestamp; value: number }> = [];
  const mid: Array<{ time: UTCTimestamp; value: number }> = [];
  const lower: Array<{ time: UTCTimestamp; value: number }> = [];
  for (let i = period - 1; i < candles.length; i++) {
    const slice = candles.slice(i - period + 1, i + 1);
    const mean = slice.reduce((a, c) => a + c.close, 0) / period;
    const variance = slice.reduce((a, c) => a + (c.close - mean) ** 2, 0) / period;
    const std = Math.sqrt(variance);
    const t = candles[i].time as UTCTimestamp;
    mid.push({ time: t, value: mean });
    upper.push({ time: t, value: mean + mult * std });
    lower.push({ time: t, value: mean - mult * std });
  }
  return { upper, mid, lower };
}

interface Props {
  symbol: string;
  height?: number;
}

export const CandleChart: React.FC<Props> = ({ symbol, height = 410 }) => {
  const { getTicker, openPositions } = useTrading();
  const [timeframe, setTimeframe] = useState<Timeframe>('15m');
  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [candlesData, setCandlesData] = useState<CandlePoint[]>([]);
  const [lastCandle, setLastCandle] = useState<{ o: number; h: number; l: number; c: number } | null>(null);

  // Indicators
  const [showEma20, setShowEma20] = useState(true);
  const [showEma50, setShowEma50] = useState(false);
  const [showBb, setShowBb] = useState(false);

  // Drawing / Marking tools state
  const [tool, setTool] = useState<DrawTool>('cursor');
  const [color, setColor] = useState<string>(DRAW_COLORS[0]);
  const [drawings, setDrawings] = useState<ChartDrawing[]>(() => loadDrawings(symbol));
  const [pendingP1, setPendingP1] = useState<ChartPoint | null>(null);
  const [hoverPoint, setHoverPoint] = useState<ChartPoint | null>(null);
  const [noteInput, setNoteInput] = useState<{ point: ChartPoint; text: string } | null>(null);
  const [renderVersion, setRenderVersion] = useState(0);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const ema20Ref = useRef<ISeriesApi<'Line'> | null>(null);
  const ema50Ref = useRef<ISeriesApi<'Line'> | null>(null);
  const bbUpperRef = useRef<ISeriesApi<'Line'> | null>(null);
  const bbMidRef = useRef<ISeriesApi<'Line'> | null>(null);
  const bbLowerRef = useRef<ISeriesApi<'Line'> | null>(null);
  const positionLinesRef = useRef<IPriceLine[]>([]);
  const hlineRefs = useRef<IPriceLine[]>([]);
  const lastCandleTimeRef = useRef<number | null>(null);
  const candlesRef = useRef<CandlePoint[]>([]);
  const [dims, setDims] = useState({ w: 0, h: height });

  const effectiveHeight = expanded ? 620 : height;
  const ticker = getTicker(symbol);

  // Load saved drawings on symbol change
  useEffect(() => {
    setDrawings(loadDrawings(symbol));
    setPendingP1(null);
    setHoverPoint(null);
    setNoteInput(null);
  }, [symbol]);

  useEffect(() => {
    saveDrawings(symbol, drawings);
  }, [symbol, drawings]);

  // Escape key cancels active drawing
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPendingP1(null);
        setHoverPoint(null);
        setNoteInput(null);
        setTool('cursor');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const bumpRender = useCallback(() => setRenderVersion((v) => v + 1), []);

  // Initialize chart once per height change
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = createChart(el, {
      width: el.clientWidth,
      height: effectiveHeight,
      layout: {
        background: { type: ColorType.Solid, color: '#080D14' },
        textColor: '#8995A5',
        fontFamily: 'JetBrains Mono, ui-monospace, monospace',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: 'rgba(255,255,255,0.04)' },
        horzLines: { color: 'rgba(255,255,255,0.04)' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: 'rgba(57,135,255,0.45)', style: LineStyle.Dashed },
        horzLine: { color: 'rgba(57,135,255,0.45)', style: LineStyle.Dashed },
      },
      rightPriceScale: {
        borderColor: 'rgba(255,255,255,0.08)',
        scaleMargins: { top: 0.08, bottom: 0.18 },
      },
      timeScale: {
        borderColor: 'rgba(255,255,255,0.08)',
        timeVisible: true,
        secondsVisible: false,
      },
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#00D68F',
      downColor: '#FF4D5A',
      borderVisible: false,
      wickUpColor: '#00D68F',
      wickDownColor: '#FF4D5A',
    });

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: '',
    });
    volumeSeries.priceScale().applyOptions({
      scaleMargins: { top: 0.84, bottom: 0 },
    });

    const ema20 = chart.addSeries(LineSeries, {
      color: '#F59E0B',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const ema50 = chart.addSeries(LineSeries, {
      color: '#3987FF',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const bbUpper = chart.addSeries(LineSeries, {
      color: 'rgba(137,149,165,0.55)',
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const bbMid = chart.addSeries(LineSeries, {
      color: 'rgba(137,149,165,0.4)',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const bbLower = chart.addSeries(LineSeries, {
      color: 'rgba(137,149,165,0.55)',
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      priceLineVisible: false,
      lastValueVisible: false,
    });

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volumeSeriesRef.current = volumeSeries;
    ema20Ref.current = ema20;
    ema50Ref.current = ema50;
    bbUpperRef.current = bbUpper;
    bbMidRef.current = bbMid;
    bbLowerRef.current = bbLower;

    // Re-project SVG drawings on pan / zoom
    chart.timeScale().subscribeVisibleLogicalRangeChange(bumpRender);
    chart.timeScale().subscribeVisibleTimeRangeChange(bumpRender);

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 0) {
          const w = Math.floor(entry.contentRect.width);
          chart.applyOptions({ width: w });
          setDims({ w, h: effectiveHeight });
          bumpRender();
        }
      }
    });
    ro.observe(el);
    setDims({ w: el.clientWidth, h: effectiveHeight });

    return () => {
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      volumeSeriesRef.current = null;
      ema20Ref.current = null;
      ema50Ref.current = null;
      bbUpperRef.current = null;
      bbMidRef.current = null;
      bbLowerRef.current = null;
      positionLinesRef.current = [];
      hlineRefs.current = [];
    };
  }, [effectiveHeight, bumpRender]);

  // Populate candles + indicators
  const applySeriesData = useCallback(
    (candles: CandlePoint[]) => {
      if (!candleSeriesRef.current || !volumeSeriesRef.current) return;
      candleSeriesRef.current.setData(
        candles.map((c) => ({
          time: c.time as UTCTimestamp,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
        })),
      );
      volumeSeriesRef.current.setData(
        candles.map((c) => ({
          time: c.time as UTCTimestamp,
          value: c.volume,
          color: c.close >= c.open ? 'rgba(0,214,143,0.22)' : 'rgba(255,77,90,0.22)',
        })),
      );
      ema20Ref.current?.setData(showEma20 ? computeEMA(candles, 20) : []);
      ema50Ref.current?.setData(showEma50 ? computeEMA(candles, 50) : []);
      if (showBb && candles.length >= 20) {
        const bb = computeBollinger(candles, 20, 2);
        bbUpperRef.current?.setData(bb.upper);
        bbMidRef.current?.setData(bb.mid);
        bbLowerRef.current?.setData(bb.lower);
      } else {
        bbUpperRef.current?.setData([]);
        bbMidRef.current?.setData([]);
        bbLowerRef.current?.setData([]);
      }
      bumpRender();
    },
    [showEma20, showEma50, showBb, bumpRender],
  );

  // Re-apply indicators when toggled
  useEffect(() => {
    if (candlesData.length > 0) {
      applySeriesData(candlesData);
    }
  }, [showEma20, showEma50, showBb, candlesData, applySeriesData]);

  // Fetch historical candles
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    lastCandleTimeRef.current = null;

    const load = async (fit: boolean) => {
      try {
        const candles = await MarketDataService.fetchCandles(symbol, timeframe);
        if (!active) return;
        if (candles.length === 0) {
          setError(`No candlestick data returned for ${symbol}.`);
          setLoading(false);
          return;
        }
        candlesRef.current = candles;
        setCandlesData(candles);
        const latest = candles[candles.length - 1];
        lastCandleTimeRef.current = latest.time;
        setLastCandle({ o: latest.open, h: latest.high, l: latest.low, c: latest.close });
        if (fit) {
          setTimeout(() => chartRef.current?.timeScale().fitContent(), 20);
        }
        setLoading(false);
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to load chart candles.');
        setLoading(false);
      }
    };

    void load(true);
    const refresh = setInterval(() => void load(false), timeframe === '1m' ? 15000 : 45000);
    return () => {
      active = false;
      clearInterval(refresh);
    };
  }, [symbol, timeframe]);

  // Live ticker update to current candle bar
  useEffect(() => {
    if (!candleSeriesRef.current || !ticker?.ltp || !lastCandleTimeRef.current || !lastCandle) return;
    const price = ticker.ltp;
    try {
      candleSeriesRef.current.update({
        time: lastCandleTimeRef.current as UTCTimestamp,
        open: lastCandle.o,
        high: Math.max(lastCandle.h, price),
        low: Math.min(lastCandle.l, price),
        close: price,
      });
    } catch {
      // ignore during transitions
    }
  }, [ticker?.ltp, lastCandle]);

  // Open position Entry / SL / TP price lines
  useEffect(() => {
    const series = candleSeriesRef.current;
    if (!series) return;
    for (const pl of positionLinesRef.current) {
      try {
        series.removePriceLine(pl);
      } catch {
        // ignore
      }
    }
    positionLinesRef.current = [];
    const symPositions = openPositions.filter((p) => p.symbol === symbol);
    for (const pos of symPositions) {
      positionLinesRef.current.push(
        series.createPriceLine({
          price: pos.entryPrice,
          color: '#3987FF',
          lineWidth: 1,
          lineStyle: LineStyle.Solid,
          axisLabelVisible: true,
          title: `${pos.side.toUpperCase()} ${pos.quantity}`,
        }),
      );
      if (pos.stopLoss && pos.stopLoss > 0) {
        positionLinesRef.current.push(
          series.createPriceLine({
            price: pos.stopLoss,
            color: '#FF4D5A',
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
            title: 'SL',
          }),
        );
      }
      if (pos.takeProfit && pos.takeProfit > 0) {
        positionLinesRef.current.push(
          series.createPriceLine({
            price: pos.takeProfit,
            color: '#00D68F',
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
            title: 'TP',
          }),
        );
      }
    }
  }, [openPositions, symbol, effectiveHeight]);

  // Render user Horizontal Price Lines via native LWC price lines
  useEffect(() => {
    const series = candleSeriesRef.current;
    if (!series) return;
    for (const pl of hlineRefs.current) {
      try {
        series.removePriceLine(pl);
      } catch {
        // ignore
      }
    }
    hlineRefs.current = [];
    for (const d of drawings) {
      if (d.tool === 'hline') {
        hlineRefs.current.push(
          series.createPriceLine({
            price: d.p1.price,
            color: d.color,
            lineWidth: 2,
            lineStyle: LineStyle.Solid,
            axisLabelVisible: true,
            title: d.label || 'Level',
          }),
        );
      }
    }
  }, [drawings, effectiveHeight]);

  // Coordinate conversions between mouse px <-> (time, price)
  const pixelToPoint = (e: React.MouseEvent<HTMLDivElement>): ChartPoint | null => {
    const el = containerRef.current;
    const chart = chartRef.current;
    const series = candleSeriesRef.current;
    if (!el || !chart || !series) return null;
    const rect = el.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const price = series.coordinateToPrice(y);
    if (price === null || !Number.isFinite(price)) return null;

    let timeNum = Number(chart.timeScale().coordinateToTime(x));
    if (!Number.isFinite(timeNum)) {
      const candles = candlesRef.current;
      if (candles.length >= 2) {
        const last = candles[candles.length - 1];
        const prev = candles[candles.length - 2];
        const step = Math.max(60, last.time - prev.time);
        const lastX = chart.timeScale().timeToCoordinate(last.time as UTCTimestamp) ?? x;
        const barSpacing = chart.timeScale().options().barSpacing || 6;
        const offsetBars = (x - Number(lastX)) / barSpacing;
        timeNum = Math.round(last.time + offsetBars * step);
      } else {
        timeNum = Math.floor(Date.now() / 1000);
      }
    }
    return { time: timeNum, price };
  };

  const pointToPixel = (pt: ChartPoint): { x: number; y: number } | null => {
    const chart = chartRef.current;
    const series = candleSeriesRef.current;
    if (!chart || !series) return null;
    const y = series.priceToCoordinate(pt.price);
    if (y === null || !Number.isFinite(y)) return null;

    let x = chart.timeScale().timeToCoordinate(pt.time as UTCTimestamp);
    if (x === null || !Number.isFinite(Number(x))) {
      // Extrapolate cleanly for timestamps past the last candle
      const candles = candlesRef.current;
      if (candles.length >= 2) {
        const last = candles[candles.length - 1];
        const prev = candles[candles.length - 2];
        const step = Math.max(60, last.time - prev.time);
        const lastX = chart.timeScale().timeToCoordinate(last.time as UTCTimestamp);
        if (lastX !== null) {
          const barSpacing = chart.timeScale().options().barSpacing || 6;
          x = (Number(lastX) + ((pt.time - last.time) / step) * barSpacing) as typeof x;
        }
      }
    }
    if (x === null || !Number.isFinite(Number(x))) return null;
    return { x: Number(x), y: Number(y) };
  };

  const handleOverlayClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (tool === 'cursor') return;
    const pt = pixelToPoint(e);
    if (!pt) return;

    if (tool === 'hline') {
      setDrawings((prev) => [
        ...prev,
        { id: generateId('drw'), tool: 'hline', color, p1: pt, label: `$${formatPrice(pt.price, ticker?.tickSize)}` },
      ]);
      return;
    }

    if (tool === 'note') {
      setNoteInput({ point: pt, text: '' });
      return;
    }

    // 2-point tools: trendline, rect, fib
    if (!pendingP1) {
      setPendingP1(pt);
      setHoverPoint(pt);
    } else {
      setDrawings((prev) => [
        ...prev,
        { id: generateId('drw'), tool, color, p1: pendingP1, p2: pt },
      ]);
      setPendingP1(null);
      setHoverPoint(null);
    }
  };

  const handleOverlayMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!pendingP1 || tool === 'cursor') return;
    const pt = pixelToPoint(e);
    if (pt) setHoverPoint(pt);
  };

  const handleConfirmNote = (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteInput || !noteInput.text.trim()) {
      setNoteInput(null);
      return;
    }
    setDrawings((prev) => [
      ...prev,
      { id: generateId('drw'), tool: 'note', color, p1: noteInput.point, label: noteInput.text.trim().slice(0, 40) },
    ]);
    setNoteInput(null);
    setTool('cursor');
  };

  const toolsList: Array<{ id: DrawTool; icon: React.ReactNode; title: string }> = [
    { id: 'cursor', icon: <MousePointer2 className="w-3.5 h-3.5" />, title: 'Crosshair / Pan' },
    { id: 'hline', icon: <Minus className="w-3.5 h-3.5" />, title: 'Horizontal Level (S/R)' },
    { id: 'trendline', icon: <TrendingUp className="w-3.5 h-3.5" />, title: 'Trendline (2 clicks)' },
    { id: 'rect', icon: <Square className="w-3.5 h-3.5" />, title: 'Zone / Box (2 clicks)' },
    { id: 'fib', icon: <AlignJustify className="w-3.5 h-3.5" />, title: 'Fib Retracement (2 clicks)' },
    { id: 'note', icon: <Type className="w-3.5 h-3.5" />, title: 'Text Note' },
  ];

  const renderShape = (d: ChartDrawing, isPreview = false) => {
    const a = pointToPixel(d.p1);
    if (!a) return null;

    if (d.tool === 'note') {
      return (
        <g key={d.id}>
          <circle cx={a.x} cy={a.y} r={3.5} fill={d.color} />
          <rect
            x={a.x + 6}
            y={a.y - 11}
            width={Math.max(44, (d.label?.length ?? 4) * 6.8 + 14)}
            height={20}
            rx={4}
            fill="#141F2B"
            stroke={d.color}
            strokeWidth={1}
          />
          <text
            x={a.x + 13}
            y={a.y + 3}
            fill="#E8EDF5"
            fontSize={10}
            fontFamily="JetBrains Mono, monospace"
          >
            {d.label}
          </text>
        </g>
      );
    }

    if (!d.p2) return null;
    const b = pointToPixel(d.p2);
    if (!b) return null;

    if (d.tool === 'trendline') {
      return (
        <g key={d.id} opacity={isPreview ? 0.75 : 1}>
          <line
            x1={a.x}
            y1={a.y}
            x2={b.x}
            y2={b.y}
            stroke={d.color}
            strokeWidth={2}
            strokeDasharray={isPreview ? '5 4' : undefined}
          />
          <circle cx={a.x} cy={a.y} r={3} fill={d.color} />
          <circle cx={b.x} cy={b.y} r={3} fill={d.color} />
        </g>
      );
    }

    if (d.tool === 'rect') {
      const rx = Math.min(a.x, b.x);
      const ry = Math.min(a.y, b.y);
      const rw = Math.max(2, Math.abs(b.x - a.x));
      const rh = Math.max(2, Math.abs(b.y - a.y));
      const diff = d.p2.price - d.p1.price;
      const pct = d.p1.price > 0 ? (diff / d.p1.price) * 100 : 0;
      return (
        <g key={d.id} opacity={isPreview ? 0.75 : 1}>
          <rect
            x={rx}
            y={ry}
            width={rw}
            height={rh}
            fill={d.color}
            fillOpacity={0.14}
            stroke={d.color}
            strokeWidth={1.25}
            strokeDasharray={isPreview ? '4 3' : undefined}
          />
          {rw > 40 && (
            <text
              x={rx + 6}
              y={ry + 13}
              fill="#E8EDF5"
              fontSize={10}
              fontFamily="JetBrains Mono, monospace"
            >
              {diff >= 0 ? '+' : ''}{pct.toFixed(2)}% ({diff >= 0 ? '+' : ''}{formatPrice(diff, ticker?.tickSize)})
            </text>
          )}
        </g>
      );
    }

    if (d.tool === 'fib') {
      const leftX = Math.min(a.x, b.x);
      const rightX = Math.max(a.x, b.x, leftX + 60);
      const highP = Math.max(d.p1.price, d.p2.price);
      const lowP = Math.min(d.p1.price, d.p2.price);
      const span = highP - lowP;
      return (
        <g key={d.id} opacity={isPreview ? 0.75 : 1}>
          {FIB_LEVELS.map((lvl) => {
            const p = highP - span * lvl;
            const py = candleSeriesRef.current?.priceToCoordinate(p);
            if (py === null || py === undefined) return null;
            return (
              <g key={lvl}>
                <line
                  x1={leftX}
                  y1={py}
                  x2={rightX}
                  y2={py}
                  stroke={d.color}
                  strokeWidth={lvl === 0 || lvl === 1 || lvl === 0.618 ? 1.4 : 0.9}
                  strokeOpacity={lvl === 0.618 || lvl === 0.5 ? 0.95 : 0.6}
                  strokeDasharray={lvl === 0 || lvl === 1 ? undefined : '4 3'}
                />
                <text
                  x={leftX + 4}
                  y={py - 3}
                  fill="#E8EDF5"
                  fontSize={9}
                  fontFamily="JetBrains Mono, monospace"
                >
                  {(lvl * 100).toFixed(1)}% · ${formatPrice(p, ticker?.tickSize)}
                </text>
              </g>
            );
          })}
        </g>
      );
    }

    return null;
  };

  void renderVersion;

  return (
    <div className="bg-[#101823] border border-white/[0.07] rounded-lg overflow-hidden flex flex-col">
      {/* Top Toolbar: Timeframes, Indicators, OHLC, Expand */}
      <div className="px-3 py-2 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-0.5">
            {TIMEFRAMES.map((tf) => (
              <button
                key={tf}
                type="button"
                onClick={() => setTimeframe(tf)}
                className={`px-2 py-1 text-xs font-num rounded transition-colors ${
                  timeframe === tf
                    ? 'bg-[#3987FF]/20 text-[#3987FF] font-semibold'
                    : 'text-[#8995A5] hover:text-[#E8EDF5]'
                }`}
              >
                {tf}
              </button>
            ))}
          </div>

          <span className="h-4 w-px bg-white/10 hidden sm:inline-block" />

          {/* Indicator toggles */}
          <div className="flex items-center gap-1 text-[10px] font-num">
            <button
              type="button"
              onClick={() => setShowEma20((v) => !v)}
              className={`px-2 py-1 rounded border transition-colors ${
                showEma20
                  ? 'border-amber-400/60 bg-amber-400/15 text-amber-300'
                  : 'border-white/10 text-[#8995A5] hover:text-[#E8EDF5]'
              }`}
            >
              EMA20
            </button>
            <button
              type="button"
              onClick={() => setShowEma50((v) => !v)}
              className={`px-2 py-1 rounded border transition-colors ${
                showEma50
                  ? 'border-[#3987FF]/60 bg-[#3987FF]/15 text-[#3987FF]'
                  : 'border-white/10 text-[#8995A5] hover:text-[#E8EDF5]'
              }`}
            >
              EMA50
            </button>
            <button
              type="button"
              onClick={() => setShowBb((v) => !v)}
              className={`px-2 py-1 rounded border transition-colors ${
                showBb
                  ? 'border-white/40 bg-white/10 text-[#E8EDF5]'
                  : 'border-white/10 text-[#8995A5] hover:text-[#E8EDF5]'
              }`}
            >
              BB
            </button>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {lastCandle && (
            <div className="hidden md:flex items-center gap-2.5 text-[11px] font-num text-[#8995A5]">
              <span>O <span className="text-[#E8EDF5]">{formatPrice(lastCandle.o, ticker?.tickSize)}</span></span>
              <span>H <span className="text-[#00D68F]">{formatPrice(lastCandle.h, ticker?.tickSize)}</span></span>
              <span>L <span className="text-[#FF4D5A]">{formatPrice(lastCandle.l, ticker?.tickSize)}</span></span>
              <span>C <span className="text-[#E8EDF5]">{formatPrice(ticker?.ltp ?? lastCandle.c, ticker?.tickSize)}</span></span>
            </div>
          )}

          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            title={expanded ? 'Compact chart' : 'Expand chart'}
            className="p-1.5 rounded bg-[#080D14] border border-white/10 text-[#8995A5] hover:text-[#E8EDF5]"
          >
            {expanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Body: Left drawing toolbar + Chart canvas + SVG overlay */}
      <div className="flex flex-col sm:flex-row">
        {/* Drawing Toolbar */}
        <div className="flex sm:flex-col items-center justify-between sm:justify-start gap-1 p-1.5 border-b sm:border-b-0 sm:border-r border-white/[0.07] bg-[#0B121B] overflow-x-auto sm:overflow-visible shrink-0">
          <div className="flex sm:flex-col items-center gap-1">
            {toolsList.map((t) => {
              const active = tool === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  title={t.title}
                  onClick={() => {
                    setTool(t.id);
                    setPendingP1(null);
                    setHoverPoint(null);
                    setNoteInput(null);
                  }}
                  className={`p-2 rounded transition-colors ${
                    active
                      ? 'bg-[#3987FF] text-white'
                      : 'text-[#8995A5] hover:text-[#E8EDF5] hover:bg-white/[0.06]'
                  }`}
                >
                  {t.icon}
                </button>
              );
            })}
          </div>

          <span className="w-px h-5 sm:w-5 sm:h-px bg-white/10 my-0.5 shrink-0" />

          {/* Color picker */}
          <div className="flex sm:flex-col items-center gap-1">
            {DRAW_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                title={`Color ${c}`}
                onClick={() => setColor(c)}
                className={`w-4 h-4 rounded-sm border transition-transform ${
                  color === c ? 'border-white scale-110' : 'border-transparent opacity-70 hover:opacity-100'
                }`}
                style={{ backgroundColor: c }}
              />
            ))}
          </div>

          <span className="w-px h-5 sm:w-5 sm:h-px bg-white/10 my-0.5 shrink-0" />

          {/* Undo & Clear */}
          <div className="flex sm:flex-col items-center gap-1">
            <button
              type="button"
              title="Undo last marking"
              disabled={drawings.length === 0}
              onClick={() => setDrawings((prev) => prev.slice(0, -1))}
              className="p-2 rounded text-[#8995A5] hover:text-[#E8EDF5] hover:bg-white/[0.06] disabled:opacity-30"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              title="Clear all markings"
              disabled={drawings.length === 0}
              onClick={() => {
                setDrawings([]);
                setPendingP1(null);
              }}
              className="p-2 rounded text-[#8995A5] hover:text-[#FF4D5A] hover:bg-white/[0.06] disabled:opacity-30"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Chart Area */}
        <div className="relative flex-1 min-w-0" style={{ height: effectiveHeight }}>
          <div ref={containerRef} className="w-full h-full" />

          {/* SVG overlay for user chart markings */}
          <svg
            width={dims.w}
            height={effectiveHeight}
            className="absolute inset-0 pointer-events-none z-10 overflow-hidden"
          >
            {drawings.map((d) => renderShape(d))}
            {pendingP1 && hoverPoint && tool !== 'cursor' && tool !== 'hline' && tool !== 'note' &&
              renderShape({ id: 'preview', tool, color, p1: pendingP1, p2: hoverPoint }, true)}
          </svg>

          {/* Transparent interaction layer strictly when a drawing tool is active */}
          {tool !== 'cursor' && (
            <div
              onClick={handleOverlayClick}
              onMouseMove={handleOverlayMove}
              className="absolute inset-0 z-20 cursor-crosshair"
            />
          )}

          {/* Active tool helper banner */}
          {tool !== 'cursor' && (
            <div className="absolute top-2 left-2 z-30 pointer-events-none px-2.5 py-1 rounded bg-[#141F2B]/95 border border-[#3987FF]/50 text-[11px] text-[#E8EDF5]">
              {tool === 'hline' && 'Click chart to place horizontal S/R level · Esc to exit'}
              {tool === 'note' && 'Click chart to add a text note · Esc to exit'}
              {(tool === 'trendline' || tool === 'rect' || tool === 'fib') &&
                (pendingP1
                  ? `Click second point to complete ${tool === 'rect' ? 'zone' : tool} · Esc to cancel`
                  : `Click first point to start ${tool === 'rect' ? 'zone' : tool} · Esc to exit`)}
            </div>
          )}

          {/* Note Input Popup */}
          {noteInput && (
            <form
              onSubmit={handleConfirmNote}
              className="absolute top-12 left-3 z-40 flex items-center gap-1.5 bg-[#141F2B] border border-[#3987FF] rounded-md p-2 shadow-xl"
            >
              <input
                type="text"
                autoFocus
                value={noteInput.text}
                onChange={(e) => setNoteInput({ ...noteInput, text: e.target.value })}
                placeholder="Type chart note..."
                maxLength={40}
                className="px-2 py-1 text-xs bg-[#080D14] border border-white/10 rounded text-[#E8EDF5] focus:outline-none"
              />
              <button
                type="submit"
                className="px-2.5 py-1 text-xs font-semibold rounded bg-[#3987FF] text-white"
              >
                Add
              </button>
              <button
                type="button"
                onClick={() => setNoteInput(null)}
                className="px-1.5 py-1 text-xs text-[#8995A5] hover:text-[#E8EDF5]"
              >
                Cancel
              </button>
            </form>
          )}

          {loading && (
            <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#080D14]/80 text-xs text-[#8995A5]">
              Loading {symbol} {timeframe} candles from Delta Exchange...
            </div>
          )}
          {!loading && error && (
            <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#080D14]/90 text-xs text-[#FF4D5A] p-4 text-center">
              {error}
            </div>
          )}

          {/* Saved drawings count */}
          {drawings.length > 0 && (
            <div className="absolute bottom-7 left-2 z-20 pointer-events-none text-[10px] font-num text-[#8995A5] bg-[#080D14]/80 px-2 py-0.5 rounded border border-white/[0.06]">
              {drawings.length} marking{drawings.length > 1 ? 's' : ''} saved
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
