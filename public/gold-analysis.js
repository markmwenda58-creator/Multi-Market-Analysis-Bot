const REQUIRED_COLUMNS = ['open', 'high', 'low', 'close'];

function splitCsvRow(line) {
  const cells = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"') {
      if (quoted && line[i + 1] === '"') {
        cell += '"';
        i++;
      } else {
        quoted = !quoted;
      }
    } else if (char === ',' && !quoted) {
      cells.push(cell.trim());
      cell = '';
    } else {
      cell += char;
    }
  }
  if (quoted) throw new Error('CSV contains an unclosed quoted field.');
  cells.push(cell.trim());
  return cells;
}

export function parseCandles(csv) {
  if (typeof csv !== 'string' || !csv.trim()) throw new Error('The selected CSV file is empty.');
  const lines = csv.replace(/^\uFEFF/, '').split(/\r?\n/).filter(line => line.trim());
  if (lines.length < 2) throw new Error('The CSV needs a header row and at least one candle.');

  const headers = splitCsvRow(lines[0]).map(value => value.toLowerCase().replace(/[\s_-]+/g, ''));
  const positions = Object.fromEntries(headers.map((header, index) => [header, index]));
  const dateIndex = positions.date ?? positions.datetime ?? positions.timestamp ?? positions.time;
  const missing = REQUIRED_COLUMNS.filter(name => positions[name] === undefined);
  if (dateIndex === undefined || missing.length) {
    throw new Error('CSV headers must include Date (or Timestamp), Open, High, Low, and Close.');
  }

  const candles = lines.slice(1).map((line, index) => {
    const cells = splitCsvRow(line);
    const rowNumber = index + 2;
    const time = Date.parse(cells[dateIndex] || '');
    if (!Number.isFinite(time)) throw new Error(`Invalid date or timestamp on CSV row ${rowNumber}.`);
    const candle = { time };
    for (const column of ['open', 'high', 'low', 'close']) {
      const value = Number(cells[positions[column]]);
      if (!Number.isFinite(value) || value <= 0) throw new Error(`Invalid ${column} price on CSV row ${rowNumber}.`);
      candle[column] = value;
    }
    const volumeIndex = positions.volume;
    candle.volume = volumeIndex === undefined || cells[volumeIndex] === '' ? null : Number(cells[volumeIndex]);
    if (candle.volume !== null && (!Number.isFinite(candle.volume) || candle.volume < 0)) {
      throw new Error(`Invalid volume on CSV row ${rowNumber}.`);
    }
    if (candle.high < Math.max(candle.open, candle.close) || candle.low > Math.min(candle.open, candle.close) || candle.low > candle.high) {
      throw new Error(`Inconsistent OHLC prices on CSV row ${rowNumber}.`);
    }
    return candle;
  });

  candles.sort((a, b) => a.time - b.time);
  for (let i = 1; i < candles.length; i++) {
    if (candles[i].time === candles[i - 1].time) throw new Error('The CSV contains duplicate candle timestamps.');
  }
  return candles;
}

function movingAverage(values, period) {
  const output = Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) output[i] = sum / period;
  }
  return output;
}

function exponentialMovingAverage(values, period) {
  const output = Array(values.length).fill(null);
  if (values.length < period) return output;
  const multiplier = 2 / (period + 1);
  let average = values.slice(0, period).reduce((sum, value) => sum + value, 0) / period;
  output[period - 1] = average;
  for (let i = period; i < values.length; i++) {
    average = (values[i] - average) * multiplier + average;
    output[i] = average;
  }
  return output;
}

function exponentialMovingAverageNullable(values, period) {
  const output = Array(values.length).fill(null);
  const first = values.findIndex(value => value !== null);
  if (first < 0 || values.length - first < period) return output;
  const multiplier = 2 / (period + 1);
  let average = values.slice(first, first + period).reduce((sum, value) => sum + value, 0) / period;
  const seedIndex = first + period - 1;
  output[seedIndex] = average;
  for (let i = seedIndex + 1; i < values.length; i++) {
    average = (values[i] - average) * multiplier + average;
    output[i] = average;
  }
  return output;
}

function averageTrueRange(candles, period = 14) {
  const ranges = candles.map((candle, index) => {
    if (index === 0) return candle.high - candle.low;
    return Math.max(
      candle.high - candle.low,
      Math.abs(candle.high - candles[index - 1].close),
      Math.abs(candle.low - candles[index - 1].close),
    );
  });
  return movingAverage(ranges, period);
}

