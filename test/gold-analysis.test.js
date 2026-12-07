import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeCandles, getEntrySetup, parseCandles, runBacktest } from '../public/gold-analysis.js';

function candlesFromCloses(closes, interval = 60_000) {
  return closes.map((close, index) => ({
    time: Date.UTC(2025, 0, 1) + index * interval,
    open: close,
    high: close + 1,
    low: close - 1,
    close,
    volume: null,
  }));
}

function trendingCloses(length) {
  return Array.from({ length }, (_, index) => 100 + Math.floor(index / 4) * 2 + [0, 2, 1, 3][index % 4]);
}

test('parses CSV headers, quoted timestamps and sorts candles chronologically', () => {
  const parsed = parseCandles('Timestamp,Open,High,Low,Close,Volume\n"2025-01-02T00:00:00Z",2,3,1,2.5,10\n2025-01-01T00:00:00Z,1,2,0.5,1.5,8');
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].close, 1.5);
  assert.equal(parsed[1].volume, 10);
});

test('rejects invalid OHLC data and duplicate timestamps explicitly', () => {
  assert.throws(() => parseCandles('Date,Open,High,Low,Close\n2025-01-01,3,2,1,2'), /Inconsistent OHLC/);
  assert.throws(() => parseCandles('Date,Open,High,Low,Close\n2025-01-01,2,3,1,2\n2025-01-01,2,3,1,2'), /duplicate candle timestamps/);
});

test('requires a full indicator window before emitting a directional signal', () => {
  const short = analyzeCandles(candlesFromCloses(Array.from({ length: 49 }, (_, i) => 100 + i)));
  assert.equal(short.signals[48], 'neutral');
  const long = analyzeCandles(candlesFromCloses(trendingCloses(60)));
  assert.equal(long.signals[59], 'bullish');
});

test('builds a long entry plan only when four indicators confirm and calculates a 2R target', () => {
  const candles = candlesFromCloses(trendingCloses(60));
  const analysis = analyzeCandles(candles);
  const setup = getEntrySetup(candles, analysis);
  assert.equal(setup.direction, 'long');
  assert.ok(setup.score >= 4);
  assert.equal(setup.entry, candles[59].close);
  assert.ok(setup.stop < setup.entry);
  assert.ok(Math.abs((setup.target - setup.entry) - (setup.entry - setup.stop) * 2) < 1e-10);
});

test('entry analysis waits for sufficient candles and rejects weak confluence', () => {
  const shortCandles = candlesFromCloses(Array.from({ length: 20 }, (_, index) => 100 + index));
  assert.equal(getEntrySetup(shortCandles, analyzeCandles(shortCandles)).direction, 'wait');

  const flatCandles = candlesFromCloses(Array(60).fill(100));
  const setup = getEntrySetup(flatCandles, analyzeCandles(flatCandles));
  assert.equal(setup.direction, 'wait');
  assert.equal(setup.entry, null);
});

test('short plans place stops above entry and high-impact events block entries', () => {
  const candles = candlesFromCloses(Array.from({ length: 60 }, (_, index) =>
    200 - Math.floor(index / 4) * 2 - [0, 2, 1, 3][index % 4]));
  const analysis = analyzeCandles(candles);
  const setup = getEntrySetup(candles, analysis);
  assert.equal(setup.direction, 'short');
  assert.ok(setup.stop > setup.entry);
  assert.ok(setup.target < setup.entry);

  const blocked = getEntrySetup(candles, analysis, {
    events: [{ impact: 'high', time: candles[candles.length - 1].time }],
  });
  assert.equal(blocked.direction, 'wait');
  assert.equal(blocked.entry, null);
  assert.match(blocked.reason, /high-impact event/);
});

test('backtest enters on the next candle open and calculates per-side costs', () => {
  const candles = candlesFromCloses(trendingCloses(60));
  const analysis = analyzeCandles(candles);
  const report = runBacktest(candles, analysis, { units: 1, costPerSide: 0.5 });
  assert.equal(report.trades.length, 1);
  assert.equal(report.trades[0].entryTime, candles[50].time);
  assert.equal(report.trades[0].entry, candles[50].open);
  assert.equal(report.trades[0].exit, candles[59].close);
  assert.equal(report.net, report.trades[0].net);
});

test('high-impact USD event dates suppress daily-bar entries', () => {
  const candles = candlesFromCloses(trendingCloses(60), 24 * 60 * 60 * 1000);
  const analysis = analyzeCandles(candles);
  const report = runBacktest(candles, analysis, {
    units: 1,
    costPerSide: 0,
    events: [{ impact: 'high', time: candles[50].time + 60 * 60 * 1000 }],
  });
  assert.equal(report.trades.length, 1);
  assert.equal(report.trades[0].entryTime, candles[51].time);
});
