import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzePriceStructure, analyzeSmartMoney, buildOrder, classifyM1Exit, detectM1Displacement, findM1PoiRetest, generateSignal, multiTimeframeAnalysis, PaperBroker, atr, SCALP, SYMBOLS, splitLotsForEntries } from '../public/bot-engine.js';

// deterministic trending candles
function makeCandles(n, { start = 2000, step = 1, noise = 0.4 } = {}) {
  const candles = [];
  let price = start;
  for (let i = 0; i < n; i++) {
    const drift = i % 7 === 0 ? -step * 0.5 : step;
    const o = price;
    price += drift + Math.sin(i) * noise;
    const high = Math.max(o, price) + 0.5;
    const low = Math.min(o, price) - 0.5;
    candles.push({ time: Date.UTC(2026, 0, 1, i), open: o, high, low, close: price, volume: 100 + i });
  }
  return candles;
}

const upTf = ['M1', 'M5', 'M15', 'H1', 'H4', 'D1'].map(label => ({ label, candles: makeCandles(250) }));

test('multi-timeframe analysis detects an uptrend bias', () => {
  const mtf = multiTimeframeAnalysis(upTf);
  assert.equal(mtf.consensus, 'long');
  assert.ok(Array.isArray(mtf.timeframes[0].supportResistance.supports));
});

test('swing mode produces a 1:20 risk-reward order in a clean uptrend', () => {
  const report = generateSignal({ timeframes: upTf, riskPercent: 1, accountBalance: 10000, mode: 'swing' });
  if (report.order.action === 'enter') {
    assert.equal(report.order.riskReward, '1:20');
    const dist = report.order.side === 'buy'
      ? report.order.takeProfit - report.order.entry
      : report.order.entry - report.order.takeProfit;
    const exactStop = report.order.side === 'buy'
      ? report.order.entry - report.order.stopLoss
      : report.order.stopLoss - report.order.entry;
    assert.ok(Math.abs(dist - exactStop * 20) < 0.01);
  } else {
    assert.ok(typeof report.order.reason === 'string');
  }
});

test('scalp mode includes a partial-close ladder ending at 1:20', () => {
  const report = generateSignal({ timeframes: upTf, riskPercent: 1, accountBalance: 10000, mode: 'scalp', newsConfirmed: true });
  assert.equal(report.order.mode, 'scalp');
  if (report.order.action === 'enter') {
    assert.equal(report.order.riskReward, '1:20');
    assert.ok(Array.isArray(report.order.ladder));
    assert.deepEqual(report.order.ladder.map(s => s.rr), ['1:5', '1:10', '1:20']);
    assert.equal(report.order.ladder[2].closePct, 50);
    const dist = report.order.takeProfit - report.order.entry;
    const exactStop = report.order.entry - report.order.stopLoss;
    assert.ok(Math.abs(dist - exactStop * 20) < 0.01);
  } else {
    assert.ok(typeof report.order.reason === 'string');
  }
});

test('scalp mode refuses entries when the spread is too wide', () => {
  const report = generateSignal({ timeframes: upTf, mode: 'scalp', spread: SCALP.MAX_SPREAD_USD + 0.1 });
  assert.notEqual(report.order.action, 'enter');
  assert.match(report.order.reason, /spread/);
  assert.equal(report.order.checks.find(check => check.name === 'Spread cap').pass, false);
});

test('entry suggestions require explicit high-impact news confirmation', () => {
  const report = generateSignal({ timeframes: upTf, mode: 'swing', marketContext: { calendarAvailable: true } });
  assert.notEqual(report.order.action, 'enter');
  const newsCheck = report.order.checks.find(check => check.name === 'High-impact news check');
  assert.equal(newsCheck.pass, false);
  assert.match(newsCheck.detail, /calendar review not confirmed/);

  const unavailable = generateSignal({
    timeframes: upTf,
    mode: 'swing',
    newsConfirmed: true,
    marketContext: { calendarAvailable: false },
  });
  const unavailableCheck = unavailable.order.checks.find(check => check.name === 'High-impact news check');
  assert.equal(unavailableCheck.pass, false);
  assert.match(unavailableCheck.detail, /feed unavailable/);
});

test('high-impact blackout returns the failed checklist instead of hiding it', () => {
  const report = generateSignal({
    timeframes: upTf,
    mode: 'swing',
    events: [{ impact: 'high', time: Date.now() }],
    newsConfirmed: true,
    marketContext: { calendarAvailable: true },
  });
  const newsCheck = report.order.checks.find(check => check.name === 'High-impact news check');
  assert.notEqual(report.order.action, 'enter');
  assert.equal(newsCheck.pass, false);
  assert.match(newsCheck.detail, /blackout window/);
});

