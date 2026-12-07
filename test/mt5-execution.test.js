import test from 'node:test';
import assert from 'node:assert/strict';
import { mt5SignalKey, validateMt5AutoOrder } from '../src/mt5-execution.js';

const now = Date.now();
const checks = [
  'Multi-timeframe consensus',
  'Working tf agrees',
  'Confidence threshold',
  'Candle pattern',
  'Live executable quote',
  'Room to nearest S/R level',
  'High-impact news check',
  'Market structure shift (MSS)',
  'Liquidity sweep',
  'FVG / order-block POI',
  'Premium / discount',
  'Sniper entry confluence',
  'DXY context',
].map(name => ({ name, pass: true }));
const validOrder = {
  action: 'enter',
  symbol: 'XAUUSD',
  side: 'buy',
  entry: 4200.2,
  stopLoss: 4198.2,
  takeProfit: 4240.2,
  lots: 0.1,
  time: now,
  signalTime: now - 60_000,
  mode: 'scalp',
  checks,
};
const quote = { symbol: 'XAUUSD', bid: 4200.1, ask: 4200.2, spread: 0.1 };

test('accepts a fresh fully-confirmed XAUUSD order at the live quote', () => {
  assert.deepEqual(validateMt5AutoOrder(validOrder, quote, now), {
    price: 4200.2,
    stopDistance: 2,
    maxDrift: 0.5,
  });
});

test('blocks non-MT5 instruments, failed confirmations, stale orders, and excessive price drift', () => {
  assert.throws(() => validateMt5AutoOrder({ ...validOrder, symbol: 'BTCUSD' }, quote, now), /limited to XAUUSD/);
  assert.throws(() => validateMt5AutoOrder({ ...validOrder, checks: [{ pass: false }] }, quote, now), /Every signal confirmation/);
  assert.throws(() => validateMt5AutoOrder({ ...validOrder, time: now - 91_000 }, quote, now), /stale/);
  assert.throws(() => validateMt5AutoOrder(validOrder, { ...quote, ask: 4201 }, now), /moved too far/);
  assert.throws(() => validateMt5AutoOrder({ ...validOrder, stopLoss: 4201 }, quote, now), /Stop loss and take profit/);
});

test('signal keys are stable for repeated scans of the same candle', () => {
  assert.equal(mt5SignalKey(validOrder), mt5SignalKey({ ...validOrder, time: now + 10_000 }));
});

test('accepts M1 Sniper only when its sweep, displacement, and POI retest checks pass', () => {
  const m1Checks = [
    'Multi-timeframe consensus',
    'Working tf agrees',
    'Confidence threshold',
    'M1 candle freshness',
    'M1 spread cap',
    'Live executable quote',
    'Room to nearest S/R level',
    'High-impact news check',
    'Liquidity sweep',
    'M1 displacement close',
    'M1 POI retest',
    'DXY context',
  ].map(name => ({ name, pass: true }));
  const m1Order = { ...validOrder, mode: 'm1-sniper', checks: m1Checks };
  assert.equal(validateMt5AutoOrder(m1Order, quote, now).price, quote.ask);
  assert.throws(() => validateMt5AutoOrder(m1Order, { ...quote, spread: 0.61, ask: quote.bid + 0.61 }, now), /spread exceeds/);
  assert.throws(() => validateMt5AutoOrder({
    ...m1Order,
    signalTime: now - 126_000,
  }, quote, now), /M1 signal candle is stale/);
  assert.throws(() => validateMt5AutoOrder({
    ...m1Order,
    checks: m1Checks.filter(check => check.name !== 'M1 POI retest'),
  }, quote, now), /missing required analysis checks/);
});