function relativeStrengthIndex(values, period = 14) {
  const output = Array(values.length).fill(null);
  if (values.length <= period) return output;
  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const change = values[i] - values[i - 1];
    gains += Math.max(change, 0);
    losses += Math.max(-change, 0);
  }
  let averageGain = gains / period;
  let averageLoss = losses / period;
  const indexRsi = (gain, loss) => loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss);
  output[period] = indexRsi(averageGain, averageLoss);
  for (let i = period + 1; i < values.length; i++) {
    const change = values[i] - values[i - 1];
    averageGain = (averageGain * (period - 1) + Math.max(change, 0)) / period;
    averageLoss = (averageLoss * (period - 1) + Math.max(-change, 0)) / period;
    output[i] = indexRsi(averageGain, averageLoss);
  }
  return output;
}

export function analyzeCandles(candles) {
  const closes = candles.map(candle => candle.close);
  const sma20 = movingAverage(closes, 20);
  const sma50 = movingAverage(closes, 50);
  const rsi14 = relativeStrengthIndex(closes);
  const ema12 = exponentialMovingAverage(closes, 12);
  const ema26 = exponentialMovingAverage(closes, 26);
  const macd = closes.map((_, index) =>
    ema12[index] === null || ema26[index] === null ? null : ema12[index] - ema26[index]);
  const macdSignal = exponentialMovingAverageNullable(macd, 9);
  const atr14 = averageTrueRange(candles);
  const bollingerUpper = Array(closes.length).fill(null);
  const bollingerLower = Array(closes.length).fill(null);
  for (let i = 19; i < closes.length; i++) {
    const window = closes.slice(i - 19, i + 1);
    const mean = sma20[i];
    const deviation = Math.sqrt(window.reduce((sum, value) => sum + (value - mean) ** 2, 0) / 20);
    bollingerUpper[i] = mean + 2 * deviation;
    bollingerLower[i] = mean - 2 * deviation;
  }
  const signals = candles.map((candle, index) => {
    if (sma20[index] === null || sma50[index] === null || rsi14[index] === null) return 'neutral';
    if (candle.close > sma50[index] && sma20[index] > sma50[index] && rsi14[index] < 70) return 'bullish';
    if (candle.close < sma50[index] && sma20[index] < sma50[index] && rsi14[index] > 30) return 'bearish';
    return 'neutral';
  });
  return { sma20, sma50, rsi14, macd, macdSignal, atr14, bollingerUpper, bollingerLower, signals };
}

function eventBlocksEntry(time, interval, events, beforeMinutes, afterMinutes) {
  return events.some(event => {
    if (event.impact !== 'high') return false;
    if (interval >= 24 * 60 * 60 * 1000) {
      return event.time >= time && event.time < time + interval;
    }
    return time >= event.time - beforeMinutes * 60_000 && time <= event.time + afterMinutes * 60_000;
  });
}

