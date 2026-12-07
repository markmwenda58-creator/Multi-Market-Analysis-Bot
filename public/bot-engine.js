/* Multi-market analysis engine (XAUUSD, BTCUSD, and EURUSD).
 *
 * - Multi-timeframe trend scoring across 15m / 1h / 4h / 1d style series
 * - Full indicator stack: SMA, EMA, RSI, MACD, Bollinger Bands, ATR,
 *   Stochastic, ADX/DI, OBV, VWAP-ish, pivot levels, support/resistance zones
 * - "Market structure" detection: HH/HL (uptrend), LH/LL (downtrend), range
 * - Trend-following + pullback (mean reversion) signals, confluence scored
 * - Entries with ATR-based stops and 1:20 risk-reward take-profit
 * - News/event blackout windows, session filter, daily-loss and max-trade caps
 *
 * The engine returns signal candidates; guarded MT5 execution is handled by
 * the local server and bridge.
 */

const RISK_REWARD = 20;            // user requirement: 1:20 R:R
const ATR_PERIOD = 14;
const ATR_SL_MULTIPLIER = 1.5;     // stop distance = 1.5 x ATR

/* Scalping profile: M1/M5 working timeframes, tighter stops, scaled R:R ladder.
 * A literal 1:20 on a scalp would need ~95% win rate to break even with spread,
 * so scalping uses a base stop of 1.0 x ATR(M1) and a 1:20 far target reached in
 * ladder steps (partial close at 1:5, 1:10, move stop to BE, then run to 1:20). */
export const SCALP = {
  RISK_REWARD: 20,
  SL_ATR_MULT: 1.0,
  LADDER: [0.25, 0.25, 0.5],      // close 25% at 1:5, 25% at 1:10, run the rest to 1:20
  LADDER_RR: [5, 10, 20],
  MAX_HOLD_MINUTES: 45,           // scalp must not become a swing trade
  MIN_CONFIDENCE: 60,
  MAX_SPREAD_USD: 0.6,
};

/* Per-symbol configuration. spread is in price units of that symbol.
 * contractSize = value of 1.0 lot moving 1.0 price unit in USD (used for
 * paper position sizing: pnl = move * contractSize * lots). */
export const SYMBOLS = {
  XAUUSD: { name: 'Gold vs US Dollar', maxSpread: 0.6, contractSize: 100, minLots: 0.01, lotStep: 0.01, digits: 2, feed: 'XAUUSD' },
  BTCUSD: { name: 'Bitcoin vs US Dollar', maxSpreadRate: 0.0004, contractSize: 1, minLots: 0.01, lotStep: 0.01, digits: 2, feed: 'BTCUSDT' },
  EURUSD: { name: 'Euro vs US Dollar', maxSpread: 0.00025, contractSize: 100000, minLots: 0.01, lotStep: 0.01, digits: 5, feed: 'EURUSDT' },
};
export const DEFAULT_SYMBOL = 'XAUUSD';

export function symbolConfig(symbol) {
  return SYMBOLS[symbol] || SYMBOLS[DEFAULT_SYMBOL];
}

export function formatPrice(symbol, value) {
  return value == null ? '—' : Number(value).toFixed(symbolConfig(symbol).digits);
}

export function splitLotsForEntries(totalLots, minLots, lotStep, maxEntries = 3) {
  if (![totalLots, minLots, lotStep, maxEntries].every(Number.isFinite)
    || totalLots <= 0 || minLots <= 0 || lotStep <= 0 || maxEntries < 1) {
    throw new Error('Lot size, minimum size, step, and entry limit must be positive numbers.');
  }
  const totalSteps = Math.floor(totalLots / lotStep + 1e-9);
  const minSteps = Math.ceil(minLots / lotStep - 1e-9);
  const count = Math.min(Math.floor(maxEntries), Math.floor(totalSteps / minSteps));
  if (count < 1) return [];
  const baseSteps = Math.floor(totalSteps / count);
  const remainder = totalSteps % count;
  return Array.from({ length: count }, (_, index) =>
    Number(((baseSteps + (index < remainder ? 1 : 0)) * lotStep).toFixed(8)));
}

function maxSpreadFor(symbol, price) {
  const config = symbolConfig(symbol);
  return config.maxSpreadRate ? price * config.maxSpreadRate : config.maxSpread;
}

/* ---------------- indicator primitives ---------------- */

