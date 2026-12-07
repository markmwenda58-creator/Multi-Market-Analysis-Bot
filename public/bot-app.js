import { analyzePriceStructure, generateSignal, splitLotsForEntries, SYMBOLS } from './bot-engine.js';

const $ = s => document.querySelector(s);
let lastOrder = null;
let lastNotifiedSignal = null;
let lastTradeNotice = null;
let tradeMonitorInitialized = false;
let entryAlertTimer = null;
let currentCandles = null;
let accountBalance = 10_000;
let chartState = { candles: [], report: null, symbol: 'XAUUSD', timeframe: 'M5', price: null, active: false, streamConnected: false };
let chartSocket = null;
let chartReconnect = null;
let quotePoll = null;
let positionPoll = null;
let analysisTimer = null;
let analysisInProgress = false;
let audioContext = null;
let signalRecordError = null;
const AUTO_SCAN_INTERVAL_MS = 60_000;
const selectedSymbol = () => $('#symbol').value;
const expectedMarketSource = symbol => symbol === 'XAUUSD'
  ? 'MT5 terminal (XAUUSD)'
  : 'Binance Spot API (BTCUSDT)';

async function api(path, body) {
  const res = await fetch(path, body
    ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
    : {});
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

async function loadState() {
  const st = await api('/api/bot/state');
  accountBalance = st.settings.accountSize ?? st.stats.balance;
  $('#stat-balance').textContent = fmt(st.stats.balance);
  $('#stat-pnl').textContent = fmt(st.stats.realizedPnl);
  $('#stat-open').textContent = st.stats.openPositions;
  $('#stat-win').textContent = `${st.stats.winRate}%`;
  $('#account-size').value = accountBalance;
  $('#risk').value = st.settings.riskPercent ?? 10;
  $('#conf').value = st.settings.minConfidence;
  $('#profit-lock-r').value = st.settings.profitLockR ?? 2;
  $('#mode').value = st.settings.mode || 'scalp';
  $('#symbol').value = st.settings.symbol || 'XAUUSD';
}

function fmt(v) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(v ?? 0);
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]);
}

function updateModeDescription(mode) {
  const descriptions = {
    scalp: {
      title: 'Scalping market analysis',
      badge: 'Scalp · M5 · 1:20 ladder',
      summary: 'M5 entries with M1, H1, H4, and D1 confluence.',
    },
    sniper: {
      title: 'Sniper entry analysis',
      badge: 'Sniper · M5 · live confluence only',
      summary: 'Only signals when the live quote is inside an aligned FVG/order-block and Fibonacci 50–61.8% overlap, with every confirmation passing.',
    },
    'm1-sniper': {
      title: 'M1 Sniper entry analysis',
      badge: 'M1 Sniper · displacement + POI retest',
      summary: 'Requires higher-timeframe bias and a directional M5/M15/H1/H4 liquidity sweep, plus a completed M1 displacement close and recent FVG/order-block retest.',
    },
    swing: {
      title: 'Swing market analysis',
      badge: 'Swing · H1 · 1:20 target',
      summary: 'H1 entries with 15m, H4, and D1 confluence.',
    },
  };
  const description = descriptions[mode] || descriptions.scalp;
  $('#analysis-title').textContent = description.title;
  $('#mode-badge').textContent = description.badge;
  $('#analysis-description').textContent = description.summary;
}

function renderSizingSuggestion(order) {
  const panel = $('#sizing-suggestion');
  panel.classList.remove('hidden');
  if (!order || order.action !== 'enter') {
    $('#sizing-count').textContent = '—';
    $('#sizing-budget').textContent = '—';
    $('#sizing-total').textContent = '—';
    $('#sizing-loss').textContent = '—';
    $('#sizing-entry-list').innerHTML = '';
    $('#sizing-detail').textContent = 'No confirmed setup; no position size or entry count is suggested.';
    return;
  }

  const entries = splitLotsForEntries(order.lots, order.minLots, order.lotStep);
  const totalLots = entries.reduce((sum, lots) => sum + lots, 0);
  const estimatedLoss = totalLots * order.stopDistance * order.contractSize;
  $('#sizing-count').textContent = String(entries.length);
  $('#sizing-budget').textContent = fmt(order.riskAmount);
  $('#sizing-total').textContent = `${totalLots.toFixed(8)} lots`;
  $('#sizing-loss').textContent = fmt(estimatedLoss);
  $('#sizing-entry-list').innerHTML = entries.map((lots, index) => {
    const entryRisk = lots * order.stopDistance * order.contractSize;
    return `<li>Entry ${index + 1}: ${lots.toFixed(8)} lots · ${fmt(entryRisk)} estimated risk to stop</li>`;
  }).join('');
  $('#sizing-detail').textContent = 'Auto-split divides the risk-sized position into up to 3 orders at the same confirmed trigger; it does not add entry levels or increase the total risk budget. Losses can exceed the estimate due to gaps, slippage, or fees.';
}

function renderEntryChecklist(order) {
  const checks = Array.isArray(order?.checks) ? order.checks : [];
  const checklist = checks.length
    ? checks
    : [{
        name: order?.reason ? 'Analysis status' : 'Checklist status',
        pass: order?.reason ? false : null,
        detail: order?.reason
          || (order?.pending ? `Analyzing ${$('#mode').value} confirmation requirements...` : `Analyze the market to see ${$('#mode').value} mode entry confirmations.`),
      }];
  $('#checks').classList.remove('hidden');
  $('#checks').innerHTML = checklist
    .map(check => {
      const state = check.pass === true ? 'bullish' : check.pass === false ? 'bearish' : 'neutral';
      const marker = check.pass === true ? '✔' : check.pass === false ? '✘' : '•';
      return `<div class="confirm ${state}"><span>${marker} ${escapeHtml(check.name)}</span><small>${escapeHtml(check.detail)}</small></div>`;
    })
    .join('');
}

function activateInPageAudio() {
  const AudioContextType = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextType) {
    $('#trade-monitor-error').textContent = 'Audio alerts are unavailable in this browser; visual in-page alerts remain active.';
    $('#trade-monitor-error').classList.remove('hidden');
    return;
  }
  try {
    if (!audioContext) audioContext = new AudioContextType();
    if (audioContext.state === 'suspended') {
      audioContext.resume().catch(error => {
        $('#trade-monitor-error').textContent = `Audio alert could not start: ${error.message}`;
        $('#trade-monitor-error').classList.remove('hidden');
      });
    }
  } catch (error) {
    $('#trade-monitor-error').textContent = `Audio alert could not start: ${error.message}`;
    $('#trade-monitor-error').classList.remove('hidden');
  }
}

