const TIMEFRAMES = {
  m1: 'M1',
  '1m': 'M1',
  m5: 'M5',
  '5m': 'M5',
  m15: 'M15',
  '15m': 'M15',
  h1: 'H1',
  '1h': 'H1',
  h4: 'H4',
  '4h': 'H4',
  d1: 'D1',
  '1d': 'D1',
};

export function mt5TimeframeForInterval(interval) {
  const timeframe = TIMEFRAMES[String(interval).toLowerCase()];
  if (!timeframe) throw new Error(`Unsupported MT5 candle interval: ${interval}.`);
  return timeframe;
}

export function normalizeMt5Candles(payload) {
  if (!Array.isArray(payload?.candles) || payload.candles.length === 0) {
    throw new Error('MT5 bridge returned no XAUUSD candles.');
  }

  const candles = payload.candles.map(candle => {
    const normalized = {
      time: Number(candle.time),
      open: Number(candle.open),
      high: Number(candle.high),
      low: Number(candle.low),
      close: Number(candle.close),
      volume: Number(candle.volume),
    };
    if (!Object.values(normalized).every(Number.isFinite)
      || normalized.time <= 0 || normalized.volume < 0
      || normalized.high < Math.max(normalized.open, normalized.close)
      || normalized.low > Math.min(normalized.open, normalized.close)
      || normalized.high < normalized.low) {
      throw new Error('MT5 bridge returned invalid XAUUSD candle data.');
    }
    return normalized;
  });

  return candles.sort((a, b) => a.time - b.time);
}

export function normalizeMt5Quote(payload) {
  const bid = Number(payload?.bid);
  const ask = Number(payload?.ask);
  if (!Number.isFinite(bid) || !Number.isFinite(ask) || bid <= 0 || ask < bid) {
    throw new Error('MT5 bridge returned an invalid XAUUSD bid/ask quote.');
  }
  return { bid, ask, spread: ask - bid };
}
