import test from 'node:test';
import assert from 'node:assert/strict';
import { mt5TimeframeForInterval, normalizeMt5Candles, normalizeMt5Quote } from '../src/mt5-market-data.js';

test('maps analyzer intervals to MT5 timeframes', () => {
  assert.equal(mt5TimeframeForInterval('5m'), 'M5');
  assert.equal(mt5TimeframeForInterval('H1'), 'H1');
  assert.equal(mt5TimeframeForInterval('1d'), 'D1');
  assert.throws(() => mt5TimeframeForInterval('2m'), /Unsupported MT5 candle interval/);
});

test('normalizes and orders MT5 candles for analysis', () => {
  const candles = normalizeMt5Candles({
    candles: [
      { time: 2000, open: '4201', high: '4203', low: '4200', close: '4202', volume: 12 },
      { time: 1000, open: '4200', high: '4202', low: '4199', close: '4201', volume: 10 },
    ],
  });
  assert.deepEqual(candles.map(candle => candle.time), [1000, 2000]);
  assert.deepEqual(candles[1], { time: 2000, open: 4201, high: 4203, low: 4200, close: 4202, volume: 12 });
  assert.throws(() => normalizeMt5Candles({ candles: [] }), /no XAUUSD candles/);
  assert.throws(() => normalizeMt5Candles({
    candles: [{ time: 1000, open: 4200, high: 4198, low: 4199, close: 4201, volume: 0 }],
  }), /invalid XAUUSD candle data/);
});

test('normalizes a valid MT5 bid/ask quote and rejects crossed quotes', () => {
  const quote = normalizeMt5Quote({ bid: 4200.1, ask: 4200.3 });
  assert.equal(quote.bid, 4200.1);
  assert.equal(quote.ask, 4200.3);
  assert.ok(Math.abs(quote.spread - 0.2) < 1e-10);
  assert.throws(() => normalizeMt5Quote({ bid: 4200.3, ask: 4200.1 }), /invalid XAUUSD bid\/ask quote/);
});