function playInPageTone(kind) {
  activateInPageAudio();
  if (!audioContext || audioContext.state !== 'running') return;
  const oscillator = audioContext.createOscillator();
  const gain = audioContext.createGain();
  oscillator.type = 'sine';
  oscillator.frequency.value = kind === 'exit' ? 660 : 880;
  gain.gain.setValueAtTime(0.0001, audioContext.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.15, audioContext.currentTime + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, audioContext.currentTime + 0.32);
  oscillator.connect(gain);
  gain.connect(audioContext.destination);
  oscillator.start();
  oscillator.stop(audioContext.currentTime + 0.33);
}

function showInPageAlert(message, { key, bearish = false, tone = 'entry' } = {}) {
  const alert = $('#entry-alert');
  alert.textContent = message;
  alert.classList.remove('hidden');
  alert.classList.toggle('bearish', bearish);
  clearTimeout(entryAlertTimer);
  entryAlertTimer = setTimeout(() => alert.classList.add('hidden'), 15_000);
  if (key) lastTradeNotice = key;
  playInPageTone(tone);
}

function alertConfirmedEntry(order) {
  if (!order || order.action !== 'enter') return;
  const key = `${order.symbol}:${order.mode}:${order.side}:${order.signalTime}`;
  if (key === lastNotifiedSignal) return;
  lastNotifiedSignal = key;
  const message = `${order.symbol} ${order.side.toUpperCase()} confirmed. Entry ${order.entry.toFixed(2)}, SL ${order.stopLoss.toFixed(2)}, TP ${order.takeProfit.toFixed(2)}, size ${order.lots} lots.`;
  showInPageAlert(message, { key, bearish: order.side === 'sell' });
}

function renderSignalHistory(state) {
  const signals = Array.isArray(state.signals) ? state.signals : [];
  const stats = state.signalStats || { wins: 0, losses: 0, resolved: 0, winRate: null };
  const rate = Number.isFinite(stats.winRate) ? `${Number(stats.winRate).toFixed(1)}%` : '—';
  $('#signal-history-summary').innerHTML = `
    <div class="signal-history-stat"><span>Win rate</span><strong>${rate}</strong></div>
    <div class="signal-history-stat"><span>Wins</span><strong>${Number(stats.wins) || 0}</strong></div>
    <div class="signal-history-stat"><span>Closed trades</span><strong>${Number(stats.resolved) || 0}</strong></div>`;

  const outcomeLabels = {
    'take-profit': 'TAKE PROFIT HIT',
    'stop-loss': 'STOP LOSS HIT',
    profit: 'CLOSED IN PROFIT',
    loss: 'CLOSED AT A LOSS',
    breakeven: 'CLOSED AT BREAKEVEN',
    open: 'OPEN — IN POSITION',
    'not-executed': 'SIGNAL ONLY — NOT TRADED',
  };
  const closed = new Set(['take-profit', 'stop-loss', 'profit', 'loss', 'breakeven']);
  const hasNumber = value => value !== null && value !== undefined && value !== ''
    && Number.isFinite(Number(value));
  $('#signal-history-list').innerHTML = signals.length
    ? signals.map(signal => {
      const status = String(signal.status || 'not-executed');
      const pnlKnown = closed.has(status) && hasNumber(signal.netProfit);
      const floatingPnl = status === 'open' && hasNumber(signal.netProfit);
      const pnl = pnlKnown
        ? `Net result ${fmt(Number(signal.netProfit))}`
        : floatingPnl ? `Floating P&amp;L ${fmt(Number(signal.netProfit))} · not counted` : '';
      const outcomeClass = pnlKnown
        ? Number(signal.netProfit) > 0 ? 'positive' : Number(signal.netProfit) < 0 ? 'negative' : 'pending'
        : 'pending';
      const signalDate = Number.isFinite(Number(signal.signalTime))
        ? new Date(Number(signal.signalTime)).toLocaleString()
        : 'Time unavailable';
      const numberText = value => hasNumber(value) ? Number(value).toFixed(2) : '—';
      return `<article class="signal-history-item">
        <div><strong>${escapeHtml(signal.symbol)} ${escapeHtml(signal.side).toUpperCase()} · ${escapeHtml(signal.mode)}</strong><time>${escapeHtml(signalDate)}</time></div>
        <div><span>Entry ${numberText(signal.entry)} · SL ${numberText(signal.stopLoss)} · TP ${numberText(signal.takeProfit)} · ${numberText(signal.lots)} lots</span></div>
        <div><strong class="signal-history-outcome ${outcomeClass}">${escapeHtml(outcomeLabels[status] || status.toUpperCase())}</strong><span>${pnl}</span></div>
      </article>`;
    }).join('')
    : '<p class="muted">No confirmed entry signals have been recorded yet.</p>';

  const historyError = state.historyError || signalRecordError;
  const errorElement = $('#signal-history-error');
  if (historyError) {
    errorElement.textContent = `Trade history status unavailable: ${historyError}`;
    errorElement.classList.remove('hidden');
  } else {
    errorElement.classList.add('hidden');
  }
}