test('BTCUSD uses its own feed and broker-style contract sizing for scalp signals', () => {
  assert.equal(SYMBOLS.BTCUSD.feed, 'BTCUSDT');
  const report = generateSignal({
    timeframes: upTf,
    riskPercent: 1,
    accountBalance: 10000,
    mode: 'scalp',
    symbol: 'BTCUSD',
    spread: 0,
  });
  assert.equal(report.analysis.consensus, 'long');
  if (report.order.action === 'enter') {
    assert.equal(report.order.symbol, 'BTCUSD');
    assert.equal(report.order.contractSize, 1);
    assert.ok(report.order.lots * report.order.stopDistance <= report.order.riskAmount);
  } else {
    assert.ok(typeof report.order.reason === 'string');
  }
});

test('BTCUSD scalp signals reject a spread above the price-relative limit', () => {
  const report = generateSignal({
    timeframes: upTf,
    mode: 'scalp',
    symbol: 'BTCUSD',
    spread: 10,
  });
  assert.notEqual(report.order.action, 'enter');
  assert.match(report.order.reason, /spread/);
});

test('automatic entry splitting respects minimum lot, lot step, and total size', () => {
  const entries = splitLotsForEntries(0.05, 0.01, 0.01);
  assert.deepEqual(entries, [0.02, 0.02, 0.01]);
  assert.equal(entries.reduce((sum, lots) => sum + lots, 0), 0.05);
  assert.deepEqual(splitLotsForEntries(0.03, 0.02, 0.01), [0.03]);
  assert.throws(() => splitLotsForEntries(0.01, 0.01, 0), /must be positive/);
});

test('generateSignal refuses to trade without consensus', () => {
  const up = makeCandles(250);
  const down = makeCandles(250, { step: -1 });
  const report = generateSignal({
    timeframes: [{ label: 'M1', candles: up }, { label: 'M5', candles: down }, { label: 'H1', candles: up }, { label: 'H4', candles: down }],
  });
  assert.notEqual(report.order.action, 'enter');
});

test('paper broker closes at take-profit with 20R gross P&L', () => {
  const broker = new PaperBroker({ balance: 10000, commissionPerLot: 0 });
  const order = {
    action: 'enter', symbol: 'XAUUSD', side: 'buy', entry: 2000,
    stopLoss: 1997, takeProfit: 2000 + 3 * 20, lots: 0.01, time: Date.now(),
  };
  broker.open(order);
  const res = broker.tick(order.takeProfit, Date.now());
  assert.equal(broker.positions.length, 0);
  assert.equal(res.closed.length, 1);
  assert.equal(res.closed[0].outcome, 'take-profit');
  assert.ok(res.closed[0].pnl > 0);
});

test('paper broker uses the selected instrument contract size', () => {
  const broker = new PaperBroker({ balance: 10000, commissionPerLot: 0 });
  const order = {
    action: 'enter', symbol: 'BTCUSD', side: 'buy', entry: 50000,
    stopLoss: 49900, takeProfit: 50200, lots: 0.1, contractSize: 1, time: Date.now(),
  };
  broker.open(order);
  const result = broker.tick(order.takeProfit, Date.now());
  assert.equal(result.closed[0].pnl, 20);
});

test('paper broker enforces max open positions', () => {
  const broker = new PaperBroker({ maxOpen: 1 });
  const order = { action: 'enter', symbol: 'XAUUSD', side: 'buy', entry: 2000, stopLoss: 1990, takeProfit: 2100, lots: 0.01, time: Date.now() };
  assert.equal(broker.open(order).ok, true);
  assert.equal(broker.open(order).ok, false);
});

test('ATR is positive and finite on real-shaped candles', () => {
  const values = atr(makeCandles(100));
  const last = values[values.length - 1];
  assert.ok(Number.isFinite(last) && last > 0);
});

test('candle patterns detect engulfing and hammer', async () => {
  const { detectCandlePattern } = await import('../public/bot-engine.js');
  const hammer = [
    { time: 1, open: 2000, high: 2001, low: 1990, close: 1999 },
    { time: 2, open: 2000, high: 2001, low: 1990, close: 1999 },
    { time: 3, open: 2000, high: 2000.5, low: 1992, close: 2000.2 },
  ];
  assert.equal(detectCandlePattern(hammer).bias, 'bullish');
  const engulf = [
    { time: 1, open: 2000, high: 2001, low: 1999, close: 2000.5 },
    { time: 2, open: 2000.4, high: 2000.5, low: 1999, close: 1999.2 },
    { time: 3, open: 1999.0, high: 2002, low: 1998.9, close: 2001.5 },
  ];
  const p = detectCandlePattern(engulf);
  assert.equal(p.bias, 'bullish');
  assert.match(p.name, /engulfing/i);
});

