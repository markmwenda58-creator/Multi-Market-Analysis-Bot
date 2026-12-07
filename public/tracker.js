/* SomnoTrack — Front-end Application Controller and Visualization Engine */

// State
const state = {
  activeTab: 'dashboard',
  sleepLogs: [],
  behaviorLogs: [],
  habits: [],
  streaks: [],
  correlations: null,
  selectedDate: new Date().toISOString().slice(0, 10),
};

// Simple DOM Helpers
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

// API Client
async function api(path, method = 'GET', body = null) {
  const options = {
    method,
    headers: { 'Content-Type': 'application/json' },
  };
  if (body) options.body = JSON.stringify(body);
  const res = await fetch(path, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `HTTP error ${res.status}`);
  }
  return data;
}

// Toast Notifications
function toast(msg, type = 'success') {
  const c = $('#toast-container');
  const t = document.createElement('div');
  t.className = `toast ${type}`;
  t.innerHTML = `<span>${type === 'success' ? '✓' : '⚠️'}</span> <span>${msg}</span>`;
  c.appendChild(t);
  setTimeout(() => {
    t.style.opacity = '0';
    t.style.transform = 'translateX(100%)';
    setTimeout(() => t.remove(), 250);
  }, 3500);
}

// Init
window.addEventListener('DOMContentLoaded', async () => {
  setupNavigation();
  setupModals();
  setupFormSubmissions();
  setupDemoSeed();
  await loadAllData();
});

// Setup tab navigation
function setupNavigation() {
  $$('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.tab;
      $$('.tab-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      $$('.tab-content').forEach(c => c.classList.add('hidden'));
      $(`#tab-${target}`).classList.remove('hidden');
      state.activeTab = target;

      if (target === 'dashboard') {
        renderCharts();
      }
    });
  });
}

// Modal handling
function setupModals() {
  // Open buttons
  $('#btn-log-sleep').addEventListener('click', () => {
    prefillSleepModal();
    $('#modal-sleep').classList.remove('hidden');
  });

  $('#btn-log-behavior').addEventListener('click', () => {
    prefillBehaviorModal();
    $('#modal-behavior').classList.remove('hidden');
  });

  $('#btn-add-habit-modal').addEventListener('click', () => {
    $('#modal-habit').classList.remove('hidden');
  });

  $('#btn-quick-new-habit').addEventListener('click', () => {
    $('#modal-habit').classList.remove('hidden');
  });

  // Close buttons
  $$('.modal-close, [data-close]').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const modalId = btn.dataset.close || btn.closest('.modal-overlay').id;
      $(`#${modalId}`).classList.add('hidden');
    });
  });

  // Close on outside click
  $$('.modal-overlay').forEach(modal => {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) {
        modal.classList.add('hidden');
      }
    });
  });
}

function prefillSleepModal() {
  const today = new Date();
  const dateStr = today.toISOString().slice(0, 10);
  $('#sleep-date').value = dateStr;

  // Defaults: bedtime 23:00 yesterday, wake 07:00 today
  const yesterday = new Date(today.getTime() - 86400000);
  const yStr = yesterday.toISOString().slice(0, 10);
  $('#sleep-bedtime').value = `${yStr}T23:00`;
  $('#sleep-wake').value = `${dateStr}T07:15`;

  // If already logged today, prefill values
  const existing = state.sleepLogs.find(l => l.date === dateStr);
  if (existing) {
    $('#sleep-bedtime').value = existing.bedtime.slice(0, 16);
    $('#sleep-wake').value = existing.wake_time.slice(0, 16);
    $('#sleep-latency').value = existing.time_to_fall_asleep;
    $('#sleep-awakenings').value = existing.awakenings_count;
    $('#sleep-quality').value = existing.quality_rating;
    $('#sleep-restedness').value = existing.restedness_rating;
    $('#sleep-deep').value = existing.deep_sleep_minutes || '';
    $('#sleep-rem').value = existing.rem_sleep_minutes || '';
    $('#sleep-disruptions').value = existing.disruptions || '';
    $('#sleep-notes').value = existing.notes || '';
  }
}