function renderTradeMonitor(state) {
  renderSignalHistory(state);
  const positions = Array.isArray(state.positions) ? state.positions : [];
  const activeExit = positions.find(position => position.exitState?.status === 'close-now');
  const recentExit = state.lastExit;
  const recentTrigger = recentExit?.triggeredAt && Date.now() - recentExit.triggeredAt < 2_500;
  const banner = $('#trade-exit-banner');
  let statusKey;
  if (activeExit) {
    banner.className = 'trade-banner close-now';
    banner.textContent = `CLOSE TRADE NOW — PROFIT TARGET / EXIT TRIGGERED · ${String(activeExit.exitState.reason || 'EXIT TRIGGERED').toUpperCase()} · ${activeExit.symbol} ${activeExit.side.toUpperCase()} #${activeExit.ticket}`;
    statusKey = `close:${activeExit.ticket}:${activeExit.exitState.reason || 'exit'}`;
  } else if (!positions.length && recentExit && recentTrigger) {
    banner.className = 'trade-banner close-now';
    banner.textContent = `CLOSE TRADE NOW — PROFIT TARGET / EXIT TRIGGERED · ${recentExit.reason.toUpperCase()} · auto-close sent for #${recentExit.ticket}`;
    statusKey = `triggered:${recentExit.ticket}:${recentExit.triggeredAt}`;
  } else if (positions.length) {
    banner.className = positions.some(position => position.exitState?.status === 'paused')
      ? 'trade-banner paused'
      : 'trade-banner hold';
    banner.textContent = positions.some(position => position.exitState?.status === 'paused')
      ? `HOLD / IN POSITION — ${positions.length} bot position(s) open; automated exits are paused outside a demo account.`
      : `HOLD / IN POSITION — ${positions.length} bot-owned MT5 position(s) open. Net profit-lock: ${Number($('#profit-lock-r').value || 2)}R.`;
    statusKey = `hold:${positions.map(position => position.ticket).sort().join(',')}`;
  } else if (recentExit) {
    banner.className = 'trade-banner wait';
    banner.textContent = `TRADE CLOSED — WAIT FOR NEXT VALID SIGNAL · ${recentExit.reason}${Number.isFinite(recentExit.netProfit) ? ` · net ${fmt(recentExit.netProfit)}` : ''}`;
    statusKey = `wait:${recentExit.ticket}:${recentExit.closedAt}`;
  } else if (state.error) {
    banner.className = 'trade-banner paused';
    banner.textContent = `MT5 EXIT MONITOR PAUSED — ${state.error}`;
    statusKey = `paused:${state.error}`;
  } else {
    banner.className = 'trade-banner neutral';
    banner.textContent = 'WAITING FOR A VALID SIGNAL — no bot-managed MT5 positions are open.';
    statusKey = 'waiting';
  }

  if (!tradeMonitorInitialized) {
    lastTradeNotice = statusKey;
    tradeMonitorInitialized = true;
  } else if (statusKey !== lastTradeNotice
    && (activeExit || (recentExit && (recentTrigger || (!recentExit.triggeredAt && statusKey.startsWith('wait:')))))) {
    showInPageAlert(banner.textContent, { key: statusKey, bearish: true, tone: 'exit' });
  } else {
    lastTradeNotice = statusKey;
  }

  $('#active-trades').innerHTML = positions.map(position => {
    const pnlClass = Number(position.netProfit) >= 0 ? 'bullish' : 'bearish';
    const status = position.exitState?.status === 'close-now'
      ? `CLOSE TRADE NOW — PROFIT TARGET / EXIT TRIGGERED · ${position.exitState.reason}`
      : position.exitState?.status === 'paused'
        ? 'Automated exits paused'
        : 'HOLD / IN POSITION';
    const closeButton = position.exitState?.status === 'paused'
      ? ''
      : `<button type="button" class="danger close-position" data-ticket="${Number(position.ticket)}">Close now</button>`;
    const error = position.exitState?.error ? `<span class="error">${escapeHtml(position.exitState.error)}</span>` : '';
    return `<article class="position-card">
      <strong>${escapeHtml(position.symbol)} ${escapeHtml(position.side).toUpperCase()} ${Number(position.lots).toFixed(2)} lots · ticket ${Number(position.ticket)}</strong>
      <span>Entry ${Number(position.entry).toFixed(2)} · SL ${Number(position.stopLoss).toFixed(2)} · TP ${Number(position.takeProfit).toFixed(2)}</span>
      <span class="${pnlClass}">Net P&amp;L ${fmt(position.netProfit)} · ${Number.isFinite(position.profitR) ? `${Number(position.profitR).toFixed(2)}R` : 'R unavailable'} · includes current spread and estimated exit commission</span>
      <strong class="position-status">${escapeHtml(status)}</strong>
      ${error}
      ${closeButton}
    </article>`;
  }).join('');
  const monitorError = $('#trade-monitor-error');
  if (state.error) {
    monitorError.textContent = `MT5 trade monitor: ${state.error}`;
    monitorError.classList.remove('hidden');
  } else {
    monitorError.classList.add('hidden');
  }
  $('#stat-open').textContent = String(positions.length);
}

async function refreshTradeMonitor() {
  try {
    renderTradeMonitor(await api('/api/bot/mt5/positions'));
  } catch (error) {
    const monitorError = $('#trade-monitor-error');
    monitorError.textContent = `MT5 trade monitor status unavailable: ${error.message}`;
    monitorError.classList.remove('hidden');
  }
}

function startTradeMonitorPolling() {
  if (positionPoll) return;
  void refreshTradeMonitor();
  positionPoll = setInterval(refreshTradeMonitor, 1_000);
}

function stopLiveChart() {
  chartState.active = false;
  chartState.streamConnected = false;
  clearTimeout(chartReconnect);
  clearInterval(quotePoll);
  chartReconnect = null;
  quotePoll = null;
  if (chartSocket) {
    chartSocket.onopen = null;
    chartSocket.onmessage = null;
    chartSocket.onerror = null;
    chartSocket.onclose = null;
    chartSocket.close();
    chartSocket = null;
  }
}

function updateLivePriceReadout() {
  const readout = $('#live-price-readout');
  const lastCandle = chartState.candles[chartState.candles.length - 1];
  if (!Number.isFinite(chartState.price) || !Number.isFinite(lastCandle?.open) || lastCandle.open <= 0) {
    readout.className = 'live-price-readout neutral';
    readout.textContent = 'Live price movement will appear after analysis.';
    return;
  }

  const digits = SYMBOLS[chartState.symbol]?.digits ?? 2;
  const symbol = SYMBOLS[chartState.symbol]?.feed ?? chartState.symbol;
  const change = chartState.price - lastCandle.open;
  const changePercent = (change / lastCandle.open) * 100;
  const direction = change > 0 ? 'bullish' : change < 0 ? 'bearish' : 'neutral';
  const arrow = change > 0 ? '▲' : change < 0 ? '▼' : '→';
  const changeSign = change > 0 ? '+' : '';
  const percentSign = changePercent > 0 ? '+' : '';
  readout.className = `live-price-readout ${direction}`;
  readout.textContent = `Live ${symbol}: ${chartState.price.toFixed(digits)} | ${arrow} ${changeSign}${change.toFixed(digits)} (${percentSign}${changePercent.toFixed(3)}%) from this ${chartState.timeframe} candle open`;
}