test('supportResistance returns levels on both sides of price', async () => {
  const { supportResistance } = await import('../public/bot-engine.js');
  const candles = [];
  let price = 2000;
  for (let i = 0; i < 60; i++) {
    const swing = i % 10 === 5;
    price += swing ? -8 : 1;
    candles.push({ time: i, open: price - 0.5, high: price + 0.5, low: price - 1, close: price });
  }
  const sr = supportResistance(candles);
  assert.ok(Array.isArray(sr.supports) && Array.isArray(sr.resistances));
  if (sr.nearestSupport) assert.ok(sr.nearestSupport < candles[candles.length - 1].close);
  if (sr.nearestResistance) assert.ok(sr.nearestResistance > candles[candles.length - 1].close);
});

test('smart-money analysis detects a sweep, MSS, and fair-value gap from candles', () => {
  const candles = Array.from({ length: 30 }, (_, i) => ({
    time: i,
    open: 100,
    high: 101,
    low: 97,
    close: 100,
    volume: 100,
  }));
  candles[25] = { time: 25, open: 100, high: 103, low: 97, close: 100, volume: 100 };
  candles[27] = { time: 27, open: 97.5, high: 98, low: 96, close: 97.8, volume: 100 };
  candles[28] = { time: 28, open: 98, high: 100, low: 95, close: 99, volume: 300 };
  candles[29] = { time: 29, open: 103.5, high: 104.5, low: 99.5, close: 104, volume: 200 };

  const smart = analyzeSmartMoney(candles);
  assert.equal(smart.liquiditySweep.direction, 'bullish');
  assert.equal(smart.mss.direction, 'bullish');
  assert.equal(smart.fvg.direction, 'bullish');
});

test('price structure labels higher highs/lows and detects BOS, CHOCH, and Fibonacci levels', () => {
  const candles = Array.from({ length: 60 }, (_, i) => ({
    time: i,
    open: 100,
    high: 103,
    low: 93,
    close: 100,
    volume: 100,
  }));
  for (const [index, high] of [[20, 105], [35, 110], [50, 120]]) candles[index].high = high;
  for (const [index, low] of [[25, 80], [40, 85], [55, 90]]) candles[index].low = low;
  candles[59] = { time: 59, open: 120, high: 122, low: 119, close: 121, volume: 100 };

  const bullish = analyzePriceStructure(candles, 2);
  assert.equal(bullish.trend, 'bullish');
  assert.equal(bullish.breakEvent.type, 'BOS');
  assert.equal(bullish.breakEvent.direction, 'bullish');
  assert.ok(bullish.pivots.some(pivot => pivot.label === 'HH'));
  assert.ok(bullish.pivots.some(pivot => pivot.label === 'HL'));
  assert.deepEqual(bullish.fibonacci.levels.map(level => level.ratio), [0.236, 0.382, 0.5, 0.618, 0.786]);
  assert.equal(bullish.fibonacci.levels.find(level => level.ratio === 0.5).price, 102.5);

  candles[59] = { time: 59, open: 91, high: 92, low: 88, close: 89, volume: 100 };
  const reversal = analyzePriceStructure(candles, 2);
  assert.equal(reversal.breakEvent.type, 'CHOCH');
  assert.equal(reversal.breakEvent.direction, 'bearish');

  const bearishCandles = Array.from({ length: 60 }, (_, i) => ({
    time: i,
    open: 100,
    high: 105,
    low: 95,
    close: 100,
    volume: 100,
  }));
  for (const [index, high] of [[20, 120], [35, 115], [50, 110]]) bearishCandles[index].high = high;
  for (const [index, low] of [[25, 90], [40, 85], [55, 80]]) bearishCandles[index].low = low;
  bearishCandles[59] = { time: 59, open: 74, high: 76, low: 68, close: 70, volume: 100 };

  const bearish = analyzePriceStructure(bearishCandles, 2);
  assert.equal(bearish.trend, 'bearish');
  assert.equal(bearish.breakEvent.type, 'BOS');
  assert.equal(bearish.breakEvent.direction, 'bearish');
  assert.ok(bearish.pivots.some(pivot => pivot.label === 'LH'));
  assert.ok(bearish.pivots.some(pivot => pivot.label === 'LL'));
});