export function getEntrySetup(candles, analysis, options = {}) {
  if (candles.length < 51) {
    return {
      direction: 'wait',
      confirmations: [],
      score: 0,
      total: 5,
      entry: null,
      stop: null,
      target: null,
      riskReward: null,
      reason: 'Import at least 51 candles to evaluate an entry.',
    };
  }

  const index = candles.length - 1;
  const last = candles[index];
  const previous = candles[index - 1];
  const rsi = analysis.rsi14[index];
  const macd = analysis.macd[index];
  const macdSignal = analysis.macdSignal[index];
  const middleBand = analysis.sma20[index];
  const checks = [
    { name: 'Trend (SMA 20 / 50)', bullish: last.close > analysis.sma20[index] && analysis.sma20[index] > analysis.sma50[index], bearish: last.close < analysis.sma20[index] && analysis.sma20[index] < analysis.sma50[index] },
    { name: 'MACD momentum', bullish: macd !== null && macdSignal !== null && macd > macdSignal, bearish: macd !== null && macdSignal !== null && macd < macdSignal },
    { name: 'RSI (14)', bullish: rsi >= 50 && rsi < 70, bearish: rsi > 30 && rsi <= 50 },
    { name: 'Bollinger midline', bullish: last.close > middleBand, bearish: last.close < middleBand },
    { name: 'Price action', bullish: last.close > previous.close, bearish: last.close < previous.close },
  ];
  const bullishCount = checks.filter(check => check.bullish).length;
  const bearishCount = checks.filter(check => check.bearish).length;
  let direction = bullishCount >= 4 ? 'long' : bearishCount >= 4 ? 'short' : 'wait';
  const confirmedDirection = direction;
  let reason = direction === 'wait'
    ? 'Fewer than 4 of 5 checks agree; wait for stronger confluence.'
    : `${Math.max(bullishCount, bearishCount)} of 5 checks align for a ${direction} setup.`;

  const intervals = candles.slice(1).map((candle, candleIndex) => candle.time - candles[candleIndex].time).filter(value => value > 0).sort((a, b) => a - b);
  const interval = intervals.length ? intervals[Math.floor(intervals.length / 2)] : 0;
  if (direction !== 'wait' && eventBlocksEntry(last.time, interval, options.events || [], 60, 30)) {
    direction = 'wait';
    reason = 'A manually entered high-impact event is inside the entry blackout window.';
  }

  const score = confirmedDirection === 'short' ? bearishCount : bullishCount;
  const result = {
    direction,
    confirmations: checks.map(check => ({
      name: check.name,
      status: confirmedDirection === 'wait' ? 'neutral' : check[confirmedDirection === 'long' ? 'bullish' : 'bearish'] ? 'confirms' : 'does not confirm',
    })),
    score,
    total: checks.length,
    entry: null,
    stop: null,
    target: null,
    riskReward: null,
    atr: analysis.atr14[index],
    reason,
  };
  if (direction === 'wait') return result;

  const recent = candles.slice(Math.max(0, index - 9), index + 1);
  const swingLow = Math.min(...recent.map(candle => candle.low));
  const swingHigh = Math.max(...recent.map(candle => candle.high));
  const atrDistance = result.atr * 1.5;
  const stop = direction === 'long'
    ? Math.min(swingLow, last.close - atrDistance)
    : Math.max(swingHigh, last.close + atrDistance);
  const risk = Math.abs(last.close - stop);
  if (!Number.isFinite(risk) || risk <= 0) {
    return { ...result, direction: 'wait', reason: 'Could not calculate a valid stop from the imported candle data.' };
  }
  return {
    ...result,
    entry: last.close,
    stop,
    target: last.close + (direction === 'long' ? 2 : -2) * risk,
    riskReward: 2,
  };
}

export function runBacktest(candles, analysis, options = {}) {
  if (candles.length < 51) throw new Error('Import at least 51 candles to run a backtest.');
  const units = Number(options.units);
  const costPerSide = Number(options.costPerSide);
  if (!Number.isFinite(units) || units <= 0 || !Number.isFinite(costPerSide) || costPerSide < 0) {
    throw new Error('Position size must be positive and estimated costs cannot be negative.');
  }
  const events = options.events || [];
  const beforeMinutes = Number(options.beforeMinutes ?? 60);
  const afterMinutes = Number(options.afterMinutes ?? 30);
  const intervals = candles.slice(1).map((candle, index) => candle.time - candles[index].time).filter(value => value > 0);
  const interval = intervals.length ? intervals.sort((a, b) => a - b)[Math.floor(intervals.length / 2)] : 0;
  const trades = [];
  let position = null;

  const closePosition = (price, time) => {
    const gross = (price - position.entry) * position.direction * units;
    const net = gross - (2 * costPerSide * units);
    trades.push({
      direction: position.direction === 1 ? 'long' : 'short',
      entryTime: position.time,
      exitTime: time,
      entry: position.entry,
      exit: price,
      net,
    });
    position = null;
  };

  for (let index = 49; index < candles.length - 1; index++) {
    const signal = analysis.signals[index];
    const desired = signal === 'bullish' ? 1 : signal === 'bearish' ? -1 : 0;
    const next = candles[index + 1];
    if (position && position.direction !== desired) closePosition(next.open, next.time);
    if (!position && desired !== 0 && !eventBlocksEntry(next.time, interval, events, beforeMinutes, afterMinutes)) {
      position = { direction: desired, entry: next.open, time: next.time };
    }
  }
  if (position) {
    const last = candles[candles.length - 1];
    closePosition(last.close, last.time);
  }

  let equity = 0;
  let peak = 0;
  let maxDrawdown = 0;
  for (const trade of trades) {
    equity += trade.net;
    peak = Math.max(peak, equity);
    maxDrawdown = Math.max(maxDrawdown, peak - equity);
  }
  const winners = trades.filter(trade => trade.net > 0).length;
  return {
    trades,
    net: equity,
    winRate: trades.length ? winners / trades.length * 100 : 0,
    maxDrawdown,
  };
}