function renderPriceChart() {
  updateLivePriceReadout();
  const canvas = $('#price-chart');
  const rect = canvas.getBoundingClientRect();
  if (!rect.width) return;
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.round(rect.width * ratio);
  canvas.height = Math.round(420 * ratio);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);

  const width = rect.width;
  const height = 420;
  const left = Math.min(96, Math.max(72, width * 0.16));
  const right = width - 78;
  const top = 18;
  const bottom = height - 34;
  const plotWidth = right - left;
  const plotHeight = bottom - top;
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#101820';
  ctx.fillRect(0, 0, width, height);

  const bars = chartState.candles.slice(-100);
  if (!bars.length) {
    ctx.fillStyle = '#a9b5bf';
    ctx.font = '14px sans-serif';
    ctx.fillText('Analyze a market to load live chart data.', left + 10, top + 24);
    return;
  }

  const visibleStart = chartState.candles.length - bars.length;
  const smart = chartState.report?.marketContext?.smartMoney;
  const structure = analyzePriceStructure(chartState.candles);
  const fibonacci = structure.fibonacci;
  const order = chartState.report?.order;
  const timeframe = chartState.report?.analysis?.timeframes?.find(tf =>
    tf.label.toUpperCase() === chartState.timeframe.toUpperCase());
  const sr = timeframe?.supportResistance;
  const levels = [
    ...bars.flatMap(candle => [candle.low, candle.high]),
    chartState.price,
    smart?.dealingRange?.low, smart?.dealingRange?.high, smart?.dealingRange?.midpoint,
    smart?.fvg?.low, smart?.fvg?.high,
    smart?.orderBlock?.low, smart?.orderBlock?.high,
    smart?.mss?.level, smart?.liquiditySweep?.level,
    structure.breakEvent?.level,
    ...(fibonacci?.levels.map(level => level.price) || []),
    sr?.nearestSupport, sr?.nearestResistance,
    ...(order?.action === 'enter' ? [order.entry, order.stopLoss] : []),
  ].filter(Number.isFinite);
  let min = Math.min(...levels);
  let max = Math.max(...levels);
  if (max === min) { max += 1; min -= 1; }
  const padding = (max - min) * 0.06;
  min -= padding;
  max += padding;
  const y = price => bottom - ((price - min) / (max - min)) * plotHeight;
  const step = plotWidth / bars.length;
  const x = index => left + (index - visibleStart + 0.5) * step;

  for (let i = 0; i <= 4; i++) {
    const py = top + (plotHeight / 4) * i;
    const price = max - ((max - min) / 4) * i;
    ctx.strokeStyle = '#29343d';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(left, py);
    ctx.lineTo(right, py);
    ctx.stroke();
    ctx.fillStyle = '#a9b5bf';
    ctx.font = '10px sans-serif';
    ctx.fillText(price.toFixed(2), right + 5, py + 3);
  }

  const drawZone = (zone, color, label) => {
    if (!zone || !Number.isFinite(zone.low) || !Number.isFinite(zone.high)) return;
    const startX = Math.max(left, x(zone.index ?? visibleStart));
    const zoneY = y(zone.high);
    const zoneHeight = Math.max(2, y(zone.low) - zoneY);
    ctx.fillStyle = color;
    ctx.fillRect(startX, zoneY, Math.max(1, right - startX), zoneHeight);
    ctx.fillStyle = '#e8eef2';
    ctx.font = '10px sans-serif';
    ctx.fillText(label, Math.min(startX + 4, right - 70), zoneY + 12);
  };
  if (smart?.dealingRange) {
    drawZone({ low: smart.dealingRange.low, high: smart.dealingRange.midpoint, index: visibleStart }, 'rgba(32, 180, 125, .08)', 'Discount');
    drawZone({ low: smart.dealingRange.midpoint, high: smart.dealingRange.high, index: visibleStart }, 'rgba(230, 82, 91, .08)', 'Premium');
  }
  if (fibonacci?.goldenZone) {
    const zoneTop = y(fibonacci.goldenZone.high);
    const zoneBottom = y(fibonacci.goldenZone.low);
    ctx.fillStyle = 'rgba(80, 175, 225, .12)';
    ctx.fillRect(left, zoneTop, plotWidth, Math.max(2, zoneBottom - zoneTop));
    ctx.fillStyle = '#9edcff';
    ctx.font = '10px sans-serif';
    ctx.fillText('Fib golden zone 50-61.8%', left + 4, zoneTop + 12);
  }
  drawZone(smart?.fvg, 'rgba(58, 160, 220, .20)', 'FVG');
  drawZone(smart?.orderBlock, 'rgba(166, 112, 220, .20)', 'Order block');

  bars.forEach((candle, index) => {
    const cx = x(visibleStart + index);
    const bullish = candle.close >= candle.open;
    const color = bullish ? '#38c98b' : '#f05b68';
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx, y(candle.high));
    ctx.lineTo(cx, y(candle.low));
    ctx.stroke();
    const bodyTop = Math.min(y(candle.open), y(candle.close));
    const bodyHeight = Math.max(1.5, Math.abs(y(candle.open) - y(candle.close)));
    ctx.fillRect(cx - Math.max(1, Math.min(7, step * 0.65)) / 2, bodyTop,
      Math.max(1, Math.min(7, step * 0.65)), bodyHeight);
  });

  structure.pivots.filter(pivot => pivot.index >= visibleStart).forEach(pivot => {
    const px = x(pivot.index);
    const py = pivot.kind === 'high' ? y(pivot.price) - 8 : y(pivot.price) + 13;
    ctx.fillStyle = pivot.kind === 'high' ? '#ffa66b' : '#7ee0c1';
    ctx.font = 'bold 10px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(pivot.label, px, py);
  });
  ctx.textAlign = 'start';

  const drawLine = (price, label, color, dash = [], labelSide = 'left') => {
    if (!Number.isFinite(price)) return;
    const py = price > max ? top : price < min ? bottom : y(price);
    const edge = price > max ? ' ↑' : price < min ? ' ↓' : '';
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.moveTo(left, py);
    ctx.lineTo(right, py);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.font = '10px sans-serif';
    ctx.textAlign = labelSide === 'right' ? 'left' : 'right';
    ctx.fillText(`${label}${edge}`, labelSide === 'right' ? right + 5 : left - 6, py - 3);
    ctx.textAlign = 'start';
  };

  drawLine(sr?.nearestSupport, 'Support', '#e4ad55', [3, 3]);
  drawLine(sr?.nearestResistance, 'Resistance', '#e4ad55', [3, 3]);
  drawLine(smart?.mss?.level, `MSS ${smart?.mss?.direction || ''}`, '#b79bff', [5, 3]);
  drawLine(smart?.liquiditySweep?.level, `Sweep ${smart?.liquiditySweep?.direction || ''}`, '#f0d261', [2, 3]);
  if (structure.breakEvent) {
    drawLine(structure.breakEvent.level, `${structure.breakEvent.type} ${structure.breakEvent.direction}`, '#ff9b67', [6, 3]);
    const lastBar = bars[bars.length - 1];
    ctx.fillStyle = '#ffb183';
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(`${structure.breakEvent.type} ${structure.breakEvent.direction.toUpperCase()}`,
      left - 6,
      y(structure.breakEvent.direction === 'bullish' ? lastBar.high : lastBar.low)
        + (structure.breakEvent.direction === 'bullish' ? -14 : 22));
    ctx.textAlign = 'start';
  }
  fibonacci?.levels.forEach(level => {
    const golden = level.ratio === 0.5 || level.ratio === 0.618;
    drawLine(level.price, `Fib ${(level.ratio * 100).toFixed(1)}%`, golden ? '#9edcff' : '#668fa5', golden ? [4, 3] : [2, 5]);
  });
  if (order?.action === 'enter') {
    drawLine(order.entry, `Entry ${order.entry.toFixed(2)}`, '#44c1d6', [5, 3], 'right');
    drawLine(order.stopLoss, `SL ${order.stopLoss.toFixed(2)}`, '#f04e5e', [5, 3]);
    drawLine(order.takeProfit, `TP ${order.takeProfit.toFixed(2)}`, '#56ce91', [5, 3]);
  }
  const livePriceLabel = Number.isFinite(chartState.price)
    ? `Live ${chartState.price.toFixed(SYMBOLS[chartState.symbol]?.digits ?? 2)}`
    : 'Live';
  drawLine(chartState.price, livePriceLabel, '#f8cf69', [2, 3], 'right');

  ctx.fillStyle = '#a9b5bf';
  ctx.font = '10px sans-serif';
  [0, Math.floor((bars.length - 1) / 2), bars.length - 1].forEach(index => {
    const time = new Date(bars[index].time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    ctx.fillText(time, Math.max(left, Math.min(right - 35, x(visibleStart + index) - 16)), height - 10);
  });
  const pivots = structure.pivots.slice(-8).map(pivot => `${pivot.label} ${pivot.price.toFixed(2)}`).join(', ');
  const breakText = structure.breakEvent
    ? `${structure.breakEvent.type} ${structure.breakEvent.direction} at ${structure.breakEvent.level.toFixed(2)}`
    : 'no close-confirmed BOS/CHOCH now';
  const fibText = fibonacci
    ? `${fibonacci.direction} retracement; 50-61.8% zone ${fibonacci.priceInGoldenZone ? 'contains price' : 'does not contain price'}`
    : 'Fibonacci anchors unavailable';
  const reportChecks = chartState.report?.order?.checks || [];
  $('#chart-strategy').textContent = [
    `Structure: ${structure.trend.toUpperCase()} | ${pivots || 'swing labels unavailable'} | ${breakText}.`,
    `Fibonacci: 23.6%, 38.2%, 50%, 61.8%, 78.6%; ${fibText} (visual confluence, not a hard entry filter).`,
    `Signal: ${chartState.report?.analysis?.consensus?.toUpperCase() || '—'}; confirmations: ${reportChecks.filter(check => check.pass).map(check => check.name).join(', ') || 'none'}.`,
  ].join(' ');
}