function prefillBehaviorModal() {
  const todayStr = new Date().toISOString().slice(0, 10);
  $('#behavior-date').value = todayStr;

  const existing = state.behaviorLogs.find(b => b.date === todayStr);
  if (existing) {
    $('#b-caffeine').value = existing.caffeine_intake_mg;
    $('#b-caffeine-time').value = existing.caffeine_last_time || '14:00';
    $('#b-screen').value = existing.screen_time_bedtime_min;
    $('#b-exercise-dur').value = existing.exercise_duration_min;
    $('#b-exercise-int').value = existing.exercise_intensity || 'moderate';
    $('#b-sunlight').value = existing.outdoor_sunlight_min;
    $('#b-water').value = existing.water_intake_ml;
    $('#b-alcohol').value = existing.alcohol_drinks;
    $('#b-stress').value = existing.stress_level;
    $('#b-mood').value = existing.mood;
    $('#b-nap').value = existing.daytime_nap_minutes;
    $('#b-late-dinner').checked = !!existing.heavy_dinner_late;
    $('#b-notes').value = existing.notes || '';
  }
}

// Form submissions
function setupFormSubmissions() {
  // Sleep Form
  $('#form-sleep').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const payload = {
        date: $('#sleep-date').value,
        bedtime: $('#sleep-bedtime').value,
        wake_time: $('#sleep-wake').value,
        time_to_fall_asleep: Number($('#sleep-latency').value) || 0,
        awakenings_count: Number($('#sleep-awakenings').value) || 0,
        quality_rating: Number($('#sleep-quality').value) || 3,
        restedness_rating: Number($('#sleep-restedness').value) || 3,
        deep_sleep_minutes: $('#sleep-deep').value ? Number($('#sleep-deep').value) : null,
        rem_sleep_minutes: $('#sleep-rem').value ? Number($('#sleep-rem').value) : null,
        disruptions: $('#sleep-disruptions').value.trim(),
        notes: $('#sleep-notes').value.trim(),
      };
      await api('/api/tracker/sleep', 'POST', payload);
      toast('Night sleep recorded successfully!');
      $('#modal-sleep').classList.add('hidden');
      await loadAllData();
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  // Behavior Form
  $('#form-behavior').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const payload = {
        date: $('#behavior-date').value,
        caffeine_intake_mg: Number($('#b-caffeine').value) || 0,
        caffeine_last_time: $('#b-caffeine-time').value,
        screen_time_bedtime_min: Number($('#b-screen').value) || 0,
        exercise_duration_min: Number($('#b-exercise-dur').value) || 0,
        exercise_intensity: $('#b-exercise-int').value,
        outdoor_sunlight_min: Number($('#b-sunlight').value) || 0,
        water_intake_ml: Number($('#b-water').value) || 0,
        alcohol_drinks: Number($('#b-alcohol').value) || 0,
        stress_level: Number($('#b-stress').value) || 3,
        mood: Number($('#b-mood').value) || 3,
        daytime_nap_minutes: Number($('#b-nap').value) || 0,
        heavy_dinner_late: $('#b-late-dinner').checked ? 1 : 0,
        notes: $('#b-notes').value.trim(),
      };
      await api('/api/tracker/behavior', 'POST', payload);
      toast('Daily behavior recorded!');
      $('#modal-behavior').classList.add('hidden');
      await loadAllData();
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  // Habit Form
  $('#form-habit').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const payload = {
        name: $('#habit-name').value.trim(),
        icon: $('#habit-icon').value.trim() || '⭐',
        category: $('#habit-category').value,
        description: $('#habit-desc').value.trim(),
      };
      await api('/api/tracker/habits', 'POST', payload);
      toast('New habit created!');
      $('#modal-habit').classList.add('hidden');
      $('#habit-name').value = '';
      $('#habit-desc').value = '';
      await loadAllData();
    } catch (err) {
      toast(err.message, 'error');
    }
  });
}

// Seed Demo Data button
function setupDemoSeed() {
  $('#btn-seed-demo').addEventListener('click', async () => {
    if (!confirm('Generate 14 days of realistic sleep & habit logs? This will populate sample charts and correlation insights.')) return;
    try {
      await api('/api/tracker/seed-demo', 'POST', { days: 14 });
      toast('14 days of realistic logs generated!');
      await loadAllData();
    } catch (e) {
      toast(e.message, 'error');
    }
  });
}

