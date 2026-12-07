import { analyzeCandles, getEntrySetup, parseCandles, runBacktest } from './gold-analysis.js';

const $ = selector => document.querySelector(selector);
const state = { candles: [], analysis: null, events: [] };
const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

function showError(target, message) {
  target.textContent = message;
  target.classList.remove('hidden');
}

function formatPrice(value) {
  return currency.format(value);
}

function formatDate(timestamp) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(timestamp);
}

function renderAnalysis() {
  const { candles, analysis } = state;
  const last = candles[candles.length - 1];
  const index = candles.length - 1;
  const signal = analysis.signals[index];
  $('#workspace').classList.remove('hidden');
  $('#stat-close').textContent = formatPrice(last.close);
  $('#stat-time').textContent = formatDate(last.time);
  $('#stat-trend').textContent = last.close > analysis.sma50[index] ? 'Above average' : 'Below average';
  $('#stat-rsi').textContent = analysis.rsi14[index] === null ? '—' : analysis.rsi14[index].toFixed(1);
  $('#stat-signal').textContent = signal[0].toUpperCase() + signal.slice(1);
  $('#stat-signal').className = signal;
  $('#signal-detail').textContent = candles.length < 50 ? 'Requires at least 50 candles' : 'Rule output from imported history';
  $('#bar-count').textContent = `${candles.length.toLocaleString()} candles`;
  $('#range-label').textContent = `${formatDate(candles[0].time)} – ${formatDate(last.time)}`;
  renderEntrySetup();
  renderChart();
  renderNews();
}

function renderEntrySetup() {
  const setup = getEntrySetup(state.candles, state.analysis, { events: state.events });
  const badge = $('#entry-badge');
  badge.textContent = setup.direction === 'wait' ? 'No confirmed entry' : `${setup.direction} setup`;
  badge.className = `tag ${setup.direction}`;
  $('#entry-reason').textContent = setup.reason;
  $('#entry-price').textContent = setup.entry === null ? '—' : formatPrice(setup.entry);
  $('#stop-price').textContent = setup.stop === null ? '—' : formatPrice(setup.stop);
  $('#target-price').textContent = setup.target === null ? '—' : formatPrice(setup.target);
  $('#entry-score').textContent = `${setup.score} / ${setup.total}`;
  $('#entry-checks').innerHTML = setup.confirmations.map(check =>
    `<li class="${check.status === 'confirms' ? 'confirms' : 'neutral'}"><span>${escapeHtml(check.name)}</span><strong>${escapeHtml(check.status)}</strong></li>`,
  ).join('');
}

function renderChart() {
  const canvas = $('#price-chart');
  const empty = $('#chart-empty');
  const context = canvas.getContext('2d');
  const width = Math.max(1, canvas.clientWidth);
  const height = Math.max(1, canvas.clientHeight);
  const ratio = window.devicePixelRatio || 1;
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);
  if (state.candles.length < 2) {
    empty.classList.remove('hidden');
    return;
  }
  empty.classList.add('hidden');

  const { candles, analysis } = state;
  const left = 46, right = 10, top = 10, bottom = 23;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  let min = Infinity;
  let max = -Infinity;
  candles.forEach((candle, index) => {
    for (const value of [candle.close, analysis.sma20[index], analysis.sma50[index]]) {
      if (!Number.isFinite(value)) continue;
      min = Math.min(min, value);
      max = Math.max(max, value);
    }
  });
  const padding = (max - min || max * 0.01) * 0.08;
  const low = min - padding, high = max + padding;
  const x = index => left + index / (candles.length - 1) * plotWidth;
  const y = value => top + (high - value) / (high - low) * plotHeight;

  context.font = '10px Segoe UI, sans-serif';
  context.fillStyle = '#85877f';
  context.strokeStyle = '#eeece5';
  context.lineWidth = 1;
  for (let tick = 0; tick <= 4; tick++) {
    const value = high - (high - low) * tick / 4;
    const lineY = y(value);
    context.beginPath();
    context.moveTo(left, lineY);
    context.lineTo(width - right, lineY);
    context.stroke();
    context.fillText(value.toFixed(2), 0, lineY + 3);
  }

  const drawLine = (series, color) => {
    context.beginPath();
    context.strokeStyle = color;
    context.lineWidth = 1.6;
    let active = false;
    series.forEach((value, index) => {
      if (!Number.isFinite(value)) return;
      if (!active) { context.moveTo(x(index), y(value)); active = true; }
      else context.lineTo(x(index), y(value));
    });
    context.stroke();
  };
  drawLine(candles.map(candle => candle.close), '#a97924');
  drawLine(analysis.sma20, '#4774a6');
  drawLine(analysis.sma50, '#8572aa');
}