function updateLiveCandle(candle) {
  if (![candle.time, candle.open, candle.high, candle.low, candle.close].every(Number.isFinite)
    || candle.high < candle.low) {
    $('#proxy-chart-status').textContent = 'Ignored an invalid live candle update; waiting for valid market data.';
    return;
  }
  const bars = chartState.candles;
  const last = bars[bars.length - 1];
  if (last && candle.time === last.time) bars[bars.length - 1] = candle;
  else if (!last || candle.time > last.time) bars.push(candle);
  else {
    const index = bars.findIndex(item => item.time === candle.time);
    if (index >= 0) bars[index] = candle;
    else return;
  }
  if (bars.length > 500) bars.shift();
  chartState.price = candle.close;
  renderPriceChart();
}

function startQuotePolling() {
  if (quotePoll) return;
  const intervalMs = { M1: 60_000, M5: 300_000, '1h': 3_600_000 }[chartState.timeframe] || 300_000;
  quotePoll = setInterval(async () => {
    try {
      const quote = await api(`/api/bot/quote?symbol=${chartState.symbol}`);
      const price = quote.bid;
      const time = Math.floor(Date.now() / intervalMs) * intervalMs;
      const last = chartState.candles[chartState.candles.length - 1];
      updateLiveCandle({
        time,
        open: last?.time === time ? last.open : last?.close ?? price,
        high: Math.max(last?.time === time ? last.high : price, price),
        low: Math.min(last?.time === time ? last.low : price, price),
        close: price,
        volume: last?.time === time ? last.volume : 0,
      });
      $('#proxy-chart-status').textContent = `Live ${quote.source} quote; chart bars update from the selected analysis feed.`;
    } catch (error) {
      $('#proxy-chart-status').textContent = `Live quote unavailable: ${error.message}`;
    }
  }, 5_000);
}

function connectLiveChart() {
  chartState.active = true;
  if (chartState.symbol === 'XAUUSD') {
    $('#proxy-chart-status').textContent = 'Polling MT5 XAUUSD quotes for live chart updates…';
    startQuotePolling();
    return;
  }
  const streamSymbol = 'btcusdt';
  const streamHost = 'wss://stream.binance.com:9443/ws/';
  const streamSource = 'Binance Spot BTCUSDT';
  const streamTimeframe = chartState.timeframe === 'M5' ? '5m' : chartState.timeframe.toLowerCase();
  $('#proxy-chart-status').textContent = `Connecting to ${streamSource} ${chartState.timeframe} candle stream…`;
  try {
    chartSocket = new WebSocket(`${streamHost}${streamSymbol}@kline_${streamTimeframe}`);
    chartSocket.onopen = () => {
      if (!chartState.active) return;
      chartState.streamConnected = true;
      clearInterval(quotePoll);
      quotePoll = null;
      $('#proxy-chart-status').textContent = `Live ${streamSource} ${chartState.timeframe} candles; verify executable prices with your broker.`;
    };
    chartSocket.onmessage = event => {
      try {
        const kline = JSON.parse(event.data).k;
        if (!kline) return;
        updateLiveCandle({
          time: Number(kline.t),
          open: Number(kline.o),
          high: Number(kline.h),
          low: Number(kline.l),
          close: Number(kline.c),
          volume: Number(kline.v),
        });
      } catch {
        $('#proxy-chart-status').textContent = 'Received an unreadable live candle; waiting for the next update.';
      }
    };
    chartSocket.onerror = () => {
      $('#proxy-chart-status').textContent = 'Binance candle stream unavailable; switching to sampled live quotes.';
      startQuotePolling();
    };
    chartSocket.onclose = () => {
      chartState.streamConnected = false;
      if (!chartState.active) return;
      startQuotePolling();
      chartReconnect = setTimeout(connectLiveChart, 10_000);
    };
  } catch {
    $('#proxy-chart-status').textContent = 'Binance candle stream unavailable; switching to sampled live quotes.';
    startQuotePolling();
  }
}