// Fetch and load everything
async function loadAllData() {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const [sleepLogs, behaviorLogs, todayHabits, streaks, correlations] = await Promise.all([
      api('/api/tracker/sleep?limit=30'),
      api('/api/tracker/behavior?limit=30'),
      api(`/api/tracker/habits?date=${today}`),
      api('/api/tracker/streaks'),
      api('/api/tracker/correlations?days=60'),
    ]);

    state.sleepLogs = sleepLogs;
    state.behaviorLogs = behaviorLogs;
    state.habits = todayHabits;
    state.streaks = streaks;
    state.correlations = correlations;

    renderKPIs();
    renderTodayHabits();
    renderInsights();
    renderStreaksTable();
    renderCorrelationsTable();
    renderHistoryTables();
    renderCharts();
  } catch (err) {
    console.error('Error loading tracker data:', err);
  }
}

// Render KPI Cards
function renderKPIs() {
  const avg = state.correlations?.averages;
  if (!avg || !state.sleepLogs.length) {
    $('#kpi-sleep-score').textContent = '--';
    $('#kpi-duration').textContent = '--';
    $('#kpi-efficiency').textContent = '--';
    $('#kpi-behavior-score').textContent = '--';
    return;
  }

  $('#kpi-sleep-score').textContent = avg.avgSleepScore || '--';
  $('#kpi-sleep-score-sub').textContent = avg.avgSleepScore >= 80 ? '🌟 Excellent quality' : avg.avgSleepScore >= 65 ? '👍 Fair restoration' : '⚠️ Sub-optimal recovery';

  $('#kpi-duration').textContent = `${avg.avgDurationHours || 0} hrs`;
  const durMin = avg.avgDurationMinutes || 0;
  $('#kpi-duration-sub').textContent = (durMin >= 420 && durMin <= 540) ? '🎯 In optimal 7-9h window' : durMin < 420 ? '🔻 Running sleep debt' : '🛌 Long time in bed';

  $('#kpi-efficiency').textContent = `${avg.avgEfficiency || 0}%`;
  $('#kpi-efficiency-sub').textContent = `${avg.avgTimeToFallAsleep || 15}m to fall asleep · ${avg.avgAwakenings || 0} awakenings`;

  $('#kpi-behavior-score').textContent = avg.avgBehaviorScore || '--';
  $('#kpi-behavior-sub').textContent = `Hydration: ${avg.avgWaterMl || 0}ml · Movement: ${avg.avgExerciseMin || 0}m`;
}

// Render Today's Habits
function renderTodayHabits() {
  const container = $('#today-habits-list');
  if (!state.habits.length) {
    container.innerHTML = '<p style="color:var(--text-muted)">No habits registered yet.</p>';
    return;
  }

  const today = new Date().toISOString().slice(0, 10);
  container.innerHTML = state.habits.map(h => `
    <div class="habit-item ${h.completed ? 'done' : ''}" data-id="${h.id}">
      <div class="habit-left">
        <input type="checkbox" class="habit-checkbox" data-id="${h.id}" ${h.completed ? 'checked' : ''}>
        <div>
          <div class="habit-name">${h.icon || '⭐'} ${escapeHtml(h.name)}</div>
          <div class="habit-desc">${escapeHtml(h.description || '')}</div>
        </div>
      </div>
    </div>
  `).join('');

  container.querySelectorAll('.habit-checkbox').forEach(cb => {
    cb.addEventListener('change', async (e) => {
      const habitId = Number(e.target.dataset.id);
      const completed = e.target.checked;
      try {
        await api('/api/tracker/habits/toggle', 'POST', { habitId, date: today, completed });
        const parent = e.target.closest('.habit-item');
        if (completed) parent.classList.add('done');
        else parent.classList.remove('done');

        // Refresh streaks silently
        const streaks = await api('/api/tracker/streaks');
        state.streaks = streaks;
        renderStreaksTable();
      } catch (err) {
        toast(err.message, 'error');
        e.target.checked = !completed;
      }
    });
  });
}

// Render Insights
function renderInsights() {
  const container = $('#dashboard-insights-list');
  const corrBox = $('#correlations-insights-box');
  const insights = state.correlations?.insights || [];

  if (!insights.length) {
    const def = '<div class="insight-box">Log daily behavior and sleep to uncover actionable correlations.</div>';
    container.innerHTML = def;
    if (corrBox) corrBox.innerHTML = def;
    return;
  }

  const html = insights.map(i => `<div class="insight-box">${escapeHtml(i)}</div>`).join('');
  container.innerHTML = html;
  if (corrBox) corrBox.innerHTML = html;
}