export function sma(values, period) {
  const out = Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

export function ema(values, period) {
  const out = Array(values.length).fill(null);
  if (values.length < period) return out;
  const k = 2 / (period + 1);
  let seed = 0;
  for (let i = 0; i < period; i++) seed += values[i];
  out[period - 1] = seed / period;
  for (let i = period; i < values.length; i++) {
    out[i] = values[i] * k + out[i - 1] * (1 - k);
  }
  return out;
}

export function rsi(values, period = 14) {
  const out = Array(values.length).fill(null);
  if (values.length <= period) return out;
  let gains = 0, losses = 0;
  for (let i = 1; i <= period; i++) {
    const ch = values[i] - values[i - 1];
    gains += Math.max(ch, 0);
    losses += Math.max(-ch, 0);
  }
  let avgGain = gains / period, avgLoss = losses / period;
  const calc = (g, l) => l === 0 ? (g === 0 ? 50 : 100) : 100 - 100 / (1 + g / l);
  out[period] = calc(avgGain, avgLoss);
  for (let i = period + 1; i < values.length; i++) {
    const ch = values[i] - values[i - 1];
    avgGain = (avgGain * (period - 1) + Math.max(ch, 0)) / period;
    avgLoss = (avgLoss * (period - 1) + Math.max(-ch, 0)) / period;
    out[i] = calc(avgGain, avgLoss);
  }
  return out;
}

export function macd(values, fast = 12, slow = 26, signalPeriod = 9) {
  const emaFast = ema(values, fast);
  const emaSlow = ema(values, slow);
  const line = values.map((_, i) =>
    emaFast[i] !== null && emaSlow[i] !== null ? emaFast[i] - emaSlow[i] : null);
  const compact = line.map(v => v ?? 0);
  const firstIdx = line.findIndex(v => v !== null);
  const sig = Array(values.length).fill(null);
  if (firstIdx !== -1) {
    const seg = ema(compact.slice(firstIdx), signalPeriod);
    seg.forEach((v, i) => { sig[firstIdx + i] = v; });
  }
  const hist = line.map((v, i) => v !== null && sig[i] !== null ? v - sig[i] : null);
  return { line, signal: sig, hist };
}

export function bollinger(values, period = 20, mult = 2) {
  const mid = sma(values, period);
  const upper = Array(values.length).fill(null);
  const lower = Array(values.length).fill(null);
  for (let i = period - 1; i < values.length; i++) {
    let variance = 0;
    for (let j = i - period + 1; j <= i; j++) variance += (values[j] - mid[i]) ** 2;
    const sd = Math.sqrt(variance / period);
    upper[i] = mid[i] + mult * sd;
    lower[i] = mid[i] - mult * sd;
  }
  return { mid, upper, lower };
}

export function trueRange(candles, i) {
  if (i === 0) return candles[0].high - candles[0].low;
  const p = candles[i - 1].close;
  return Math.max(candles[i].high - candles[i].low,
    Math.abs(candles[i].high - p), Math.abs(candles[i].low - p));
}

export function atr(candles, period = ATR_PERIOD) {
  const out = Array(candles.length).fill(null);
  let sum = 0;
  for (let i = 0; i < candles.length; i++) {
    sum += trueRange(candles, i);
    if (i >= period) sum -= trueRange(candles, i - period);
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

export function stochastic(candles, period = 14) {
  const k = Array(candles.length).fill(null);
  for (let i = period - 1; i < candles.length; i++) {
    let hi = -Infinity, lo = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      hi = Math.max(hi, candles[j].high);
      lo = Math.min(lo, candles[j].low);
    }
    k[i] = hi === lo ? 50 : (candles[i].close - lo) / (hi - lo) * 100;
  }
  const d = Array(candles.length).fill(null);
  for (let i = 2; i < candles.length; i++) {
    if (k[i] !== null && k[i - 1] !== null && k[i - 2] !== null) {
      d[i] = (k[i] + k[i - 1] + k[i - 2]) / 3;
    }
  }
  return { k, d };
}

export function adx(candles, period = 14) {
  const n = candles.length;
  const out = { adx: Array(n).fill(null), plusDI: Array(n).fill(null), minusDI: Array(n).fill(null) };
  if (n < period * 2) return out;
  const trs = [], plusDM = [], minusDM = [];
  for (let i = 1; i < n; i++) {
    const up = candles[i].high - candles[i - 1].high;
    const dn = candles[i - 1].low - candles[i].low;
    plusDM.push(up > dn && up > 0 ? up : 0);
    minusDM.push(dn > up && dn > 0 ? dn : 0);
    trs.push(trueRange(candles, i));
  }
  let trS = 0, pS = 0, mS = 0;
  for (let i = 0; i < trs.length; i++) {
    trS += trs[i]; pS += plusDM[i]; mS += minusDM[i];
    if (i >= period) {
      trS -= trs[i - period]; pS -= plusDM[i - period]; mS -= minusDM[i - period];
    }
    if (i >= period - 1 && trS > 0) {
      const pdi = pS / trS * 100, mdi = mS / trS * 100;
      out.plusDI[i + 1] = pdi;
      out.minusDI[i + 1] = mdi;
      const dx = Math.abs(pdi - mdi) / (pdi + mdi || 1) * 100;
      const prev = out.adx[i];
      out.adx[i + 1] = prev === null ? dx : (prev * (period - 1) + dx) / period;
    }
  }
  return out;
}

export function obv(candles) {
  const out = Array(candles.length).fill(0);
  for (let i = 1; i < candles.length; i++) {
    const delta = candles[i].close - candles[i - 1].close;
    out[i] = out[i - 1] + (delta > 0 ? (candles[i].volume ?? 1) : delta < 0 ? -(candles[i].volume ?? 1) : 0);
  }
  return out;
}

/* ---------------- candlestick patterns ----------------
 * Detects classic reversal / continuation candles on the last bar of a series.
 * Returns { name, bias ('bullish' | 'bearish' | 'neutral'), strength 0..1 } or null.
 */
export function detectCandlePattern(candles, i = candles.length - 1) {
  if (i < 2) return null;
  const c = candles[i], p = candles[i - 1], pp = candles[i - 2];
  const body = Math.abs(c.close - c.open);
  const range = c.high - c.low || 1e-9;
  const upper = c.high - Math.max(c.open, c.close);
  const lower = Math.min(c.open, c.close) - c.low;
  const bull = c.close > c.open;

  if (body / range < 0.12 && upper / range > 0.55) return { name: 'Shooting star', bias: 'bearish', strength: 0.8 };
  if (body / range < 0.12 && lower / range > 0.55) return { name: 'Hammer', bias: 'bullish', strength: 0.8 };
  if (body / range < 0.1) return { name: 'Doji', bias: 'neutral', strength: 0.2 };

  // engulfing: body of current candle fully engulfs prior body in opposite colour
  if (bull && p.close < p.open && c.close >= p.open && c.open <= p.close) return { name: 'Bullish engulfing', bias: 'bullish', strength: 1 };
  if (!bull && p.close > p.open && c.open >= p.close && c.close <= p.open) return { name: 'Bearish engulfing', bias: 'bearish', strength: 1 };

  // three-bar continuation / reversal: three same-colour bodies in a row
  const threeUp = c.close > c.open && p.close > p.open && pp.close > pp.open;
  const threeDown = c.close < c.open && p.close < p.open && pp.close < pp.open;
  if (threeUp) return { name: 'Three white soldiers', bias: 'bullish', strength: 0.9 };
  if (threeDown) return { name: 'Three black crows', bias: 'bearish', strength: 0.9 };

  return { name: bull ? 'Bullish candle' : 'Bearish candle', bias: bull ? 'bullish' : 'bearish', strength: 0.3 };
}

/* ---------------- support & resistance ----------------
 * Levels are swing points; the current price's nearest support below and
 * resistance above, plus whether price sits within a small zone of a level.
 */
export function supportResistance(candles, lookback = 5) {
  const { highs, lows } = findSwings(candles, lookback);
  const price = candles[candles.length - 1]?.close ?? null;
  if (price === null) return { supports: [], resistances: [], nearestSupport: null, nearestResistance: null };
  const supports = lows.map(l => l.price).filter(p => p < price).sort((a, b) => b - a);
  const resistances = highs.map(h => h.price).filter(p => p > price).sort((a, b) => a - b);
  return {
    supports,
    resistances,
    nearestSupport: supports[0] ?? null,
    nearestResistance: resistances[0] ?? null,
  };
}

export function analyzeSmartMoney(candles) {
  const empty = {
    liquiditySweep: { direction: 'none', level: null },
    mss: { direction: 'none', level: null },
    fvg: null,
    orderBlock: null,
    dealingRange: null,
    premiumDiscount: 'unknown',
  };
  if (!Array.isArray(candles) || candles.length < 25) return empty;

  const last = candles[candles.length - 1];
  const lookbackBars = candles.slice(-51, -1);
  const rangeHigh = Math.max(...lookbackBars.map(c => c.high));
  const rangeLow = Math.min(...lookbackBars.map(c => c.low));
  const midpoint = (rangeHigh + rangeLow) / 2;
  const atrValues = atr(candles);
  const atrValue = atrValues[atrValues.length - 1] || 0;
  const candleDirection = candle => candle.close > candle.open ? 'bullish' : candle.close < candle.open ? 'bearish' : 'neutral';

  let liquiditySweep = { direction: 'none', level: null };
  for (let i = Math.max(20, candles.length - 3); i < candles.length; i++) {
    const candle = candles[i];
    const prior = candles.slice(i - 20, i);
    const priorHigh = Math.max(...prior.map(item => item.high));
    const priorLow = Math.min(...prior.map(item => item.low));
    const sweptLow = candle.low < priorLow && candle.close > priorLow;
    const sweptHigh = candle.high > priorHigh && candle.close < priorHigh;
    if (sweptLow && sweptHigh) liquiditySweep = { direction: 'both', level: null };
    else if (sweptLow) liquiditySweep = { direction: 'bullish', level: priorLow };
    else if (sweptHigh) liquiditySweep = { direction: 'bearish', level: priorHigh };
  }

  const swing = findSwings(candles.slice(0, -1), 2);
  const lastSwingHigh = swing.highs[swing.highs.length - 1]?.price;
  const lastSwingLow = swing.lows[swing.lows.length - 1]?.price;
  const mss = lastSwingHigh !== undefined && last.close > lastSwingHigh
    ? { direction: 'bullish', level: lastSwingHigh }
    : lastSwingLow !== undefined && last.close < lastSwingLow
      ? { direction: 'bearish', level: lastSwingLow }
      : { direction: 'none', level: null };

  let fvg = null;
  for (let i = Math.max(2, candles.length - 21); i < candles.length; i++) {
    const left = candles[i - 2];
    const right = candles[i];
    const candidate = right.low > left.high
      ? { direction: 'bullish', low: left.high, high: right.low, index: i }
      : right.high < left.low
        ? { direction: 'bearish', low: right.high, high: left.low, index: i }
        : null;
    if (candidate && last.close >= candidate.low - 2 * atrValue && last.close <= candidate.high + 2 * atrValue) {
      fvg = candidate;
    }
  }

  let orderBlock = null;
  for (let i = candles.length - 2; i >= Math.max(1, candles.length - 16); i--) {
    const candle = candles[i];
    const next = candles[i + 1];
    if (Math.abs(next.close - next.open) < atrValue * 0.8) continue;
    if (next.close > candle.high && candleDirection(candle) === 'bearish') {
      const candidate = { direction: 'bullish', low: candle.low, high: candle.open, index: i };
      if (last.close >= candidate.low - 2 * atrValue && last.close <= candidate.high + 2 * atrValue) {
        orderBlock = candidate;
        break;
      }
    }
    if (next.close < candle.low && candleDirection(candle) === 'bullish') {
      const candidate = { direction: 'bearish', low: candle.open, high: candle.high, index: i };
      if (last.close >= candidate.low - 2 * atrValue && last.close <= candidate.high + 2 * atrValue) {
        orderBlock = candidate;
        break;
      }
    }
  }

  return {
    liquiditySweep,
    mss,
    fvg,
    orderBlock,
    dealingRange: { low: rangeLow, high: rangeHigh, midpoint },
    premiumDiscount: last.close < midpoint ? 'discount' : 'premium',
  };
}

/* ---------------- market structure ---------------- */

export function findSwings(candles, lookback = 3) {
  const highs = [], lows = [];
  for (let i = lookback; i < candles.length - lookback; i++) {
    let isHigh = true, isLow = true;
    for (let j = i - lookback; j <= i + lookback; j++) {
      if (j !== i) {
        if (candles[j].high >= candles[i].high) isHigh = false;
        if (candles[j].low <= candles[i].low) isLow = false;
      }
    }
    if (isHigh) highs.push({ index: i, price: candles[i].high });
    if (isLow) lows.push({ index: i, price: candles[i].low });
  }
  return { highs, lows };
}

export function analyzePriceStructure(candles, lookback = 3) {
  if (!Array.isArray(candles) || candles.length < lookback * 2 + 5) {
    return { trend: 'neutral', pivots: [], breakEvent: null, fibonacci: null };
  }
  const swings = findSwings(candles, lookback);
  const highs = swings.highs.map((swing, index, list) => ({
    ...swing,
    kind: 'high',
    label: index === 0 ? 'SH' : swing.price > list[index - 1].price ? 'HH' : 'LH',
  }));
  const lows = swings.lows.map((swing, index, list) => ({
    ...swing,
    kind: 'low',
    label: index === 0 ? 'SL' : swing.price > list[index - 1].price ? 'HL' : 'LL',
  }));
  const highPair = highs.slice(-2);
  const lowPair = lows.slice(-2);
  const higherHighs = highPair.length === 2 && highPair[1].price > highPair[0].price;
  const lowerHighs = highPair.length === 2 && highPair[1].price < highPair[0].price;
  const higherLows = lowPair.length === 2 && lowPair[1].price > lowPair[0].price;
  const lowerLows = lowPair.length === 2 && lowPair[1].price < lowPair[0].price;
  const trend = higherHighs && higherLows ? 'bullish' : lowerHighs && lowerLows ? 'bearish' : 'neutral';
  const last = candles[candles.length - 1];
  const lastHigh = highs[highs.length - 1];
  const lastLow = lows[lows.length - 1];
  let breakEvent = null;

  if (lastHigh && lastLow) {
    if (trend === 'bullish' && last.close < lastLow.price) {
      breakEvent = { type: 'CHOCH', direction: 'bearish', level: lastLow.price, index: candles.length - 1 };
    } else if (trend === 'bearish' && last.close > lastHigh.price) {
      breakEvent = { type: 'CHOCH', direction: 'bullish', level: lastHigh.price, index: candles.length - 1 };
    } else if (last.close > lastHigh.price) {
      breakEvent = { type: 'BOS', direction: 'bullish', level: lastHigh.price, index: candles.length - 1 };
    } else if (last.close < lastLow.price) {
      breakEvent = { type: 'BOS', direction: 'bearish', level: lastLow.price, index: candles.length - 1 };
    }
  }

  let fibonacci = null;
  let anchorHigh, anchorLow, direction;
  if (trend === 'bullish' || (trend === 'neutral' && lastHigh && lastLow && lastHigh.index > lastLow.index)) {
    anchorHigh = lastHigh;
    anchorLow = lows.filter(swing => anchorHigh && swing.index < anchorHigh.index).slice(-1)[0];
    direction = 'bullish';
  } else {
    anchorLow = lastLow;
    anchorHigh = highs.filter(swing => anchorLow && swing.index < anchorLow.index).slice(-1)[0];
    direction = 'bearish';
  }
  if (anchorHigh && anchorLow && anchorHigh.price > anchorLow.price) {
    const range = anchorHigh.price - anchorLow.price;
    const ratios = [0.236, 0.382, 0.5, 0.618, 0.786];
    const levels = ratios.map(ratio => ({
      ratio,
      price: direction === 'bullish'
        ? anchorHigh.price - range * ratio
        : anchorLow.price + range * ratio,
    }));
    const goldenLevels = levels.filter(level => level.ratio === 0.5 || level.ratio === 0.618).map(level => level.price);
    const goldenZone = { low: Math.min(...goldenLevels), high: Math.max(...goldenLevels) };
    fibonacci = {
      direction,
      anchorHigh: { index: anchorHigh.index, price: anchorHigh.price },
      anchorLow: { index: anchorLow.index, price: anchorLow.price },
      levels,
      goldenZone,
      priceInGoldenZone: last.close >= goldenZone.low && last.close <= goldenZone.high,
    };
  }

  return {
    trend,
    pivots: [...highs, ...lows].sort((a, b) => a.index - b.index).slice(-40),
    breakEvent,
    fibonacci,
  };
}

export function marketStructure(candles) {
  if (candles.length < 20) return { trend: 'neutral', description: 'insufficient data' };
  const { highs, lows } = findSwings(candles, 3);
  const lastTwoHighs = highs.slice(-2), lastTwoLows = lows.slice(-2);
  let score = 0;
  if (lastTwoHighs.length === 2) score += lastTwoHighs[1].price > lastTwoHighs[0].price ? 1 : -1;
  if (lastTwoLows.length === 2) score += lastTwoLows[1].price > lastTwoLows[0].price ? 1 : -1;
  const last = candles[candles.length - 1];
  const closes = candles.map(c => c.close);
  const s50 = sma(closes, 50), s200 = sma(closes, 200);
  const i = candles.length - 1;
  if (s50[i] !== null) score += last.close > s50[i] ? 0.5 : -0.5;
  if (s200[i] !== null) score += last.close > s200[i] ? 0.5 : -0.5;
  const trend = score >= 1 ? 'uptrend' : score <= -1 ? 'downtrend' : 'range';
  return { trend, score, description: score >= 1 ? 'higher highs & higher lows' : score <= -1 ? 'lower highs & lower lows' : 'consolidation / range' };
}

/* ---------------- analysis of one timeframe ---------------- */

export function analyzeSeries(candles) {
  const closes = candles.map(c => c.close);
  const i = candles.length - 1;
  const sma20 = sma(closes, 20);
  const sma50 = sma(closes, 50);
  const ema9 = ema(closes, 9);
  const ema21 = ema(closes, 21);
  const rsi14 = rsi(closes);
  const m = macd(closes);
  const bb = bollinger(closes);
  const atr14 = atr(candles);
  const st = stochastic(candles);
  const dmi = adx(candles);
  const ob = obv(candles);
  const structure = marketStructure(candles);
  const candle = candles[i] ?? null;
  const pattern = detectCandlePattern(candles, i);
  const sr = supportResistance(candles);

  const votes = [];
  const add = (name, dir, weight, detail) => dir !== 0 && votes.push({ name, dir, weight, detail });

  if (candle && sma20[i] !== null) add('SMA20', candle.close > sma20[i] ? 1 : -1, 1, `close ${candle.close > sma20[i] ? '>' : '<'} SMA20`);
  if (ema9[i] !== null && ema21[i] !== null) add('EMA cross', ema9[i] > ema21[i] ? 1 : -1, 1.5, `EMA9 ${ema9[i] > ema21[i] ? '>' : '<'} EMA21`);
  if (rsi14[i] !== null) {
    if (rsi14[i] > 70) add('RSI overbought', -1, 0.5, `RSI ${rsi14[i].toFixed(1)}`);
    else if (rsi14[i] < 30) add('RSI oversold', 1, 0.5, `RSI ${rsi14[i].toFixed(1)}`);
    else add('RSI momentum', rsi14[i] > 50 ? 1 : -1, 0.8, `RSI ${rsi14[i].toFixed(1)}`);
  }
  if (m.line[i] !== null && m.signal[i] !== null) add('MACD', m.line[i] > m.signal[i] ? 1 : -1, 1.2, `line ${m.line[i].toFixed(2)} vs signal ${m.signal[i].toFixed(2)}`);
  if (dmi.adx[i] !== null) {
    if (dmi.adx[i] > 20) add('ADX DI', dmi.plusDI[i] > dmi.minusDI[i] ? 1 : -1, 1.3, `ADX ${dmi.adx[i].toFixed(1)} trending`);
  }
  if (st.k[i] !== null) {
    if (st.k[i] > 80) add('Stoch overbought', -1, 0.4, `%K ${st.k[i].toFixed(1)}`);
    else if (st.k[i] < 20) add('Stoch oversold', 1, 0.4, `%K ${st.k[i].toFixed(1)}`);
  }
  if (candle && bb.upper[i] !== null) {
    if (candle.close > bb.upper[i]) add('BB upper break', -1, 0.4, 'price above upper band');
    else if (candle.close < bb.lower[i]) add('BB lower break', 1, 0.4, 'price below lower band');
  }

  const score = votes.reduce((s, v) => s + v.dir * v.weight, 0);
  const maxScore = votes.reduce((s, v) => s + v.weight, 0) || 1;
  const direction = score >= 1 ? 'long' : score <= -1 ? 'short' : 'neutral';
  const confidence = Math.min(100, Math.round(Math.abs(score) / maxScore * 100));

  return {
    candles, i, close: candle?.close ?? null,
    indicators: { sma20, sma50, ema9, ema21, rsi14, macd: m, bollinger: bb, atr14, stochastic: st, dmi, obv: ob },
    structure,
    pattern,
    supportResistance: sr,
    votes,
    score,
    direction,
    confidence,
  };
}

/* ---------------- multi-timeframe confluence ---------------- */

const MTF_CONSENSUS_THRESHOLD = 0.4;

export function multiTimeframeAnalysis(timeframes) {
  // timeframes: [{ label, candles }]
  const parts = timeframes.map(tf => ({ label: tf.label, analysis: analyzeSeries(tf.candles) }));
  const weights = { '15m': 0.5, M1: 0.25, M5: 0.5, M15: 0.75, '1h': 1, H1: 1, '4h': 1.5, H4: 1.5, '1d': 2, D1: 2 };
  let score = 0, weightSum = 0;
  for (const part of parts) {
    const w = weights[part.label] ?? 1;
    score += (part.analysis.direction === 'long' ? 1 : part.analysis.direction === 'short' ? -1 : 0) * w;
    weightSum += w;
  }
  const bias = score / (weightSum || 1);
  const consensus = bias > MTF_CONSENSUS_THRESHOLD
    ? 'long'
    : bias < -MTF_CONSENSUS_THRESHOLD ? 'short' : 'neutral';
  return {
    timeframes: parts.map(p => ({
      label: p.label,
      direction: p.analysis.direction,
      confidence: p.analysis.confidence,
      structure: p.analysis.structure.trend,
      score: p.analysis.score,
      rsi: p.analysis.indicators.rsi14[p.analysis.i],
      atr: p.analysis.indicators.atr14[p.analysis.i],
      close: p.analysis.close,
      votes: p.analysis.votes,
      supportResistance: p.analysis.supportResistance,
    })),
    bias,
    consensus,
  };
}

function multiTimeframeConsensusCheck(consensus) {
  const timeframeDirections = consensus.timeframes?.map(timeframe => `${timeframe.label} ${timeframe.direction}`).join(', ');
  const bias = Number.isFinite(consensus.bias) ? consensus.bias.toFixed(2) : 'unavailable';
  return {
    name: 'Multi-timeframe consensus',
    pass: consensus.consensus !== 'neutral',
    detail: `${consensus.consensus} bias (${bias}; needs > +${MTF_CONSENSUS_THRESHOLD.toFixed(2)} or < -${MTF_CONSENSUS_THRESHOLD.toFixed(2)})${timeframeDirections ? ` — ${timeframeDirections}` : ''}`,
  };
}

/* ---------------- signal + order construction ---------------- */

const SESSIONS = { asia: [0, 8], london: [7, 16], newYork: [12, 21] };

export function sessionOf(timestamp) {
  const hourUTC = new Date(timestamp).getUTCHours();
  if (hourUTC >= SESSIONS.newYork[0] && hourUTC < SESSIONS.newYork[1]) return 'New York';
  if (hourUTC >= SESSIONS.london[0] && hourUTC < SESSIONS.london[1]) return 'London';
  return 'Asia';
}

function eventBlock(time, events, beforeMinutes, afterMinutes) {
  return (events || []).some(e => {
    if (e.impact !== 'high') return false;
    return time >= e.time - beforeMinutes * 60_000 && time <= e.time + afterMinutes * 60_000;
  });
}

export function buildOrder({ consensus, working, last, riskPercent = 1, accountBalance = 10_000,
  events = [], beforeMinutes = 60, afterMinutes = 30, newsConfirmed = false, minConfidence = 55, mode = 'swing', spread = 0,
  symbol = DEFAULT_SYMBOL, contractSize, minLots, lotStep, maxLots, marketContext = {}, marketQuote }) {
  const cfg = symbolConfig(symbol);
  const checks = [];
  const check = (name, pass, detail) => checks.push({ name, pass, detail });
  const effectiveContractSize = contractSize ?? cfg.contractSize;
  const effectiveMinLots = minLots ?? cfg.minLots;
  const effectiveLotStep = lotStep ?? cfg.lotStep ?? 0.01;
  const brokerSizingValid = [effectiveContractSize, effectiveMinLots, effectiveLotStep]
    .every(value => Number.isFinite(value) && value > 0);
  check('Broker sizing parameters', brokerSizingValid,
    brokerSizingValid ? 'broker contract and lot-size values are valid' : 'invalid contract or lot-size specification');
  if (!brokerSizingValid) {
    return { action: 'none', reason: 'invalid contract or lot-size specification', checks };
  }
  const atrValue = working?.indicators?.atr14?.[working.i];
  const atrAvailable = Number.isFinite(atrValue) && atrValue > 0;
  check('ATR availability', atrAvailable, atrAvailable ? `ATR ${atrValue}` : 'ATR unavailable');
  if (!atrAvailable) return { action: 'none', reason: 'ATR unavailable', checks };
  const scalp = mode === 'scalp';
  const hasMarketQuote = marketQuote !== undefined;
  const quoteValid = !hasMarketQuote || (
    marketQuote?.symbol === symbol
    && Number.isFinite(marketQuote.bid)
    && Number.isFinite(marketQuote.ask)
    && marketQuote.bid > 0
    && marketQuote.ask >= marketQuote.bid
  );
  const quotePrice = hasMarketQuote
    ? quoteValid ? (consensus.consensus === 'long' ? marketQuote.ask : marketQuote.bid) : null
    : last.close;
  const quoteDriftLimit = hasMarketQuote && quoteValid
    ? Math.max(atrValue * 0.25, (marketQuote.ask - marketQuote.bid) * 2)
    : Infinity;
  const quoteAligned = Number.isFinite(quotePrice)
    && quotePrice > 0
    && Math.abs(quotePrice - last.close) <= quoteDriftLimit;
  const maxSpread = maxSpreadFor(symbol, last.close);
  const spreadPass = !scalp || (Number.isFinite(spread) && spread <= maxSpread);
  check('Spread cap', spreadPass,
    !scalp ? 'not required for this mode' : `spread ${Number.isFinite(spread) ? spread.toFixed(cfg.digits) : 'unavailable'} vs max ${maxSpread.toFixed(cfg.digits)}`);
  if (scalp && !spreadPass) {
    return {
      action: 'none',
      reason: `spread ${Number.isFinite(spread) ? spread.toFixed(cfg.digits) : 'unavailable'} above scalp max ${maxSpread.toFixed(cfg.digits)} on ${symbol}`,
      checks,
    };
  }
  checks.push(multiTimeframeConsensusCheck(consensus));
  check('Working tf agrees',
    consensus.consensus !== 'neutral' && consensus.consensus === working.direction,
    `${working.direction} on working timeframe; higher-timeframe bias is ${consensus.consensus}`);
  check('Confidence threshold', working.confidence >= minConfidence,
    `${working.confidence}% vs ${minConfidence}% required`);
  if (consensus.consensus === 'neutral') return { action: 'none', reason: 'no multi-timeframe consensus', checks };
  if (consensus.consensus !== working.direction) {
    return { action: 'none', reason: 'working-timeframe disagrees with higher-timeframe bias', checks };
  }
  if (working.confidence < minConfidence) {
    return { action: 'none', reason: `confidence ${working.confidence}% below ${minConfidence}% threshold`, checks };
  }
  const now = Date.now();

  // entry confirmation checklist — every item must pass before a trade is built
  const dirText = consensus.consensus === 'long' ? 'bullish' : 'bearish';
  const dirNum = consensus.consensus === 'long' ? 1 : -1;
  const smart = marketContext.smartMoney;

  check('Candle pattern', working.pattern ? working.pattern.bias === dirText || working.pattern.bias === 'neutral' : false, working.pattern ? `${working.pattern.name} (${working.pattern.bias})` : 'no pattern');
  check('Live executable quote', quoteValid && quoteAligned,
    !quoteValid ? 'current market quote unavailable or for a different symbol'
      : hasMarketQuote ? `${dirText === 'bullish' ? 'ask' : 'bid'} ${quotePrice}; within ${quoteDriftLimit.toFixed(cfg.digits)} of the analyzed close`
        : 'using analyzed candle close; live quote not supplied');
  const sr = working.supportResistance;
  const analysisPrice = quoteValid && Number.isFinite(quotePrice) ? quotePrice : last.close;
  const srOk = consensus.consensus === 'long' ? (sr.nearestSupport === null || analysisPrice - sr.nearestSupport < 10 * atrValue) : (sr.nearestResistance === null || sr.nearestResistance - analysisPrice < 10 * atrValue);
  check('Room to nearest S/R level', srOk, consensus.consensus === 'long' ? `support ${sr.nearestSupport ?? 'none'}` : `resistance ${sr.nearestResistance ?? 'none'}`);
  check(
    'High-impact news check',
    newsConfirmed === true && marketContext.calendarAvailable === true && !eventBlock(now, events, beforeMinutes, afterMinutes),
    marketContext.calendarAvailable !== true ? 'economic calendar feed unavailable; no entry' : newsConfirmed === true ? 'calendar reviewed; no high-impact event in blackout window' : 'calendar review not confirmed; no entry',
  );
  check('Market structure shift (MSS)', smart?.mss?.direction === dirText,
    smart?.mss?.direction === 'none' ? 'no recent swing break' : `${smart?.mss?.direction ?? 'unavailable'} ${smart?.mss?.level ?? ''}`);
  check('Liquidity sweep', smart?.liquiditySweep?.direction === dirText,
    smart?.liquiditySweep?.direction === 'none' ? 'no recent swing sweep and reclaim' : `${smart?.liquiditySweep?.direction} sweep at ${smart?.liquiditySweep?.level}`);
  const zone = [smart?.fvg, smart?.orderBlock].find(item => item?.direction === dirText);
  check('FVG / order-block POI', !!zone,
    zone ? `${smart.fvg === zone ? 'FVG' : 'order block'} ${zone.low}-${zone.high}` : 'no nearby directional FVG or order-block zone');
  const locationAligned = dirText === 'bullish'
    ? smart?.premiumDiscount === 'discount'
    : smart?.premiumDiscount === 'premium';
  check('Premium / discount', locationAligned,
    smart?.premiumDiscount ? `price in ${smart.premiumDiscount} half of recent range` : 'range unavailable');
  const fibonacci = marketContext.priceStructure?.fibonacci;
  const goldenZone = fibonacci?.direction === dirText ? fibonacci.goldenZone : null;
  const sniperZones = goldenZone
    ? [smart?.fvg, smart?.orderBlock]
      .filter(zone => zone?.direction === dirText)
      .map(zone => ({
        type: zone === smart.fvg ? 'FVG' : 'order block',
        low: Math.max(zone.low, goldenZone.low),
        high: Math.min(zone.high, goldenZone.high),
      }))
      .filter(zone => zone.low <= zone.high)
    : [];
  const sniperZone = sniperZones.find(zone => quotePrice >= zone.low && quotePrice <= zone.high);
  const sniperConfluence = mode !== 'sniper' || Boolean(sniperZone && quoteAligned);
  check('Sniper entry confluence', sniperConfluence,
    mode !== 'sniper' ? 'not required in this mode'
      : !goldenZone ? 'no directional Fibonacci golden zone'
        : !sniperZones.length ? 'no aligned FVG/order block overlaps the golden zone'
          : !quoteAligned ? 'live quote is not aligned with the analyzed candle'
            : !sniperZone ? `live quote ${quotePrice} is outside the aligned POI / Fibonacci overlaps`
              : `${dirText} price ${quotePrice} in ${sniperZone.type} / Fibonacci overlap ${sniperZone.low}-${sniperZone.high}`);
  const dxyBias = marketContext.dxy?.bias;
  const dxyAligned = symbol !== 'XAUUSD'
    || (marketContext.dxy?.available === true
      && ['bullish', 'bearish', 'neutral'].includes(dxyBias)
      && (dxyBias === 'neutral' || (dirText === 'bullish' ? dxyBias === 'bearish' : dxyBias === 'bullish')));
  check('DXY context', dxyAligned,
    marketContext.dxy?.available
      ? `DXY ${dxyBias}; ${symbol === 'XAUUSD' ? 'gold inverse-bias check' : 'macro context only'}`
      : 'DXY feed unavailable; macro confirmation not available');

  const requiredChecks = new Set([
    'Broker sizing parameters', 'ATR availability', 'Spread cap',
    'Multi-timeframe consensus', 'Working tf agrees', 'Confidence threshold',
    'Candle pattern', 'Room to nearest S/R level', 'High-impact news check',
    'Live executable quote', 'Market structure shift (MSS)', 'Liquidity sweep',
    'FVG / order-block POI', 'Premium / discount', 'DXY context',
  ]);
  if (mode === 'sniper') requiredChecks.add('Sniper entry confluence');
  const failed = checks.filter(c => requiredChecks.has(c.name) && !c.pass);
  if (failed.length) {
    return { action: 'none', reason: `entry not confirmed — failed: ${failed.map(f => f.name).join(', ')}`, checks };
  }

  const direction = dirNum;
  const entry = quotePrice;
  const slMult = scalp ? SCALP.SL_ATR_MULT : ATR_SL_MULTIPLIER;
  const stopDistance = Math.max(atrValue * slMult, maxSpread * 2);
  const stopLoss = direction === 1 ? entry - stopDistance : entry + stopDistance;
  const rr = scalp ? SCALP.RISK_REWARD : RISK_REWARD;
  const takeProfit = direction === 1 ? entry + stopDistance * rr : entry - stopDistance * rr;
  const ladder = scalp
    ? SCALP.LADDER_RR.map((r, i) => ({
        rr: `1:${r}`,
        closePct: SCALP.LADDER[i] * 100,
        price: direction === 1 ? entry + stopDistance * r : entry - stopDistance * r,
      }))
    : undefined;

  // position sizing: risk `riskPercent` of balance over stopDistance
  const riskAmount = accountBalance * riskPercent / 100;
  const rawLots = riskAmount / (stopDistance * effectiveContractSize);
  const lots = Number((Math.floor(rawLots / effectiveLotStep + 1e-9) * effectiveLotStep).toFixed(8));
  const withinBrokerLotLimits = lots >= effectiveMinLots && (!Number.isFinite(maxLots) || lots <= maxLots);
  check('Position sizing', withinBrokerLotLimits,
    withinBrokerLotLimits
      ? `${lots} lots within broker limits`
      : `calculated ${lots} lots; broker range ${effectiveMinLots}–${Number.isFinite(maxLots) ? maxLots : 'unlimited'}`);
  if (lots < effectiveMinLots) {
    return { action: 'none', reason: 'minimum lot size would exceed the configured risk budget', checks };
  }
  if (Number.isFinite(maxLots) && lots > maxLots) {
    return { action: 'none', reason: 'calculated position size exceeds the broker maximum lot size', checks };
  }

  return {
    action: 'enter',
    symbol,
    side: direction === 1 ? 'buy' : 'sell',
    entry, stopLoss, takeProfit,
    mode,
    ladder,
    maxHoldMinutes: scalp ? SCALP.MAX_HOLD_MINUTES : undefined,
    stopDistance,
    riskReward: `1:${rr}`,
    lots,
    contractSize: effectiveContractSize,
    minLots: effectiveMinLots,
    lotStep: effectiveLotStep,
    riskAmount: +riskAmount.toFixed(2),
    session: sessionOf(now),
    time: now,
    signalTime: last.time ?? now,
    checks,
    reason: `${consensus.consensus} bias confirmed on working timeframe with ${working.confidence}% confluence confidence`,
    votes: working.votes,
  };
}

export function generateSignal({ timeframes, events, ...opts }) {
  if (opts.symbol && !SYMBOLS[opts.symbol]) {
    const reason = `unsupported symbol ${opts.symbol} (supported: ${Object.keys(SYMBOLS).join(', ')})`;
    return {
      analysis: null,
      order: {
        action: 'none',
        reason,
        checks: [{ name: 'Supported market', pass: false, detail: reason }],
      },
      generatedAt: Date.now(),
    };
  }
  if (opts.mode === 'm1-sniper') return generateM1SniperSignal({ timeframes, events, ...opts });
  const mode = ['scalp', 'sniper'].includes(opts.mode) ? opts.mode : 'swing';
  const workingLabel = mode === 'swing' ? '1h' : 'M5';
  const altLabel = mode === 'swing' ? 'H1' : '5m';
  const mtf = multiTimeframeAnalysis(timeframes);
  const working = mtf.timeframes.find(t => t.label === workingLabel || t.label === altLabel);
  const worker = timeframes.find(t => t.label === workingLabel || t.label === altLabel);
  if (!worker) {
    const reason = `missing ${workingLabel} timeframe data`;
    return {
      analysis: mtf,
      order: {
        action: 'none',
        reason,
        checks: [
          multiTimeframeConsensusCheck(mtf),
          { name: 'Working timeframe data', pass: false, detail: reason },
        ],
      },
      generatedAt: Date.now(),
    };
  }
  const workingAnalysis = analyzeSeries(worker.candles);
  const marketContext = {
    ...opts.marketContext,
    smartMoney: analyzeSmartMoney(worker.candles),
    priceStructure: analyzePriceStructure(worker.candles),
  };
  const last = worker.candles[worker.candles.length - 1];
  const { mode: _mode, ...restOpts } = opts;
  const order = buildOrder({ consensus: mtf, working: workingAnalysis, last, mode, events, ...restOpts, marketContext });
  return { analysis: mtf, order: { ...order, mode: order.mode ?? mode }, marketContext, generatedAt: Date.now() };
}

export function detectM1Displacement(candles, direction, atrValue) {
  if (!Array.isArray(candles) || candles.length < 2 || !Number.isFinite(atrValue) || atrValue <= 0) return false;
  const last = candles[candles.length - 1];
  const previous = candles[candles.length - 2];
  const body = Math.abs(last.close - last.open);
  if (body < atrValue * 0.8) return false;
  return direction === 'bullish'
    ? last.close > last.open && last.close > previous.high
    : direction === 'bearish' && last.close < last.open && last.close < previous.low;
}

export function findM1PoiRetest(candles, direction, lookback = 3) {
  if (!Array.isArray(candles) || candles.length < 25 || !Number.isInteger(lookback) || lookback < 1) return null;
  const firstIndex = Math.max(24, candles.length - lookback);
  for (let index = candles.length - 1; index >= firstIndex; index--) {
    const bar = candles[index];
    const context = analyzeSmartMoney(candles.slice(0, index + 1));
    const zones = [
      context.fvg && { ...context.fvg, type: 'FVG' },
      context.orderBlock && { ...context.orderBlock, type: 'order block' },
    ].filter(zone => zone && zone.direction === direction && zone.index < index);
    for (const zone of zones) {
      const touched = bar.low <= zone.high && bar.high >= zone.low;
      const directionalClose = direction === 'bullish'
        ? bar.close > bar.open && bar.close >= zone.low
        : bar.close < bar.open && bar.close <= zone.high;
      if (touched && directionalClose) return { type: zone.type, low: zone.low, high: zone.high, time: bar.time };
    }
  }
  return null;
}

export function generateM1SniperSignal({
  timeframes,
  riskPercent = 1,
  accountBalance = 10_000,
  minConfidence = 60,
  spread = 0,
  events = [],
  newsConfirmed = false,
  symbol = DEFAULT_SYMBOL,
  contractSize,
  minLots,
  lotStep,
  maxLots,
  marketContext = {},
  marketQuote,
}) {
  const cfg = symbolConfig(symbol);
  const m1 = timeframes.find(timeframe => timeframe.label === 'M1');
  const closedM1 = m1?.candles.slice(0, -1) ?? [];
  const higherTimeframes = timeframes
    .filter(timeframe => timeframe.label !== 'M1')
    .map(timeframe => ({ ...timeframe, candles: timeframe.candles.slice(0, -1) }));
  const consensus = multiTimeframeAnalysis(higherTimeframes);
  if (closedM1.length < 50) {
    const checks = [
      multiTimeframeConsensusCheck(consensus),
      {
        name: 'M1 candle history',
        pass: false,
        detail: `${closedM1.length} completed M1 candles available; 50 are required`,
      },
    ];
    return {
      analysis: consensus,
      marketContext: {
        ...marketContext,
        smartMoney: analyzeSmartMoney(closedM1),
        priceStructure: analyzePriceStructure(closedM1),
      },
      order: {
        action: 'none',
        mode: 'm1-sniper',
        reason: 'at least 50 completed M1 candles are required',
        checks,
      },
      generatedAt: Date.now(),
    };
  }

  const working = analyzeSeries(closedM1);
  const last = closedM1[closedM1.length - 1];
  const direction = consensus.consensus === 'long' ? 'bullish' : consensus.consensus === 'short' ? 'bearish' : 'neutral';
  const side = direction === 'bullish' ? 'buy' : direction === 'bearish' ? 'sell' : null;
  const atrValues = working.indicators.atr14;
  const atrValue = atrValues[working.i];
  const structure = analyzePriceStructure(closedM1, 2);
  const smartMoney = analyzeSmartMoney(closedM1);
  const poiRetest = direction === 'neutral' ? null : findM1PoiRetest(closedM1, direction);
  const displacement = direction !== 'neutral' && detectM1Displacement(closedM1, direction, atrValue);
  const sweepFrames = new Set(['M5', 'M15', 'H1', 'H4']);
  const higherSweep = direction === 'neutral' ? null : higherTimeframes
    .filter(timeframe => sweepFrames.has(timeframe.label))
    .map(timeframe => ({
      timeframe: timeframe.label,
      sweep: analyzeSmartMoney(timeframe.candles).liquiditySweep,
    }))
    .find(item => item.sweep.direction === direction);
  const quoteValid = marketQuote?.symbol === symbol
    && Number.isFinite(marketQuote.bid)
    && Number.isFinite(marketQuote.ask)
    && marketQuote.bid > 0
    && marketQuote.ask >= marketQuote.bid;
  const entry = quoteValid && side ? (side === 'buy' ? marketQuote.ask : marketQuote.bid) : null;
  const maxDrift = Number.isFinite(atrValue) && quoteValid
    ? Math.max(atrValue * 0.25, (marketQuote.ask - marketQuote.bid) * 2)
    : 0;
  const quoteAligned = Number.isFinite(entry) && Math.abs(entry - last.close) <= maxDrift;
  const signalAge = Date.now() - last.time;
  const signalFresh = signalAge >= -5_000 && signalAge <= 125_000;
  const maxSpread = maxSpreadFor(symbol, last.close);
  const spreadOk = Number.isFinite(spread) && spread >= 0 && spread <= maxSpread;
  const eventIsBlocked = eventBlock(Date.now(), events, 60, 30);
  const dxyBias = marketContext.dxy?.bias;
  const dxyAligned = symbol !== 'XAUUSD'
    || (marketContext.dxy?.available === true
      && ['bullish', 'bearish', 'neutral'].includes(dxyBias)
      && (dxyBias === 'neutral' || (direction === 'bullish' ? dxyBias === 'bearish' : dxyBias === 'bullish')));
  const sr = working.supportResistance;
  const roomToStructure = direction === 'bullish'
    ? sr.nearestResistance === null || sr.nearestResistance - entry > atrValue * 0.5
    : direction === 'bearish'
      ? sr.nearestSupport === null || entry - sr.nearestSupport > atrValue * 0.5
      : false;
  const checks = [
    multiTimeframeConsensusCheck(consensus),
    { name: 'Working tf agrees', pass: side !== null && working.direction === (side === 'buy' ? 'long' : 'short'), detail: `${working.direction} on completed M1` },
    { name: 'Confidence threshold', pass: working.confidence >= minConfidence, detail: `${working.confidence}% vs ${minConfidence}% required` },
    { name: 'M1 candle freshness', pass: signalFresh, detail: signalFresh ? 'latest completed M1 candle is fresh' : `latest completed M1 candle is ${Math.round(signalAge / 1_000)}s old` },
    { name: 'M1 spread cap', pass: spreadOk, detail: `spread ${Number.isFinite(spread) ? spread.toFixed(cfg.digits) : 'unavailable'} vs max ${maxSpread.toFixed(cfg.digits)}` },
    { name: 'Live executable quote', pass: quoteAligned, detail: quoteAligned ? `live price within ${maxDrift.toFixed(cfg.digits)} of completed M1 close` : 'live quote unavailable or moved from the M1 signal' },
    { name: 'Room to nearest S/R level', pass: roomToStructure, detail: direction === 'bullish' ? `nearest resistance ${sr.nearestResistance ?? 'none'}` : `nearest support ${sr.nearestSupport ?? 'none'}` },
    { name: 'High-impact news check', pass: newsConfirmed && marketContext.calendarAvailable === true && !eventIsBlocked, detail: marketContext.calendarAvailable !== true ? 'economic calendar unavailable' : !newsConfirmed ? 'calendar review not confirmed' : eventIsBlocked ? 'high-impact event blackout window' : 'calendar reviewed; no high-impact event in blackout window' },
    { name: 'Liquidity sweep', pass: Boolean(higherSweep), detail: higherSweep ? `${higherSweep.timeframe} ${higherSweep.sweep.direction} sweep` : 'no recent directional sweep on M5, M15, H1, or H4' },
    { name: 'M1 displacement close', pass: displacement, detail: displacement ? 'completed M1 candle closed directionally beyond the previous candle with >= 0.8 ATR body' : 'no qualifying completed M1 displacement close' },
    { name: 'M1 POI retest', pass: Boolean(poiRetest), detail: poiRetest ? `${poiRetest.type} retest ${poiRetest.low}-${poiRetest.high}` : 'no aligned M1 FVG/order-block retest in the last three completed candles' },
    { name: 'DXY context', pass: dxyAligned, detail: marketContext.dxy?.available ? `DXY ${dxyBias}; gold inverse-bias check` : 'DXY feed unavailable' },
  ];
  const failed = checks.filter(check => !check.pass);
  const analysis = {
    ...consensus,
    timeframes: [
      ...consensus.timeframes,
      {
        label: 'M1',
        direction: working.direction,
        confidence: working.confidence,
        structure: working.structure.trend,
        score: working.score,
        rsi: working.indicators.rsi14[working.i],
        atr: atrValue,
        close: working.close,
        votes: working.votes,
        supportResistance: working.supportResistance,
      },
    ],
  };
  const marketState = {
    ...marketContext,
    smartMoney,
    priceStructure: structure,
    higherSweep,
    poiRetest,
    displacement,
  };
  if (failed.length) {
    return {
      analysis,
      marketContext: marketState,
      order: { action: 'none', mode: 'm1-sniper', checks, reason: `M1 sniper waiting — failed: ${failed.map(check => check.name).join(', ')}` },
      generatedAt: Date.now(),
    };
  }

  const effectiveContractSize = contractSize ?? cfg.contractSize;
  const effectiveMinLots = minLots ?? cfg.minLots;
  const effectiveLotStep = lotStep ?? cfg.lotStep;
  const sizingParametersValid = [effectiveContractSize, effectiveMinLots, effectiveLotStep, riskPercent, accountBalance]
    .every(value => Number.isFinite(value) && value > 0);
  checks.push({
    name: 'Broker sizing parameters',
    pass: sizingParametersValid,
    detail: sizingParametersValid ? 'account risk and broker lot-size values are valid' : 'invalid account or broker sizing parameters',
  });
  if (!sizingParametersValid) {
    return { analysis, marketContext: marketState, order: { action: 'none', mode: 'm1-sniper', checks, reason: 'invalid account or broker sizing parameters' }, generatedAt: Date.now() };
  }
  const stopBuffer = Math.max(spread * 2, atrValue * 0.1);
  const stopLoss = side === 'buy' ? last.low - stopBuffer : last.high + stopBuffer;
  const stopDistance = Math.abs(entry - stopLoss);
  const stopWithinLimit = Number.isFinite(stopDistance) && stopDistance > 0 && stopDistance <= atrValue * 1.5;
  checks.push({
    name: 'M1 structure stop',
    pass: stopWithinLimit,
    detail: stopWithinLimit ? `${stopDistance.toFixed(cfg.digits)} within the 1.5 ATR limit` : 'M1 structure requires a stop wider than the 1.5 ATR limit',
  });
  if (!stopWithinLimit) {
    return { analysis, marketContext: marketState, order: { action: 'none', mode: 'm1-sniper', checks, reason: 'M1 structure requires a stop wider than the 1.5 ATR limit' }, generatedAt: Date.now() };
  }
  const riskAmount = accountBalance * riskPercent / 100;
  const lots = Number((Math.floor((riskAmount / (stopDistance * effectiveContractSize)) / effectiveLotStep + 1e-9) * effectiveLotStep).toFixed(8));
  const withinBrokerLotLimits = lots >= effectiveMinLots && (!Number.isFinite(maxLots) || lots <= maxLots);
  checks.push({
    name: 'Position sizing',
    pass: withinBrokerLotLimits,
    detail: withinBrokerLotLimits
      ? `${lots} lots within broker limits`
      : `calculated ${lots} lots; broker range ${effectiveMinLots}–${Number.isFinite(maxLots) ? maxLots : 'unlimited'}`,
  });
  if (lots < effectiveMinLots) {
    return { analysis, marketContext: marketState, order: { action: 'none', mode: 'm1-sniper', checks, reason: 'minimum lot size would exceed the configured risk budget' }, generatedAt: Date.now() };
  }
  if (Number.isFinite(maxLots) && lots > maxLots) {
    return { analysis, marketContext: marketState, order: { action: 'none', mode: 'm1-sniper', checks, reason: 'calculated position size exceeds the broker maximum lot size' }, generatedAt: Date.now() };
  }

  const directionSign = side === 'buy' ? 1 : -1;
  const takeProfit = entry + directionSign * stopDistance * RISK_REWARD;
  return {
    analysis,
    marketContext: marketState,
    order: {
      action: 'enter',
      symbol,
      side,
      entry,
      stopLoss,
      takeProfit,
      mode: 'm1-sniper',
      stopDistance,
      riskReward: `1:${RISK_REWARD}`,
      lots,
      contractSize: effectiveContractSize,
      minLots: effectiveMinLots,
      lotStep: effectiveLotStep,
      riskAmount: +riskAmount.toFixed(2),
      time: Date.now(),
      signalTime: last.time,
      session: sessionOf(Date.now()),
      checks,
      reason: `M1 displacement and ${poiRetest.type} retest aligned with ${consensus.consensus} higher-timeframe bias and ${higherSweep.timeframe} liquidity sweep`,
      votes: working.votes,
    },
    generatedAt: Date.now(),
  };
}

export function classifyM1Exit(position, closedCandles) {
  if (!Array.isArray(closedCandles) || closedCandles.length < 30) return null;
  const side = position.side;
  const opposingDirection = side === 'buy' ? 'bearish' : 'bullish';
  const structure = analyzePriceStructure(closedCandles, 2);
  if (structure.breakEvent?.direction === opposingDirection) {
    return { reason: `M1 ${structure.breakEvent.type} against position`, candleTime: closedCandles[closedCandles.length - 1].time };
  }

  const current = analyzeSeries(closedCandles);
  const previous = analyzeSeries(closedCandles.slice(0, -1));
  const index = current.i;
  const previousIndex = previous.i;
  const ema9 = current.indicators.ema9[index];
  const ema21 = current.indicators.ema21[index];
  const previousEma9 = previous.indicators.ema9[previousIndex];
  const previousEma21 = previous.indicators.ema21[previousIndex];
  const crossedAgainst = side === 'buy'
    ? ema9 < ema21 && previousEma9 >= previousEma21
    : ema9 > ema21 && previousEma9 <= previousEma21;
  if (crossedAgainst) {
    return { reason: 'M1 EMA9/EMA21 reversal against position', candleTime: closedCandles[index].time };
  }

  const histogram = current.indicators.macd.hist;
  const rsiValue = current.indicators.rsi14[index];
  const fallingBearishMomentum = side === 'buy'
    ? rsiValue < 48 && histogram[index] < 0 && histogram[index] < histogram[index - 1] && histogram[index - 1] < histogram[index - 2]
    : rsiValue > 52 && histogram[index] > 0 && histogram[index] > histogram[index - 1] && histogram[index - 1] > histogram[index - 2];
  if (fallingBearishMomentum) {
    return { reason: 'M1 momentum exhaustion against position', candleTime: closedCandles[index].time };
  }
  return null;
}

/* ---------------- paper execution engine ---------------- */

export class PaperBroker {
  constructor({ balance = 10_000, riskPercent = 1, maxDailyLossPercent = 3, maxOpen = 3, commissionPerLot = 7 } = {}) {
    this.balance = balance;
    this.equityHigh = balance;
    this.riskPercent = riskPercent;
    this.maxDailyLossPercent = maxDailyLossPercent;
    this.maxOpen = maxOpen;
    this.commissionPerLot = commissionPerLot;
    this.positions = [];
    this.tradeLog = [];
    this.dailyPnl = {};
  }

  open(order) {
    if (this.positions.length >= this.maxOpen) return { ok: false, reason: 'max open trades reached' };
    const day = new Date(order.time).toISOString().slice(0, 10);
    if ((this.dailyPnl[day] ?? 0) <= -this.maxDailyLossPercent / 100 * 10_000) {
      return { ok: false, reason: 'daily loss limit reached — trading paused' };
    }
    const position = { ...order, id: crypto.randomUUID(), openedAt: order.time, status: 'open' };
    this.positions.push(position);
    return { ok: true, position };
  }

  /** tick: currentPrice for a symbol; closes positions on SL/TP hits.
   * contractSize defaults to gold sizing for backwards compatibility. */
  tick(price, time, candles = [], contractSize = 100) {
    const stillOpen = [];
    const closed = [];
    for (const pos of this.positions) {
      const hitStop = pos.side === 'buy' ? price <= pos.stopLoss : price >= pos.stopLoss;
      const hitTarget = pos.side === 'buy' ? price >= pos.takeProfit : price <= pos.takeProfit;
      if (hitStop || hitTarget) {
        const exit = hitTarget ? pos.takeProfit : pos.stopLoss;
        const move = (exit - pos.entry) * (pos.side === 'buy' ? 1 : -1);
        const pnl = move * (pos.contractSize ?? contractSize) * pos.lots - this.commissionPerLot * pos.lots * 2;
        this.balance += pnl;
        const day = new Date(time).toISOString().slice(0, 10);
        this.dailyPnl[day] = (this.dailyPnl[day] ?? 0) + pnl;
        this.tradeLog.push({ ...pos, exit, exitTime: time, pnl: +pnl.toFixed(2), outcome: hitTarget ? 'take-profit' : 'stop-loss' });
        closed.push(this.tradeLog[this.tradeLog.length - 1]);
      } else {
        stillOpen.push(pos);
      }
    }
    this.positions = stillOpen;
    this.equityHigh = Math.max(this.equityHigh, this.balance);
    return { closed, open: this.positions.length };
  }

  stats() {
    const closed = this.tradeLog;
    const wins = closed.filter(t => t.pnl > 0);
    const losses = closed.filter(t => t.pnl <= 0);
    const winRate = closed.length ? wins.length / closed.length * 100 : 0;
    const avgWin = wins.length ? wins.reduce((s, t) => s + t.pnl, 0) / wins.length : 0;
    const avgLoss = losses.length ? Math.abs(losses.reduce((s, t) => s + t.pnl, 0) / losses.length) : 0;
    return {
      balance: +this.balance.toFixed(2),
      equityHigh: +this.equityHigh.toFixed(2),
      openPositions: this.positions.length,
      totalTrades: closed.length,
      winRate: +winRate.toFixed(1),
      avgWin: +avgWin.toFixed(2),
      avgLoss: +avgLoss.toFixed(2),
      profitFactor: avgLoss ? +(avgWin / avgLoss).toFixed(2) : null,
      realizedPnl: +closed.reduce((s, t) => s + t.pnl, 0).toFixed(2),
      drawdown: +(this.equityHigh - this.balance).toFixed(2),
    };
  }
}