function showChart(report, candles, symbol, timeframe, marketQuote) {
  stopLiveChart();
  chartState = {
    candles: candles.slice(),
    report,
    symbol,
    timeframe,
    price: marketQuote?.bid ?? candles[candles.length - 1]?.close ?? null,
    active: false,
    streamConnected: false,
  };
  renderPriceChart();
  connectLiveChart();
}

window.addEventListener('resize', renderPriceChart);
$('.proxy-chart-details').addEventListener('toggle', event => {
  if (event.currentTarget.open) renderPriceChart();
});

function updateAnalysisTimer() {
  clearInterval(analysisTimer);
  analysisTimer = null;
  if (!$('#auto-scan').checked && !$('#auto').checked) return;
  analysisTimer = setInterval(() => { void analyze(); }, AUTO_SCAN_INTERVAL_MS);
}

async function analyze() {
  if (analysisInProgress) return;
  analysisInProgress = true;
  let checklistReady = false;
  const err = $('#analyze-error');
  err.classList.add('hidden');
  renderEntryChecklist({ pending: true });
  try {
    const mode = $('#mode').value;
    const symbol = selectedSymbol();
    if ($('#auto').checked) {
      if (symbol !== 'XAUUSD') throw new Error('MT5 auto-trading is available only for XAUUSD; BTCUSD currently uses Binance data.');
      try {
        await api('/api/bot/mt5/routing', { enabled: true, symbol });
      } catch (heartbeatError) {
        $('#auto').checked = false;
        updateAnalysisTimer();
        $('#execution-status').textContent = `Auto-trading stopped: ${heartbeatError.message}`;
        throw heartbeatError;
      }
    }
    const configuredAccountSize = Number($('#account-size').value);
    const riskPercent = Number($('#risk').value);
    if (!Number.isFinite(configuredAccountSize) || configuredAccountSize <= 0) {
      throw new Error('Enter a positive account size in USD.');
    }
    if (!Number.isFinite(riskPercent) || riskPercent < 0.5 || riskPercent > 10) {
      throw new Error('Risk per setup must be between 0.5% and 10%.');
    }
    accountBalance = configuredAccountSize;
    const tfs = mode === 'swing'
      ? ['15m', '1h', '4h', '1d']
      : mode === 'm1-sniper'
        ? ['M1', 'M5', 'M15', 'H1', 'H4', 'D1']
        : ['M1', 'M5', 'H1', 'H4', 'D1'];
    const [loaded, calendar, dxy] = await Promise.all([
      Promise.all(tfs.map(i =>
        api(`/api/bot/candles?interval=${i}&symbol=${symbol}`).then(r => [i, r.candles, r.source]))),
      api('/api/bot/context/calendar'),
      api('/api/bot/context/dxy').catch(error => ({ available: false, error: error.message })),
    ]);
    const sources = new Set(loaded.map(([, , source]) => source));
    const expectedSource = expectedMarketSource(symbol);
    if (sources.size !== 1 || !sources.has(expectedSource)) {
      throw new Error(`Expected ${expectedSource} candles; restart the server to apply the selected market-data feed.`);
    }
    currentCandles = Object.fromEntries(loaded.map(([label, candles]) => [label, candles]));
    $('#market-feed-status').textContent =
      `Analysis data: ${loaded[0][2]}. Verify executable prices with your broker.`;
    const upcomingHigh = calendar.events
      .filter(event => event.impact === 'high' && event.time >= Date.now() - 30 * 60_000)
      .sort((a, b) => a.time - b.time)
      .slice(0, 3)
      .map(event => `${event.title} (${new Date(event.time).toLocaleString()})`);
    $('#macro-context').textContent = [
      calendar.available
        ? `Economic calendar: loaded ${calendar.events.length} USD/All events from ${calendar.source}.`
        : calendar.error || 'Economic calendar unavailable; entries will be blocked.',
      upcomingHigh.length ? `High-impact events: ${upcomingHigh.join('; ')}` : 'No high-impact USD/All event found in the returned calendar window.',
      dxy.available
        ? `DXY ${dxy.price.toFixed(3)}, ${dxy.changePct >= 0 ? '+' : ''}${dxy.changePct.toFixed(2)}% over ${dxy.period} (${dxy.bias}).`
        : dxy.error || 'DXY feed unavailable.',
    ].join(' ');
    $('#macro-context').className = `confirm ${calendar.available ? 'neutral' : 'bearish'}`;

    const quote = await api(`/api/bot/quote?symbol=${symbol}`);
    if (quote.source !== expectedSource) {
      throw new Error(`Expected ${expectedSource} entry pricing; restart the server to apply the selected market-data feed.`);
    }
    const spread = quote.spread;
    await api('/api/bot/settings', {
      accountSize: configuredAccountSize,
      riskPercent,
      minConfidence: Number($('#conf').value),
      profitLockR: Number($('#profit-lock-r').value),
      mode,
      symbol,
    });

    const report = generateSignal({
      timeframes: tfs.map(label => ({ label, candles: currentCandles[label] })),
      mode,
      symbol,
      riskPercent,
      events: calendar.events,
      newsConfirmed: $('#news-confirmed').checked,
      minConfidence: Number($('#conf').value) || 60,
      accountBalance: configuredAccountSize,
      spread,
      marketQuote: quote,
      marketContext: { calendarAvailable: calendar.available, dxy },
    });
    lastOrder = report.order;
    renderEntryChecklist(lastOrder);
    checklistReady = true;
    alertConfirmedEntry(lastOrder);
    if (lastOrder.action === 'enter') {
      try {
        await api('/api/bot/signals', { order: lastOrder });
        signalRecordError = null;
        void refreshTradeMonitor();
      } catch (signalError) {
        signalRecordError = signalError.message;
        renderSignalHistory({});
      }
    }
    const chartTimeframe = mode === 'swing' ? '1h' : mode === 'm1-sniper' ? 'M1' : 'M5';
    showChart(report, currentCandles[chartTimeframe], symbol, chartTimeframe, quote);
    const smart = report.marketContext.smartMoney;
    $('#smc-context').textContent = [
      `ICT/SMC scan (${chartTimeframe}):`,
      `sweep ${smart.liquiditySweep.direction}${smart.liquiditySweep.level == null ? '' : ` @ ${smart.liquiditySweep.level.toFixed(2)}`}`,
      `MSS ${smart.mss.direction}${smart.mss.level == null ? '' : ` @ ${smart.mss.level.toFixed(2)}`}`,
      `FVG ${smart.fvg ? `${smart.fvg.direction} ${smart.fvg.low.toFixed(2)}-${smart.fvg.high.toFixed(2)}` : 'none nearby'}`,
      `order block ${smart.orderBlock ? `${smart.orderBlock.direction} ${smart.orderBlock.low.toFixed(2)}-${smart.orderBlock.high.toFixed(2)}` : 'none nearby'}`,
      `price in ${smart.premiumDiscount} half of recent range`,
    ].join(' | ');
    $('#smc-context').classList.remove('hidden');
    renderSizingSuggestion(lastOrder);

    $('#mtf').classList.remove('hidden');
    $('#mtf').innerHTML = report.analysis.timeframes.map(tf => `
      <div class="tf ${tf.direction}">
        <strong>${tf.label}</strong>
        <span>${tf.direction} (${tf.confidence}%)</span>
        <span class="muted">${tf.structure} · RSI ${tf.rsi == null ? '—' : tf.rsi.toFixed(1)}</span>
      </div>`).join('');

    const bias = report.analysis.consensus;
    $('#signal').textContent = bias.toUpperCase();
    $('#signal').className = `signal ${bias}`;

    // entry-confirmation checklist (from the working timeframe's last analysis)
    const workingLabel = mode === 'swing' ? ['1h', 'H1'] : mode === 'm1-sniper' ? ['M1'] : ['M5', '5m'];
    const workingTf = report.analysis.timeframes.find(t => workingLabel.includes(t.label));
    if (workingTf?.votes) {
      $('#confirmations').classList.remove('hidden');
      $('#confirmations').innerHTML = `<h3>Indicator confirmations (${workingTf.label})</h3>` +
        workingTf.votes.map(v => `<div class="confirm ${v.dir > 0 ? 'bullish' : 'bearish'}"><span>${v.name}</span><small>${v.detail}</small></div>`).join('') +
        (workingTf.pattern ? `<div class="confirm neutral"><span>Pattern: ${workingTf.pattern.name}</span><small>strength ${(workingTf.pattern.strength * 100).toFixed(0)}%</small></div>` : '');
    }
    if (lastOrder.action === 'enter') {
      $('#order').classList.remove('hidden');
      $('#order').innerHTML = `
        <div class="stat"><span>Side</span><strong>${lastOrder.symbol} ${lastOrder.side.toUpperCase()} ${lastOrder.lots} lots</strong></div>
        <div class="stat"><span>Mode</span><strong>${lastOrder.mode}</strong></div>
        <div class="stat"><span>Entry</span><strong>${lastOrder.entry.toFixed(2)}</strong></div>
        <div class="stat"><span>Stop loss</span><strong>${lastOrder.stopLoss.toFixed(2)}</strong></div>
        <div class="stat"><span>Final TP (1:20)</span><strong>${lastOrder.takeProfit.toFixed(2)}</strong></div>
        <div class="stat"><span>Risk</span><strong>${fmt(lastOrder.riskAmount)}</strong></div>
        <div class="stat"><span>Session</span><strong>${lastOrder.session}</strong></div>`;
      $('#ladder').innerHTML = lastOrder.ladder
        ? lastOrder.ladder.map(step => `<div class="stat ladder-step"><span>${step.rr} ladder</span><strong>close ${step.closePct}% @ ${step.price.toFixed(2)}</strong></div>`).join('')
        : '';
      $('#order-reason').textContent = lastOrder.reason;
    } else {
      $('#order').classList.add('hidden');
      $('#ladder').innerHTML = '';
      $('#order-reason').textContent = lastOrder.reason;
    }
    if ($('#auto').checked && lastOrder.action === 'enter') {
      $('#execution-status').textContent = 'Confirmed signal passed analysis; submitting to the demo-only MT5 bridge...';
      try {
        const result = await api('/api/bot/execute', { order: lastOrder });
        $('#execution-status').textContent = result.duplicate
          ? result.message
          : `${result.message} Actual estimated stop risk: ${fmt(result.riskAmount)}.`;
      } catch (executionError) {
        $('#execution-status').textContent = `Auto-order blocked or rejected: ${executionError.message}`;
      }
    } else if ($('#auto').checked) {
      $('#execution-status').textContent = `Auto-trading is active on MT5 demo (XAUUSD only); no confirmed entry this scan. Risk cap: ${botStateRiskSummary()}.`;
    }
    await loadState();
    await refreshTradeMonitor();
  } catch (e) {
    err.textContent = e.message;
    err.classList.remove('hidden');
    if (!checklistReady) renderEntryChecklist({ reason: e.message });
  } finally {
    analysisInProgress = false;
  }
}