test('buildOrder returns an entry-confirmation checklist', async () => {
  const { generateSignal } = await import('../public/bot-engine.js');
  const report = generateSignal({ timeframes: upTf, riskPercent: 1, accountBalance: 10000, mode: 'swing' });
  const checks = report.order.checks;
  assert.ok(Array.isArray(checks));
  if (report.order.action === 'enter') {
    assert.equal(checks.filter(c => !c.pass).length, 0, 'all checks must pass on a confirmed entry');
  } else {
    assert.ok(typeof report.order.reason === 'string');
  }
});

test('neutral multi-timeframe bias includes actionable failed checklist details', () => {
  const result = buildOrder({
    consensus: {
      consensus: 'neutral',
      bias: -0.4,
      timeframes: [
        { label: '15m', direction: 'long' },
        { label: '1h', direction: 'long' },
        { label: '4h', direction: 'short' },
        { label: '1d', direction: 'short' },
      ],
    },
    working: { indicators: { atr14: [2] }, i: 0, direction: 'long', confidence: 80 },
    last: { close: 2000 },
  });

  assert.equal(result.action, 'none');
  assert.equal(result.reason, 'no multi-timeframe consensus');
  const consensusCheck = result.checks.find(check => check.name === 'Multi-timeframe consensus');
  assert.equal(consensusCheck.pass, false);
  assert.match(consensusCheck.detail, /15m long, 1h long, 4h short, 1d short/);
  assert.equal(result.checks.find(check => check.name === 'Working tf agrees').pass, false);
});

test('confirmed orders use the live ask or bid and reject quotes too far from analyzed price', () => {
  const createOrder = (side, marketQuote, { mode = 'swing', priceStructure } = {}) => {
    const bullish = side === 'buy';
    const direction = bullish ? 'long' : 'short';
    const bias = bullish ? 'bullish' : 'bearish';
    return buildOrder({
      consensus: { consensus: direction, bias: bullish ? 0.8 : -0.8 },
      working: {
        indicators: { atr14: [2] },
        i: 0,
        direction,
        confidence: 90,
        pattern: { name: `${bias} candle`, bias },
        supportResistance: {
          nearestSupport: bullish ? 1990 : null,
          nearestResistance: bullish ? null : 2010,
        },
        votes: [],
      },
      last: { close: 2000 },
      riskPercent: 1,
      accountBalance: 10000,
      newsConfirmed: true,
      minConfidence: 55,
      mode,
      symbol: 'XAUUSD',
      marketContext: {
        calendarAvailable: true,
        dxy: { available: true, bias: bullish ? 'bearish' : 'bullish' },
        priceStructure,
        smartMoney: {
          mss: { direction: bias, level: 2000 },
          liquiditySweep: { direction: bias, level: 1998 },
          fvg: { direction: bias, low: 1998, high: 2000 },
          premiumDiscount: bullish ? 'discount' : 'premium',
        },
      },
      marketQuote,
    });
  };
  const quote = { symbol: 'XAUUSD', bid: 1999.9, ask: 2000.1, spread: 0.2 };
  const buy = createOrder('buy', quote);
  const sell = createOrder('sell', quote);

  assert.equal(buy.action, 'enter');
  assert.equal(buy.entry, quote.ask);
  assert.equal(sell.action, 'enter');
  assert.equal(sell.entry, quote.bid);
  assert.ok(buy.checks.every(check => check.pass));
  assert.ok(sell.checks.every(check => check.pass));

  const staleQuote = createOrder('buy', { ...quote, bid: 2005, ask: 2005.2 });
  assert.equal(staleQuote.action, 'none');
  assert.match(staleQuote.reason, /Live executable quote/);
});

test('sniper mode only signals inside the directional FVG and Fibonacci overlap', () => {
  const createSniperOrder = priceStructure => {
    const quote = { symbol: 'XAUUSD', bid: 1999.7, ask: 1999.9, spread: 0.2 };
    return buildOrder({
      consensus: { consensus: 'long', bias: 0.8 },
      working: {
        indicators: { atr14: [2] },
        i: 0,
        direction: 'long',
        confidence: 90,
        pattern: { name: 'Bullish candle', bias: 'bullish' },
        supportResistance: { nearestSupport: 1990, nearestResistance: null },
        votes: [],
      },
      last: { close: 2000 },
      riskPercent: 1,
      accountBalance: 10000,
      newsConfirmed: true,
      minConfidence: 55,
      mode: 'sniper',
      symbol: 'XAUUSD',
      marketQuote: quote,
      marketContext: {
        calendarAvailable: true,
        dxy: { available: true, bias: 'bearish' },
        priceStructure,
        smartMoney: {
          mss: { direction: 'bullish', level: 2000 },
          liquiditySweep: { direction: 'bullish', level: 1998 },
          fvg: { direction: 'bullish', low: 1998, high: 2000 },
          premiumDiscount: 'discount',
        },
      },
    });
  };
  const matching = createSniperOrder({
    fibonacci: { direction: 'bullish', goldenZone: { low: 1999.85, high: 2000.05 } },
  });
  assert.equal(matching.action, 'enter');
  assert.equal(matching.mode, 'sniper');
  assert.equal(matching.entry, 1999.9);

  const noOverlap = createSniperOrder({
    fibonacci: { direction: 'bullish', goldenZone: { low: 2002, high: 2003 } },
  });
  assert.equal(noOverlap.action, 'none');
  assert.match(noOverlap.reason, /Sniper entry confluence/);
});