// Render Streaks Table
function renderStreaksTable() {
  const tbody = $('#streaks-table-body');
  if (!state.streaks.length) {
    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; color:var(--text-muted);">No habits active</td></tr>';
    return;
  }

  tbody.innerHTML = state.streaks.map(s => `
    <tr>
      <td><strong>${s.icon || '⭐'} ${escapeHtml(s.name)}</strong></td>
      <td><span class="badge badge-good">${escapeHtml(s.category)}</span></td>
      <td><span class="streak-badge">🔥 ${s.currentStreak} days</span></td>
      <td>🏆 ${s.longestStreak} days</td>
      <td>${s.totalCompletions} times</td>
      <td>${s.completedToday ? '<span class="badge badge-excellent">✓ Done Today</span>' : '<span class="badge badge-fair">Pending</span>'}</td>
    </tr>
  `).join('');
}

// Render Correlations Table
function renderCorrelationsTable() {
  const tbody = $('#correlations-table-body');
  const list = state.correlations?.correlations || [];

  if (!list.length) {
    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; color:var(--text-muted);">Need at least 3 days with logged behavior and sleep to run statistical correlation.</td></tr>';
    return;
  }

  tbody.innerHTML = list.map(c => {
    let badgeClass = 'neutral';
    if (c.impact === 'positive') badgeClass = Math.abs(c.r) >= 0.5 ? 'pos-strong' : 'pos-mod';
    else if (c.impact === 'negative') badgeClass = Math.abs(c.r) >= 0.5 ? 'neg-strong' : 'neg-mod';

    const directionLabel = c.r > 0 ? '⬆️ Positive Link' : c.r < 0 ? '⬇️ Negative Link' : '⚪ Neutral';

    return `
      <tr>
        <td><strong>${escapeHtml(c.factor)}</strong></td>
        <td><code>${escapeHtml(c.targetMetric)}</code></td>
        <td><span class="r-badge ${badgeClass}">${c.r > 0 ? '+' : ''}${c.r}</span></td>
        <td>${directionLabel}</td>
        <td><span class="badge badge-${c.confidence === 'strong' ? 'excellent' : c.confidence === 'moderate' ? 'good' : 'fair'}">${c.confidence} (${c.count} pairs)</span></td>
      </tr>
    `;
  }).join('');
}

// Render History Tables
function renderHistoryTables() {
  // Sleep table
  const sleepBody = $('#history-sleep-body');
  if (!state.sleepLogs.length) {
    sleepBody.innerHTML = '<tr><td colspan="10" style="text-align:center; color:var(--text-muted)">No sleep records logged yet.</td></tr>';
  } else {
    sleepBody.innerHTML = state.sleepLogs.map(l => {
      const durHours = (l.duration_minutes / 60).toFixed(1);
      const scoreBadge = l.sleep_score >= 80 ? 'badge-excellent' : l.sleep_score >= 65 ? 'badge-good' : 'badge-poor';
      return `
        <tr>
          <td><strong>${l.date}</strong></td>
          <td>${formatTime(l.bedtime)}</td>
          <td>${formatTime(l.wake_time)}</td>
          <td>${durHours}h (${l.duration_minutes}m)</td>
          <td>${l.time_to_fall_asleep || 0}m</td>
          <td>${l.awakenings_count || 0}</td>
          <td>${'⭐'.repeat(l.quality_rating)} (${l.quality_rating}/5)</td>
          <td><span class="badge ${scoreBadge}">${Math.round(l.sleep_score || 0)} / 100</span></td>
          <td style="max-width:200px; overflow:hidden; text-overflow:ellipsis;">${escapeHtml(l.disruptions || l.notes || '—')}</td>
          <td><button class="btn btn-secondary btn-sm btn-del-sleep" data-id="${l.id}">🗑️</button></td>
        </tr>
      `;
    }).join('');

    sleepBody.querySelectorAll('.btn-del-sleep').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (!confirm('Delete this sleep record?')) return;
        try {
          await api(`/api/tracker/sleep/${btn.dataset.id}`, 'DELETE');
          toast('Record deleted.');
          await loadAllData();
        } catch (e) {
          toast(e.message, 'error');
        }
      });
    });
  }

  // Behavior table
  const bBody = $('#history-behavior-body');
  if (!state.behaviorLogs.length) {
    bBody.innerHTML = '<tr><td colspan="10" style="text-align:center; color:var(--text-muted)">No daytime behavior records logged yet.</td></tr>';
  } else {
    bBody.innerHTML = state.behaviorLogs.map(b => {
      const scoreBadge = b.behavior_score >= 80 ? 'badge-excellent' : b.behavior_score >= 65 ? 'badge-good' : 'badge-poor';
      return `
        <tr>
          <td><strong>${b.date}</strong></td>
          <td>${b.caffeine_intake_mg}mg</td>
          <td>${b.caffeine_last_time || '—'}</td>
          <td>${b.alcohol_drinks}</td>
          <td>${b.screen_time_bedtime_min}m</td>
          <td>${b.exercise_duration_min}m (${b.exercise_intensity || 'none'})</td>
          <td>${b.outdoor_sunlight_min}m</td>
          <td>${b.stress_level}/5</td>
          <td><span class="badge ${scoreBadge}">${Math.round(b.behavior_score || 0)}</span></td>
          <td><button class="btn btn-secondary btn-sm btn-del-behavior" data-id="${b.id}">🗑️</button></td>
        </tr>
      `;
    }).join('');

    bBody.querySelectorAll('.btn-del-behavior').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (!confirm('Delete this daytime record?')) return;
        try {
          await api(`/api/tracker/behavior/${btn.dataset.id}`, 'DELETE');
          toast('Record deleted.');
          await loadAllData();
        } catch (e) {
          toast(e.message, 'error');
        }
      });
    });
  }
}