/* ---------------- signal execution ---------------- */

$('#analyze').addEventListener('click', () => {
  activateInPageAudio();
  analyze();
});

$('#active-trades').addEventListener('click', async event => {
  const button = event.target.closest('.close-position');
  if (!button) return;
  button.disabled = true;
  try {
    await api('/api/bot/mt5/close', { ticket: Number(button.dataset.ticket) });
    await refreshTradeMonitor();
  } catch (error) {
    $('#trade-monitor-error').textContent = `Could not close the MT5 position: ${error.message}`;
    $('#trade-monitor-error').classList.remove('hidden');
  } finally {
    button.disabled = false;
  }
});

$('#save-settings').addEventListener('click', async () => {
  const err = $('#analyze-error');
  err.classList.add('hidden');
  try {
    await api('/api/bot/settings', {
      accountSize: Number($('#account-size').value),
      riskPercent: Number($('#risk').value),
      minConfidence: Number($('#conf').value),
      profitLockR: Number($('#profit-lock-r').value),
      mode: $('#mode').value,
      symbol: selectedSymbol(),
    });
  } catch (e) {
    err.textContent = e.message;
    err.classList.remove('hidden');
  }
});

$('#symbol').addEventListener('change', async () => {
  if ($('#auto').checked && selectedSymbol() !== 'XAUUSD') {
    $('#auto').checked = false;
    try {
      await api('/api/bot/mt5/routing', { enabled: false });
    } catch (error) {
      $('#execution-status').textContent = `Could not confirm auto-trading shutdown: ${error.message}`;
    }
    $('#execution-status').textContent = 'Auto-trading stopped. BTCUSD uses Binance data and cannot be sent to MT5.';
    updateAnalysisTimer();
  }
  stopLiveChart();
  chartState = { candles: [], report: null, symbol: selectedSymbol(), timeframe: 'M5', price: null, active: false, streamConnected: false };
  renderPriceChart();
  $('#chart-strategy').textContent = `Analyze to display this market's signal strategy and zones.`;
  $('#proxy-chart-status').textContent = 'Market changed; analyze to load candles and strategy overlays.';
  lastOrder = null;
  $('#signal').textContent = '—';
  $('#order').classList.add('hidden');
  $('#mtf').classList.add('hidden');
  $('#confirmations').classList.add('hidden');
  renderEntryChecklist();
  $('#smc-context').classList.add('hidden');
  $('#macro-context').textContent = 'Market changed; analyze to refresh calendar and DXY context.';
  $('#macro-context').className = 'confirm neutral';
  $('#ladder').innerHTML = '';
  $('#sizing-suggestion').classList.add('hidden');
  $('#market-feed-status').textContent = 'Market changed; analyze to refresh the setup.';
  try {
    await api('/api/bot/settings', { symbol: selectedSymbol() });
  } catch (e) {
    $('#analyze-error').textContent = e.message;
    $('#analyze-error').classList.remove('hidden');
  }
});