test('generateSignal recognizes sniper as an M5 mode', () => {
  const report = generateSignal({
    timeframes: [{ label: 'M5', candles: makeCandles(250) }],
    mode: 'sniper',
  });
  assert.equal(report.order.mode, 'sniper');
  assert.doesNotMatch(report.order.reason, /missing M5 timeframe data/);
});

test('every entry mode returns a checklist, including early analysis failures', () => {
  for (const mode of ['scalp', 'sniper', 'swing', 'm1-sniper']) {
    const report = generateSignal({ timeframes: upTf, mode });
    assert.ok(Array.isArray(report.order.checks), `${mode} should return checklist items`);
    assert.ok(report.order.checks.length > 0, `${mode} checklist should not be empty`);
  }

  const missingWorkingTimeframe = generateSignal({
    timeframes: upTf.filter(timeframe => !['H1', '1h'].includes(timeframe.label)),
    mode: 'swing',
  });
  assert.ok(missingWorkingTimeframe.order.checks.some(check => check.name === 'Working timeframe data'));

  const shortM1History = generateSignal({
    timeframes: upTf.map(timeframe => timeframe.label === 'M1'
      ? { ...timeframe, candles: timeframe.candles.slice(0, 20) }
      : timeframe),
    mode: 'm1-sniper',
  });
  assert.ok(shortM1History.order.checks.some(check => check.name === 'M1 candle history' && !check.pass));

  const unsupportedMarket = generateSignal({ timeframes: upTf, symbol: 'UNKNOWN' });
  assert.ok(unsupportedMarket.order.checks.some(check => check.name === 'Supported market' && !check.pass));
});

test('M1 Sniper requires a completed displacement close and an aligned POI retest', () => {
  const candles = Array.from({ length: 33 }, (_, i) => ({
    time: i,
    open: 100,
    high: 101,
    low: 99,
    close: 100,
    volume: 100,
  }));
  candles[30] = { time: 30, open: 105, high: 108, low: 104, close: 107, volume: 100 };
  candles[32] = { time: 32, open: 103.2, high: 105, low: 103, close: 104.5, volume: 100 };

  assert.equal(detectM1Displacement([
    { open: 10, high: 11, low: 9, close: 10 },
    { open: 10, high: 14, low: 9.8, close: 13.5 },
  ], 'bullish', 1), true);
  assert.equal(findM1PoiRetest(candles, 'bullish')?.type, 'FVG');

  candles[32] = { ...candles[32], open: 104.8, close: 103.5 };
  assert.equal(findM1PoiRetest(candles, 'bullish'), null);
});

test('M1 Sniper mode is separate and reports unmet M1 confirmations instead of falling back to swing', () => {
  const report = generateSignal({ timeframes: upTf, mode: 'm1-sniper' });
  assert.equal(report.order.mode, 'm1-sniper');
  assert.equal(report.order.action, 'none');
  assert.ok(report.order.checks.some(check => check.name === 'M1 displacement close'));
  assert.ok(report.order.checks.some(check => check.name === 'M1 POI retest'));
});

test('M1 exit classifier treats a completed opposing structure break as an exit', () => {
  const candles = Array.from({ length: 60 }, (_, i) => ({
    time: i * 60_000,
    open: 100,
    high: 103,
    low: 93,
    close: 100,
    volume: 100,
  }));
  for (const [index, high] of [[20, 105], [35, 110], [50, 120]]) candles[index].high = high;
  for (const [index, low] of [[25, 80], [40, 85], [55, 90]]) candles[index].low = low;
  candles[59] = { time: 59 * 60_000, open: 91, high: 92, low: 88, close: 89, volume: 100 };
  assert.match(classifyM1Exit({ side: 'buy' }, candles).reason, /CHOCH against position/);
});