// High performance Canvas Charts (Pure Vanilla HTML5 Canvas - Zero Dependencies)
function renderCharts() {
  renderScoresChart();
  renderDurationChart();
}

function renderScoresChart() {
  const canvas = $('#chart-scores');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');

  // Handle high-DPI crisp rendering
  const rect = canvas.parentElement.getBoundingClientRect();
  const width = rect.width || 600;
  const height = 260;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  ctx.scale(dpr, dpr);

  // Clear canvas
  ctx.clearRect(0, 0, width, height);

  // Prepare chronological sorted logs (up to last 14 days)
  const dateMap = new Map();
  // Collect all dates
  for (const s of state.sleepLogs) {
    if (!dateMap.has(s.date)) dateMap.set(s.date, {});
    dateMap.get(s.date).sleepScore = s.sleep_score;
  }
  for (const b of state.behaviorLogs) {
    if (!dateMap.has(b.date)) dateMap.set(b.date, {});
    dateMap.get(b.date).behaviorScore = b.behavior_score;
  }

  const sortedDates = Array.from(dateMap.keys()).sort().slice(-14);

  if (sortedDates.length < 2) {
    ctx.fillStyle = '#64748b';
    ctx.font = '13px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Log at least 2 days of sleep or click "⚡ Demo Data" above to view trend curves', width / 2, height / 2);
    return;
  }

  const paddingLeft = 45;
  const paddingRight = 20;
  const paddingTop = 25;
  const paddingBottom = 35;
  const plotWidth = width - paddingLeft - paddingRight;
  const plotHeight = height - paddingTop - paddingBottom;

  // Background Grid Lines
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 1;
  for (let s = 0; s <= 100; s += 25) {
    const y = paddingTop + plotHeight - (s / 100) * plotHeight;
    ctx.beginPath();
    ctx.moveTo(paddingLeft, y);
    ctx.lineTo(width - paddingRight, y);
    ctx.stroke();

    ctx.fillStyle = '#64748b';
    ctx.font = '10px sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(s, paddingLeft - 8, y + 3);
  }

  // Draw Line Function
  function drawLine(key, color, label) {
    const points = [];
    sortedDates.forEach((d, i) => {
      const val = dateMap.get(d)[key];
      if (val != null) {
        const x = paddingLeft + (i / (sortedDates.length - 1)) * plotWidth;
        const y = paddingTop + plotHeight - (Math.min(100, Math.max(0, val)) / 100) * plotHeight;
        points.push({ x, y, val });
      }
    });

    if (points.length < 2) return;

    // Draw Line
    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.5;
    points.forEach((p, idx) => {
      if (idx === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.stroke();

    // Draw Point Circles
    points.forEach(p => {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = '#0b0f19';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    });
  }

  // Draw Sleep Scores (Blue / Indigo) and Behavior Scores (Green)
  drawLine('sleepScore', '#3b82f6', 'Sleep Score');
  drawLine('behaviorScore', '#10b981', 'Behavior Score');

  // Draw X-axis Dates
  ctx.fillStyle = '#94a3b8';
  ctx.font = '10px sans-serif';
  ctx.textAlign = 'center';
  sortedDates.forEach((d, i) => {
    // Show every 1-2 dates depending on width
    if (sortedDates.length > 7 && i % 2 !== 0 && i !== sortedDates.length - 1) return;
    const x = paddingLeft + (i / (sortedDates.length - 1)) * plotWidth;
    ctx.fillText(d.slice(5), x, height - 12);
  });

  // Chart Legend
  ctx.font = '11px sans-serif';
  ctx.textAlign = 'left';

  // Blue: Sleep Score
  ctx.fillStyle = '#3b82f6';
  ctx.fillRect(width - 230, 8, 12, 12);
  ctx.fillStyle = '#f1f5f9';
  ctx.fillText('Sleep Score', width - 212, 18);

  // Green: Behavior Score
  ctx.fillStyle = '#10b981';
  ctx.fillRect(width - 120, 8, 12, 12);
  ctx.fillStyle = '#f1f5f9';
  ctx.fillText('Behavior Score', width - 102, 18);
}

function renderDurationChart() {
  const canvas = $('#chart-duration');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');

  const rect = canvas.parentElement.getBoundingClientRect();
  const width = rect.width || 600;
  const height = 260;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  ctx.scale(dpr, dpr);

  ctx.clearRect(0, 0, width, height);

  const logs = [...state.sleepLogs].sort((a, b) => a.date.localeCompare(b.date)).slice(-14);

  if (logs.length < 2) {
    ctx.fillStyle = '#64748b';
    ctx.font = '13px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Log sleep records to view duration and latency bars', width / 2, height / 2);
    return;
  }

  const paddingLeft = 45;
  const paddingRight = 20;
  const paddingTop = 25;
  const paddingBottom = 35;
  const plotWidth = width - paddingLeft - paddingRight;
  const plotHeight = height - paddingTop - paddingBottom;

  // Max duration in hours (cap at 12h for scale)
  const maxHours = 10;

  // Background Grid Lines (0h to 10h)
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 1;
  for (let h = 0; h <= maxHours; h += 2) {
    const y = paddingTop + plotHeight - (h / maxHours) * plotHeight;
    ctx.beginPath();
    ctx.moveTo(paddingLeft, y);
    ctx.lineTo(width - paddingRight, y);
    ctx.stroke();

    ctx.fillStyle = '#64748b';
    ctx.font = '10px sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(`${h}h`, paddingLeft - 8, y + 3);
  }

  // Draw Ideal Zone band (7h to 9h)
  const y9 = paddingTop + plotHeight - (9 / maxHours) * plotHeight;
  const y7 = paddingTop + plotHeight - (7 / maxHours) * plotHeight;
  ctx.fillStyle = 'rgba(59, 130, 246, 0.07)';
  ctx.fillRect(paddingLeft, y9, plotWidth, y7 - y9);

  // Bars for each day
  const barSlot = plotWidth / logs.length;
  const barWidth = Math.min(26, barSlot * 0.65);

  logs.forEach((l, i) => {
    const hours = (l.duration_minutes || 0) / 60;
    const barH = (Math.min(maxHours, hours) / maxHours) * plotHeight;
    const x = paddingLeft + (i * barSlot) + (barSlot - barWidth) / 2;
    const y = paddingTop + plotHeight - barH;

    // Bar Color based on optimal sleep window
    ctx.fillStyle = (hours >= 7 && hours <= 9) ? '#3b82f6' : hours < 6 ? '#f59e0b' : '#6366f1';
    ctx.beginPath();
    ctx.roundRect(x, y, barWidth, barH, [4, 4, 0, 0]);
    ctx.fill();

    // Date Label
    ctx.fillStyle = '#94a3b8';
    ctx.font = '10px sans-serif';
    ctx.textAlign = 'center';
    if (logs.length <= 8 || i % 2 === 0) {
      ctx.fillText(l.date.slice(5), x + barWidth / 2, height - 12);
    }
  });

  // Chart Legend
  ctx.font = '11px sans-serif';
  ctx.textAlign = 'left';

  ctx.fillStyle = '#3b82f6';
  ctx.fillRect(width - 240, 8, 12, 12);
  ctx.fillStyle = '#f1f5f9';
  ctx.fillText('Optimal Duration (7-9h)', width - 222, 18);
}

// Helpers
function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatTime(isoOrStr) {
  if (!isoOrStr) return '—';
  if (isoOrStr.includes('T')) {
    return isoOrStr.split('T')[1].slice(0, 5);
  }
  return isoOrStr;
}