function renderNews() {
  const list = $('#news-list');
  const upcoming = state.events.filter(event => event.time >= Date.now()).sort((a, b) => a.time - b.time);
  $('#news-status').textContent = upcoming.length ? `${upcoming.length} upcoming event${upcoming.length === 1 ? '' : 's'}` : state.events.length ? 'No upcoming events' : 'No events entered';
  if (!state.events.length) {
    list.innerHTML = '<p class="empty-state">No events entered yet.</p>';
    return;
  }
  list.innerHTML = state.events.slice().sort((a, b) => a.time - b.time).map(event => `
    <article class="news-item">
      <div class="news-item-top"><strong>${escapeHtml(event.title)}</strong><span class="impact ${event.impact}">${event.impact}</span></div>
      <p>${formatDate(event.time)}${event.source ? ` · ${escapeHtml(event.source)}` : ''}</p>
    </article>`).join('');
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

$('#csv-file').addEventListener('change', async event => {
  const file = event.target.files[0];
  if (!file) return;
  const error = $('#data-error');
  error.classList.add('hidden');
  try {
    const candles = parseCandles(await file.text());
    state.candles = candles;
    state.analysis = analyzeCandles(candles);
    $('#file-name').textContent = file.name;
    renderAnalysis();
  } catch (exception) {
    showError(error, exception.message);
    $('#workspace').classList.add('hidden');
  }
});

$('#backtest-form').addEventListener('submit', event => {
  event.preventDefault();
  const error = $('#backtest-error');
  const results = $('#backtest-results');
  error.classList.add('hidden');
  results.classList.add('hidden');
  try {
    const form = new FormData(event.currentTarget);
    const report = runBacktest(state.candles, state.analysis, {
      units: form.get('units'),
      costPerSide: form.get('costPerSide'),
      events: state.events,
    });
    results.innerHTML = `
      <div class="result"><span>Net hypothetical P&amp;L</span><strong class="${report.net >= 0 ? 'bullish' : 'bearish'}">${formatPrice(report.net)}</strong></div>
      <div class="result"><span>Closed trades</span><strong>${report.trades.length}</strong></div>
      <div class="result"><span>Winning trades</span><strong>${report.winRate.toFixed(1)}%</strong></div>
      <div class="result"><span>Max closed-trade drawdown</span><strong>${formatPrice(report.maxDrawdown)}</strong></div>
      <ol class="result-list">${report.trades.length ? report.trades.slice(-12).reverse().map(trade =>
        `<li>${trade.direction} · ${formatDate(trade.entryTime)} to ${formatDate(trade.exitTime)} · ${formatPrice(trade.net)}</li>`).join('') : '<li>No trades generated by this rule.</li>'}</ol>`;
    results.classList.remove('hidden');
  } catch (exception) {
    showError(error, exception.message);
  }
});

$('#news-form').addEventListener('submit', event => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const time = new Date(form.get('time')).getTime();
  if (!Number.isFinite(time)) return;
  state.events.push({
    title: String(form.get('title')).trim(),
    impact: String(form.get('impact')),
    time,
    source: String(form.get('source')).trim(),
  });
  event.currentTarget.reset();
  renderEntrySetup();
  renderNews();
});

window.addEventListener('resize', () => {
  if (state.candles.length) renderChart();
});
