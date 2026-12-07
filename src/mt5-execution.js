import { SCALP } from '../public/bot-engine.js';

const REQUIRED_CONFIRMATIONS = [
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
];

const M1_REQUIRED_CONFIRMATIONS = [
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
];

export function validateMt5AutoOrder(order, quote, now = Date.now()) {
  if (!order || order.action !== 'enter') throw new Error('A confirmed entry is required.');
  if (order.symbol !== 'XAUUSD') throw new Error('Automatic MT5 execution is limited to XAUUSD; BTCUSD currently uses Binance data.');
  if (!['buy', 'sell'].includes(order.side)) throw new Error('Order side must be buy or sell.');
  if (!['scalp', 'sniper', 'swing', 'm1-sniper'].includes(order.mode)) throw new Error('Unsupported automatic execution mode.');

  const numbers = [order.entry, order.stopLoss, order.takeProfit, order.lots, order.time, order.signalTime];
  if (!numbers.every(value => Number.isFinite(Number(value)) && Number(value) > 0)) {
    throw new Error('The confirmed entry has invalid prices, size, or timestamps.');
  }
  if (now - Number(order.time) > 90_000 || Number(order.time) > now + 5_000) {
    throw new Error('The confirmed entry is stale; analyze again before execution.');
  }
  if (order.mode === 'm1-sniper'
    && (now - Number(order.signalTime) > 125_000 || Number(order.signalTime) > now + 5_000)) {
    throw new Error('The completed M1 signal candle is stale; wait for a fresh M1 setup.');
  }
  if (!Array.isArray(order.checks) || order.checks.length === 0 || order.checks.some(check => !check || check.pass !== true)) {
    throw new Error('Every signal confirmation must pass before automatic execution.');
  }
  const checksByName = new Map(order.checks.map(check => [check.name, check.pass]));
  const requiredChecks = order.mode === 'm1-sniper' ? M1_REQUIRED_CONFIRMATIONS : REQUIRED_CONFIRMATIONS;
  if (requiredChecks.some(name => checksByName.get(name) !== true)) {
    throw new Error('The confirmed entry is missing required analysis checks.');
  }

  const quoteNumbers = [quote?.bid, quote?.ask, quote?.spread];
  if (quote?.symbol !== 'XAUUSD' || !quoteNumbers.every(value => Number.isFinite(value) && value > 0) || quote.ask < quote.bid) {
    throw new Error('A valid live MT5 XAUUSD quote is required.');
  }
  if (order.mode === 'm1-sniper' && quote.spread > SCALP.MAX_SPREAD_USD) {
    throw new Error(`M1 Sniper spread exceeds the ${SCALP.MAX_SPREAD_USD} XAUUSD limit.`);
  }

  const price = order.side === 'buy' ? quote.ask : quote.bid;
  const stopDistance = Math.abs(Number(order.entry) - Number(order.stopLoss));
  const maxDrift = Math.max(quote.spread * 2, stopDistance * 0.25);
  if (Math.abs(price - Number(order.entry)) > maxDrift) {
    throw new Error('MT5 price moved too far from the confirmed entry; analyze again.');
  }

  const validLevels = order.side === 'buy'
    ? order.stopLoss < price && order.takeProfit > price
    : order.stopLoss > price && order.takeProfit < price;
  if (!validLevels) throw new Error('Stop loss and take profit are invalid for the live MT5 quote.');

  return { price, stopDistance, maxDrift };
}

export function mt5SignalKey(order) {
  return [order.symbol, order.mode, order.side, order.signalTime].join(':');
}