function botStateRiskSummary() {
  return `requested ${Number($('#risk').value)}% per trade, capped by 2% account-wide daily loss and 2 open bot positions`;
}

$('#auto-scan').addEventListener('change', event => {
  const enabled = event.currentTarget.checked;
  $('#scan-status').textContent = enabled
    ? 'Auto-scan enabled: analyzing now and then every 60 seconds. Scanning alone never places trades.'
    : 'Auto-scan is off. When enabled, it analyzes immediately and repeats every 60 seconds; scanning alone never places trades.';
  if (enabled) void analyze();
  updateAnalysisTimer();
});

$('#auto').addEventListener('change', async e => {
  const checkbox = e.currentTarget;
  const status = $('#execution-status');
  if (!checkbox.checked) {
    updateAnalysisTimer();
    try {
      await api('/api/bot/mt5/routing', { enabled: false });
      status.textContent = 'Automatic execution is off.';
    } catch (error) {
      status.textContent = `Auto-trading shutdown could not be confirmed: ${error.message}`;
    }
    return;
  }
  if (selectedSymbol() !== 'XAUUSD') {
    checkbox.checked = false;
    updateAnalysisTimer();
    status.textContent = 'MT5 auto-trading is available only for XAUUSD; BTCUSD currently uses Binance data.';
    return;
  }
  checkbox.disabled = true;
  try {
    activateInPageAudio();
    const result = await api('/api/bot/mt5/routing', { enabled: true, symbol: 'XAUUSD' });
    status.textContent = `Auto-trading enabled for MT5 demo account ${result.account.server}. ${botStateRiskSummary()}.`;
    await analyze();
    updateAnalysisTimer();
  } catch (error) {
    checkbox.checked = false;
    updateAnalysisTimer();
    status.textContent = `Could not enable auto-trading: ${error.message}`;
  } finally {
    checkbox.disabled = false;
  }
});

async function bootBot() {
  try {
    await api('/api/bootstrap');
    $('#bot-login').classList.add('hidden');
    $('#bot-logout').classList.remove('hidden');
    await loadState();
    updateModeDescription($('#mode').value);
    renderEntryChecklist();
    startTradeMonitorPolling();
  } catch (e) {
    if (e.message === 'Not authenticated.' || /401|authenticated/i.test(e.message)) {
      $('#bot-login').classList.remove('hidden');
      $('#bot-logout').classList.add('hidden');
    } else {
      $('#bot-login-error').textContent = e.message;
      $('#bot-login-error').classList.remove('hidden');
      $('#bot-login').classList.remove('hidden');
    }
  }
}

$('#bot-login-form').addEventListener('submit', async e => {
  e.preventDefault();
  activateInPageAudio();
  const err = $('#bot-login-error');
  const button = e.currentTarget.querySelector('button');
  err.classList.add('hidden');
  button.disabled = true;
  try {
    await api('/api/login', {
      username: $('#bot-username').value,
      password: $('#bot-password').value,
    });
    await bootBot();
  } catch (loginError) {
    err.textContent = loginError.message;
    err.classList.remove('hidden');
  } finally {
    button.disabled = false;
  }
});

$('#bot-logout').addEventListener('click', async () => {
  stopLiveChart();
  clearInterval(analysisTimer);
  clearInterval(positionPoll);
  analysisTimer = null;
  positionPoll = null;
  $('#auto-scan').checked = false;
  $('#auto').checked = false;
  $('#scan-status').textContent = 'Auto-scan is off. When enabled, it analyzes immediately and repeats every 60 seconds; scanning alone never places trades.';
  try {
    await api('/api/bot/mt5/routing', { enabled: false });
  } catch (error) {
    $('#execution-status').textContent = `Auto-trading shutdown could not be confirmed: ${error.message}`;
  }
  try {
    await api('/api/logout');
  } finally {
    $('#bot-login').classList.remove('hidden');
    $('#bot-logout').classList.add('hidden');
  }
});

$('#mode').addEventListener('change', event => {
  updateModeDescription(event.currentTarget.value);
  stopLiveChart();
  renderEntryChecklist();
  $('#proxy-chart-status').textContent = 'Mode changed; analyze to refresh chart timeframe and strategy zones.';
  updateAnalysisTimer();
});

bootBot();
