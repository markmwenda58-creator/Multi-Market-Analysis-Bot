/* School Billing v2 — front-end SPA (no build step, ES modules) */

/* ---------------- tiny DOM helpers ---------------- */
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const money = n => '$' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const num = n => Number(n || 0).toLocaleString('en-US');
export const pct = n => `${Math.round(Number(n) || 0)}%`;
export const dt = s => s ? String(s).slice(0, 10) : '';
const todayISO = () => new Date().toISOString().slice(0, 10);
const monthStart = () => todayISO().slice(0, 8) + '01';

/* ---------------- state ---------------- */
export const state = { user: null, boot: null, route: 'dashboard', cache: {} };

const CAN = {
  read: ['admin', 'accountant', 'clerk', 'viewer'],
  write: ['admin', 'accountant', 'clerk'],
  money: ['admin', 'accountant'],
  admin: ['admin'],
};
export const can = perm => !!state.user && CAN[perm].includes(state.user.role);

/* ---------------- API ---------------- */
async function request(method, path, body) {
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) { showLogin(); throw new Error('Your session expired. Please sign in again.'); }
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('json') ? await res.json() : await res.text();
  if (!res.ok) {
    const err = new Error((data && data.error) || `Request failed (${res.status})`);
    err.status = res.status; err.details = data;
    throw err;
  }
  return data;
}
export const api = {
  get: p => request('GET', p),
  post: (p, b) => request('POST', p, b || {}),
  put: (p, b) => request('PUT', p, b || {}),
  del: p => request('DELETE', p),
};

/* ---------------- toasts ---------------- */
export function toast(msg, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .3s'; setTimeout(() => el.remove(), 320); }, 3600);
}
export const fail = e => toast(e.message || String(e), 'err');

/* ---------------- modal ---------------- */
let modalStack = [];
export function openModal({ title, body, footer, wide = false, onMount }) {
  const overlay = document.createElement('div');
  overlay.className = 'overlay';
  overlay.innerHTML = `
    <div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">
      <div class="m-hd"><h3>${esc(title)}</h3><button class="close-x" data-close>&times;</button></div>
      <div class="m-bd">${body}</div>
      ${footer ? `<div class="m-ft">${footer}</div>` : ''}
    </div>`;
  overlay.addEventListener('mousedown', e => { if (e.target === overlay) closeModal(); });
  overlay.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', closeModal));
  $('#modal-root').appendChild(overlay);
  modalStack.push(overlay);
  if (onMount) onMount(overlay);
  const first = overlay.querySelector('input, select, textarea, button.btn');
  if (first) setTimeout(() => first.focus(), 30);
  return overlay;
}
export function closeModal() {
  const m = modalStack.pop();
  if (m) m.remove();
}
export function closeAllModals() { while (modalStack.length) closeModal(); }
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && modalStack.length) closeModal();
});

/* ---------------- form helper ---------------- */
function formValues(root) {
  const out = {};
  $$('[name]', root).forEach(el => {
    if (el.type === 'checkbox') out[el.name] = el.checked;
    else if (el.type === 'number') out[el.name] = el.value === '' ? null : Number(el.value);
    else out[el.name] = el.value;
  });
  return out;
}
function field(label, name, opts = {}) {
  const { type = 'text', value = '', required = false, placeholder = '', options = null, attrs = '', step = '0.01', min = '' } = opts;
  if (options) {
    return `<div class="field"><label>${esc(label)}</label>
      <select name="${name}" ${required ? 'required' : ''}>
        ${options.map(o => `<option value="${esc(o.value)}" ${String(o.value) === String(value) ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}
      </select></div>`;
  }
  return `<div class="field"><label>${esc(label)}</label>
    <input name="${name}" type="${type}" value="${esc(value)}" placeholder="${esc(placeholder)}"
      ${type === 'number' ? `step="${step}" ${min !== '' ? `min="${min}"` : ''}` : ''} ${required ? 'required' : ''} ${attrs}></div>`;
}

/* ---------------- login ---------------- */
function showLogin() {
  state.user = null;
  $('#app').classList.add('hidden');
  $('#login-screen').classList.remove('hidden');
}
async function boot() {
  try {
    const b = await api.get('/api/bootstrap');
    state.boot = b; state.user = b.user;
    $('#login-screen').classList.add('hidden');
    $('#app').classList.remove('hidden');
    $('#brand-name').textContent = b.school.name;
    $('#brand-motto').textContent = b.school.motto || '';
    $('#whoami').innerHTML = `<div><strong>${esc(b.user.name)}</strong></div><div>${esc(b.user.role)}</div>`;
    renderNav();
    await render();
  } catch (e) {
    showLogin();
  }
}
$('#login-form').addEventListener('submit', async e => {
  e.preventDefault();
  const btn = e.target.querySelector('button');
  const err = $('#login-error');
  err.classList.add('hidden');
  btn.disabled = true; btn.textContent = 'Signing in…';
  try {
    const r = await api.post('/api/login', { username: $('#u').value, password: $('#p').value });
    state.user = r.user;
    await boot();
  } catch (ex) {
    err.textContent = ex.message;
    err.classList.remove('hidden');
  } finally {
    btn.disabled = false; btn.textContent = 'Sign in';
  }
});
$('#logout').addEventListener('click', async () => {
  try { await api.post('/api/logout'); } catch { /* ignore */ }
  showLogin();
});

/* ---------------- navigation ---------------- */
const NAV = [
  { group: 'Overview' },
  { id: 'dashboard', label: 'Dashboard', ico: '◧', perm: 'read' },
  { group: 'Health & Habits' },
  { id: 'tracker-link', label: 'Sleep & Habit Tracker', ico: '🌙', external: '/tracker.html' },
  { group: 'Billing' },
  { id: 'students', label: 'Students', ico: '👤', perm: 'read' },
  { id: 'invoices', label: 'Invoices', ico: '📄', perm: 'read' },
  { id: 'payments', label: 'Payments', ico: '💵', perm: 'read' },
  { id: 'scholarships', label: 'Scholarships', ico: '🎓', perm: 'read' },
  { group: 'Finance' },
  { id: 'fees', label: 'Fee Structure', ico: '🏷', perm: 'read' },
  { id: 'funds', label: 'Funds & Expenses', ico: '🏦', perm: 'read' },
  { id: 'reports', label: 'Reports', ico: '📊', perm: 'read' },
  { group: 'Administration' },
  { id: 'terms', label: 'Terms & Classes', ico: '📅', perm: 'read' },
  { id: 'users', label: 'Users', ico: '🔑', perm: 'admin' },
  { id: 'audit', label: 'Audit Log', ico: '📜', perm: 'admin' },
  { id: 'system', label: 'System', ico: '⚙', perm: 'admin' },
];

function renderNav() {
  $('#nav').innerHTML = NAV.map(item => {
    if (item.group) return `<div class="group">${item.group}</div>`;
    if (item.external) return `<a href="${item.external}" target="_blank"><span class="ico">${item.ico}</span><span class="txt">${item.label} ↗</span></a>`;
    if (item.perm && !can(item.perm)) return '';
    return `<a data-route="${item.id}" class="${state.route === item.id ? 'active' : ''}"><span class="ico">${item.ico}</span><span class="txt">${item.label}</span></a>`;
  }).join('');
  $$('#nav a[data-route]').forEach(a => a.addEventListener('click', () => go(a.dataset.route)));
}

export function go(route) {
  state.route = route;
  renderNav();
  render();
  window.scrollTo(0, 0);
}

/* ---------------- router ---------------- */
const VIEWS = {};
export function view(name, fn) { VIEWS[name] = fn; }

let renderToken = 0;
export async function render() {
  const fn = VIEWS[state.route];
  const host = $('#view');
  if (!fn) { host.innerHTML = '<div class="empty">Page not found.</div>'; return; }
  const token = ++renderToken;
  host.innerHTML = '<div class="empty">Loading…</div>';
  try {
    const html = await fn();
    if (token !== renderToken) return; // a newer navigation won
    host.innerHTML = html;
  } catch (e) {
    if (token !== renderToken) return;
    host.innerHTML = `<div class="card"><div class="bd"><div class="warnbox">${esc(e.message)}</div></div></div>`;
  }
}

export const refresh = render;

/* ================================================================
   Shared view utilities
   ================================================================ */
const loadingCard = '<div class="empty">Loading…</div>';
function pageHead(title, sub, actions = '') {
  return `<div class="toprow"><div><h1>${esc(title)}</h1><div class="sub">${sub || ''}</div></div>
    <div class="top-actions">${actions}</div></div>`;
}
function pill(status) { return `<span class="pill ${esc(status)}">${esc(status)}</span>`; }
function defer(fn) { setTimeout(fn, 0); }
export function csvLink(what) { return `/api/export/${what}`; }

/* modal form scaffolding: returns {body, footer} and wires submit */
function buildForm({ title, wide, fields, submitLabel = 'Save', onSubmit, note = '' }) {
  let overlay;
  const body = `${note ? `<div class="note" style="margin-bottom:14px">${note}</div>` : ''}
    <form id="modal-form">${fields}</form>`;
  const footer = `<button class="btn ghost" data-close>Cancel</button><button class="btn" data-submit>${esc(submitLabel)}</button>`;
  overlay = openModal({ title, body, footer, wide });
  const form = $('#modal-form', overlay);
  const submit = async (e) => {
    if (e) e.preventDefault();
    const btn = overlay.querySelector('[data-submit]');
    btn.disabled = true;
    try {
      await onSubmit(formValues(form), form);
      closeModal();
      await refresh();
    } catch (err) {
      fail(err);
    } finally {
      btn.disabled = false;
    }
  };
  form.addEventListener('submit', submit);
  overlay.querySelector('[data-submit]').addEventListener('click', submit);
  return { overlay, form, submit };
}

/* small inline confirm prompt */
function confirmModal(title, message, label = 'Confirm', danger = false) {
  return new Promise(resolve => {
    let settled = false;
    const done = v => { if (!settled) { settled = true; resolve(v); } };
    const ov = openModal({
      title,
      body: `<p style="font-size:.9rem;line-height:1.6">${message}</p>`,
      footer: `<button class="btn ghost" data-close>Cancel</button><button class="btn ${danger ? 'danger' : ''}" data-ok>${esc(label)}</button>`,
    });
    ov.querySelector('[data-ok]').addEventListener('click', () => { closeModal(); done(true); });
    ov.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => done(false), { once: true }));
    ov.addEventListener('mousedown', e => { if (e.target === ov) { closeModal(); done(false); } });
  });
}

function promptValue(title, label, placeholder = '') {
  return new Promise(resolve => {
    let settled = false;
    const done = v => { if (!settled) { settled = true; resolve(v); } };
    let ov;
    ov = openModal({
      title,
      body: `<div class="field"><label>${esc(label)}</label><input name="v" placeholder="${esc(placeholder)}"></div>`,
      footer: `<button class="btn ghost" data-close>Cancel</button><button class="btn" data-ok>Continue</button>`,
    });
    const input = ov.querySelector('input');
    setTimeout(() => input.focus(), 30);
    const ok = () => { const v = input.value.trim(); closeModal(); done(v); };
    ov.querySelector('[data-ok]').addEventListener('click', ok);
    input.addEventListener('keydown', e => { if (e.key === 'Enter') ok(); });
    ov.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => { closeModal(); done(''); }, { once: true }));
    ov.addEventListener('mousedown', e => { if (e.target === ov) { closeModal(); done(''); } });
  });
}

function printNode(html, title = 'Document') {
  const w = window.open('', '_blank', 'width=820,height=900');
  if (!w) { toast('Allow pop-ups to print documents', 'err'); return; }
  const css = `<style>
    body{font-family:'Segoe UI',Arial,sans-serif;color:#0f1c3f;padding:30px;font-size:14px}
    .doc .d-head{display:flex;justify-content:space-between;border-bottom:2px solid #0b1530;padding-bottom:12px;margin-bottom:14px}
    .doc .who{font-weight:700;font-size:17px}.doc .meta{text-align:right;font-size:12px;color:#6b7794}.doc .meta strong{display:block;font-size:19px;color:#0f1c3f}
    .doc .d-info{display:flex;justify-content:space-between;font-size:13px;margin-bottom:14px;gap:20px}
    table{width:100%;border-collapse:collapse}th{text-align:left;border-bottom:1.5px solid #e3e7f0;padding:8px 6px;font-size:11px;text-transform:uppercase;color:#6b7794}
    td{padding:8px 6px;border-bottom:1px solid #f0f2f8}.num{text-align:right}
    .totals{margin-left:auto;width:280px;margin-top:12px}.totals div{display:flex;justify-content:space-between;padding:5px 0}
    .totals .grand{border-top:2px solid #0b1530;font-weight:700;margin-top:4px;padding-top:9px}
    .foot-note{margin-top:22px;font-size:11px;color:#6b7794;border-top:1px dashed #e3e7f0;padding-top:10px}
    .stamp{display:inline-block;border:2px solid #0a9d5c;color:#0a9d5c;padding:3px 12px;border-radius:6px;font-weight:800;letter-spacing:.1em;transform:rotate(-6deg)}
    @page{margin:14mm}
  </style>`;
  w.document.write(`<html><head><title>${esc(title)}</title>${css}</head><body>${html}</body></html>`);
  w.document.close();
  setTimeout(() => { w.focus(); w.print(); }, 250);
}

/* ================================================================
   DASHBOARD
   ================================================================ */
view('dashboard', async () => {
  const [d, trend, funds] = await Promise.all([api.get('/api/dashboard'), api.get('/api/trend?months=6'), api.get('/api/funds')]);
  const m = d.metrics;
  const agingMax = Math.max(1, ...Object.values(d.aging));

  const chart = (() => {
    const w = 560, h = 190, pad = 28;
    // compress the scale so months with smaller figures remain legible next to a peak month
    const peak = Math.max(1, ...trend.map(t => Math.max(t.invoiced, t.collected)));
    const scale = v => v <= 0 ? 0 : Math.pow(v / peak, 0.5) * (h - pad * 2);
    const bw = (w - pad * 2) / trend.length;
    const grid = [0.25, 0.5, 0.75, 1].map(f => `<line x1="${pad}" y1="${h - pad - f * (h - pad * 2)}" x2="${w - pad}" y2="${h - pad - f * (h - pad * 2)}" stroke="#f1f4fa"></line>`).join('');
    const bars = trend.map((t, i) => {
      const x = pad + i * bw;
      const ih = scale(t.invoiced);
      const ch = scale(t.collected);
      return `<rect x="${x + 6}" y="${h - pad - ih}" width="${bw / 2 - 8}" height="${ih}" rx="3" fill="#c9d7ff"></rect>
        <rect x="${x + bw / 2}" y="${h - pad - ch}" width="${bw / 2 - 8}" height="${ch}" rx="3" fill="#3b74ff"></rect>
        <text x="${x + bw / 2}" y="${h - pad - Math.max(ih, ch) - 5}" font-size="9" fill="#8b96ad" text-anchor="middle">${t.collected ? '$' + Math.round(t.collected / 1000) + 'k' : ''}</text>
        <text x="${x + bw / 2}" y="${h - 8}" font-size="10" fill="#8b96ad" text-anchor="middle">${esc(t.month.slice(5))}/${esc(t.month.slice(2, 4))}</text>`;
    }).join('');
    return `<div class="chart"><svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid meet">
      ${grid}<line x1="${pad}" y1="${h - pad}" x2="${w - pad}" y2="${h - pad}" stroke="#d9dfec"></line>${bars}</svg>
      <div class="legend"><span><i style="background:#c9d7ff"></i>Billed</span><span><i style="background:#3b74ff"></i>Collected</span><span class="muted" style="margin-left:auto">Non-linear scale</span></div></div>`;
  })();

  return `
  ${pageHead(`Welcome${state.user.name && !/^system/i.test(state.user.name) ? ', ' + state.user.name.split(' ')[0] : ''}`, `${esc(d.school.name)} · Active term <strong>${esc(d.term ? d.term.name : '— none —')}</strong> · ${esc(days())}`, `
    ${can('money') ? '<button class="btn" onclick="window.__billing.quickPay()">＋ Record Payment</button>' : ''}
    <button class="btn ghost" onclick="window.__billing.go('reports')">Open reports</button>`)}
  <div class="kpis">
    <div class="kpi navy"><span class="bar"></span><div class="label">Active students</div><div class="value">${num(m.students)}</div><div class="foot">${num(m.defaulters)} with an outstanding balance</div></div>
    <div class="kpi"><span class="bar"></span><div class="label">Total billed</div><div class="value">${money(m.invoiced)}</div><div class="foot">Outstanding ${money(m.outstanding)}</div></div>
    <div class="kpi green"><span class="bar"></span><div class="label">Collected</div><div class="value pos">${money(m.collected)}</div><div class="foot">${pct(m.collectionRate)} collection rate</div></div>
    <div class="kpi amber"><span class="bar"></span><div class="label">Collected today</div><div class="value">${money(m.todayCollected)}</div><div class="foot">${num(m.todayPayments)} payment(s)</div></div>
  </div>

  <div class="grid-2">
    <div class="stack">
      <div class="card"><div class="hd"><h3>Billed vs collected — last 6 months</h3></div><div class="bd">${chart}</div></div>
      <div class="card"><div class="hd"><h3>Receivables aging</h3><span class="muted small">Outstanding installments by days past due</span></div>
        <div class="bd"><div class="aging">
          ${[['Current', d.aging.current, 'Current'], ['1–30 days', d.aging.d30, '1–30'], ['31–60 days', d.aging.d60, '31–60'], ['60+ days', d.aging.d90, '60+']].map(([label, v]) =>
            `<div class="aging-row"><span>${label}</span><div class="bar"><span style="width:${(v / agingMax) * 100}%"></span></div><span class="num mono">${money(v)}</span></div>`).join('')}
        </div></div></div>
      <div class="card"><div class="hd"><h3>Fund performance</h3><span class="muted small">Cash received per fund</span></div>
        <div class="bd flush"><table class="tbl"><thead><tr><th>Fund</th><th class="num">Collected</th><th class="num">Expenses</th><th class="num">Balance</th></tr></thead><tbody>
          ${funds.map(f => `<tr><td><strong>${esc(f.name)}</strong> <span class="muted small">${esc(f.code)}</span></td>
            <td class="num pos">${money(f.received)}</td><td class="num">${money(f.expenses)}</td>
            <td class="num ${f.balance < 0 ? 'neg' : ''}">${money(f.balance)}</td></tr>`).join('')}
        </tbody></table></div></div>
    </div>
    <div class="stack">
      <div class="card"><div class="hd"><h3>Top balances</h3></div>
        <div class="bd flush"><table class="tbl"><thead><tr><th>Student</th><th>Class</th><th class="num">Balance</th></tr></thead><tbody>
          ${d.topDebtors.map(s => `<tr><td><a class="link" data-student="${s.adm}">${esc(s.name)}</a><div class="muted small">${esc(s.adm)}</div></td>
            <td>${esc(s.class_name)}</td><td class="num neg">${money(s.balance)}</td></tr>`).join('') || '<tr><td colspan="3" class="empty">No outstanding balances 🎉</td></tr>'}
        </tbody></table></div></div>
      <div class="card"><div class="hd"><h3>Recent payments</h3></div>
        <div class="bd flush"><table class="tbl"><thead><tr><th>Receipt</th><th>Student</th><th class="num">Amount</th></tr></thead><tbody>
          ${d.recentPayments.map(p => `<tr><td class="mono small">${esc(p.receipt)}</td><td>${esc(p.student_name)}${p.reversed ? ' <span class="pill cancelled">reversed</span>' : ''}<div class="muted small">${esc(p.paid_on)} · ${esc(p.method)}</div></td>
            <td class="num">${money(p.amount)}</td></tr>`).join('') || '<tr><td colspan="3" class="empty">No payments yet</td></tr>'}
        </tbody></table></div></div>
      <div class="card"><div class="hd"><h3>Scholarships</h3></div><div class="bd">
        <div class="kpis" style="grid-template-columns:1fr 1fr;margin:0">
          <div><div class="label muted small">Active awards</div><div style="font-size:1.4rem;font-weight:700">${num(d.scholarships.count)}</div></div>
          <div><div class="label muted small">Total value</div><div style="font-size:1.4rem;font-weight:700">${money(d.scholarships.awarded)}</div></div>
        </div></div></div>
    </div>
  </div>`;
});
function days() { return new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' }); }

/* ================================================================
   STUDENTS
   ================================================================ */
let studentFilter = { q: '', status: 'active', classId: '' };
view('students', async () => {
  const rows = await api.get('/api/students');
  const classes = state.boot.classes;
  const filtered = rows.filter(s =>
    (!studentFilter.status || s.status === studentFilter.status) &&
    (!studentFilter.classId || String(s.class_id) === String(studentFilter.classId)) &&
    (!studentFilter.q || s.name.toLowerCase().includes(studentFilter.q.toLowerCase()) || s.adm.includes(studentFilter.q)));
  defer(() => {
    $('#s-q').addEventListener('input', e => { studentFilter.q = e.target.value; refresh(); });
    $('#s-status').addEventListener('change', e => { studentFilter.status = e.target.value; refresh(); });
    $('#s-cls').addEventListener('change', e => { studentFilter.classId = e.target.value; refresh(); });
    $('#s-q').value = studentFilter.q;
    $$('[data-student]').forEach(a => a.addEventListener('click', () => openStudent(+a.dataset.student)));
  });
  return `
  ${pageHead('Students', `${num(rows.filter(r => r.status === 'active').length)} active · ${num(rows.length)} total`, `
    ${can('write') ? '<button class="btn" id="add-student">＋ Enroll student</button>' : ''}
    <a class="btn ghost" href="${csvLink('students')}">⤓ Export CSV</a>`)}
  <div class="toolbar">
    <input id="s-q" class="search" placeholder="Search name or admission no…">
    <select id="s-status"><option value="active" ${studentFilter.status === 'active' ? 'selected' : ''}>Active</option><option value="archived" ${studentFilter.status === 'archived' ? 'selected' : ''}>Archived</option><option value="">All</option></select>
    <select id="s-cls"><option value="">All classes</option>${classes.map(c => `<option value="${c.id}" ${String(studentFilter.classId) === String(c.id) ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
  </div>
  <div class="card"><div class="bd flush"><div class="table-scroll"><table class="tbl">
    <thead><tr><th>Admission</th><th>Student</th><th>Class</th><th>Guardian</th><th>Status</th><th class="num">Balance</th><th></th></tr></thead><tbody>
    ${filtered.map(s => `<tr>
      <td class="mono">${esc(s.adm)}</td>
      <td><a class="link" data-student="${s.id}">${esc(s.name)}</a></td>
      <td>${esc(s.class_name)}</td>
      <td class="muted small">${esc(s.gender || '')} ${esc(s.enrolled_on)}</td>
      <td>${s.status === 'active' ? '<span class="pill paid">active</span>' : '<span class="pill cancelled">archived</span>'}</td>
      <td class="num ${s.balance > 0 ? 'neg' : ''}">${money(s.balance)}</td>
      <td class="num"><button class="btn sm ghost" data-student="${s.id}">Statement</button></td>
    </tr>`).join('') || '<tr><td colspan="7" class="empty">No students match the filters.</td></tr>'}
  </tbody></table></div></div></div>`;
});

defer(() => {
  document.addEventListener('click', e => {
    if (e.target.id === 'add-student') enrollStudent();
  });
});

function enrollStudent() {
  const classes = state.boot.classes.map(c => ({ value: c.id, label: c.name }));
  const f = `
    <div class="row">
      ${field('Full name', 'name', { required: true, placeholder: 'e.g. Amina Okafor' })}
      ${field('Class', 'classId', { options: classes, required: true })}
    </div>
    <div class="row">
      ${field('Admission no.', 'adm', { placeholder: 'auto if blank' })}
      ${field('Gender', 'gender', { options: [{ value: '', label: '—' }, { value: 'F', label: 'Female' }, { value: 'M', label: 'Male' }, { value: 'O', label: 'Other' }] })}
    </div>
    ${field('Address', 'address')}
    <div class="divider"></div>
    <div class="row">
      ${field('Guardian name', 'guardianName', { placeholder: 'Parent / guardian' })}
      ${field('Guardian phone', 'guardianPhone')}
    </div>
    ${field('Balance carried forward (optional)', 'prevBalance', { type: 'number', min: '0', placeholder: '0.00' })}
  `;
  buildForm({
    title: 'Enroll student', fields: f, wide: true, note: 'An admission number is assigned automatically when left blank. A carried-forward balance is posted to the ledger as an opening entry.',
    onSubmit: async v => { await api.post('/api/students', v); toast('Student enrolled', 'ok'); },
  });
}

/* student profile drawer with statement, invoices, scholarships, guardians */
async function openStudent(id) {
  const d = await api.get(`/api/students/${id}`);
  const s = d.student;
  const bal = d.ledger.reduce((a, l) => a + l.debit - l.credit, 0);
  const charges = d.ledger.reduce((a, l) => a + l.debit, 0);
  const paid = d.ledger.reduce((a, l) => a + l.credit, 0);
  const html = `
    <div class="ledger-summary" style="margin-bottom:14px">
      <span>Charges <b>${money(charges)}</b></span>
      <span>Payments <b class="pos">${money(paid)}</b></span>
      <span>Balance <b class="${bal > 0 ? 'neg' : ''}">${money(bal)}</b></span>
      <span>${s.status === 'active' ? '<span class="pill paid">active</span>' : '<span class="pill cancelled">archived</span>'}</span>
    </div>
    <div class="subtabs">
      <button class="on" data-stab="stmt">Statement</button>
      <button data-stab="inv">Invoices (${d.invoices.length})</button>
      <button data-stab="sch">Scholarships (${d.scholarships.length})</button>
      <button data-stab="gd">Guardians (${d.guardians.length})</button>
    </div>
    <div data-spane="stmt">
      <table class="tbl"><thead><tr><th>Date</th><th>Description</th><th class="num">Charge</th><th class="num">Payment</th></tr></thead><tbody>
        ${d.ledger.map(l => `<tr><td class="mono small">${esc(dt(l.posted_at))}</td><td>${esc(l.description)} <span class="pill tag">${esc(l.type)}</span></td>
          <td class="num">${l.debit ? money(l.debit) : ''}</td><td class="num pos">${l.credit ? money(l.credit) : ''}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">No ledger entries yet.</td></tr>'}
      </tbody></table>
    </div>
    <div data-spane="inv" class="hidden">
      <table class="tbl"><thead><tr><th>Invoice</th><th>Status</th><th class="num">Total</th><th class="num">Balance</th><th></th></tr></thead><tbody>
        ${d.invoices.map(i => `<tr><td class="mono">${esc(i.number)}</td><td>${pill(i.status)}</td><td class="num">${money(i.total)}</td><td class="num">${money(i.balance)}</td>
          <td class="num"><button class="btn sm ghost" data-open-inv="${i.id}">View</button></td></tr>`).join('') || '<tr><td colspan="5" class="empty">None</td></tr>'}
      </tbody></table>
    </div>
    <div data-spane="sch" class="hidden">
      <table class="tbl"><thead><tr><th>Award</th><th>Applies to</th><th>Reason</th><th></th></tr></thead><tbody>
        ${d.scholarships.map(x => `<tr><td><strong>${x.type === 'percent' ? x.value + '%' : money(x.value)}</strong></td>
          <td>${esc(x.item_name || 'All items')}</td><td class="muted small">${esc(x.reason || '')}</td>
          <td class="num">${can('money') ? `<button class="btn sm danger" data-del-sch="${x.id}">Remove</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">No scholarships</td></tr>'}
      </tbody></table>
    </div>
    <div data-spane="gd" class="hidden">
      <table class="tbl"><thead><tr><th>Name</th><th>Relation</th><th>Phone</th><th></th></tr></thead><tbody>
        ${d.guardians.map(g => `<tr><td>${esc(g.name)} ${g.is_primary ? '<span class="pill tag">primary</span>' : ''}</td><td>${esc(g.relation)}</td><td>${esc(g.phone)}</td>
          <td class="num">${can('write') ? `<button class="btn sm danger" data-del-gd="${g.id}">Remove</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">No guardians recorded</td></tr>'}
      </tbody></table>
    </div>`;
  const ov = openModal({
    title: `${s.name} · ${s.adm} · ${s.class_name}`, body: html, wide: true,
    footer: `${can('write') ? '<button class="btn ghost" data-act="edit">Edit details</button><button class="btn ghost" data-act="guardian">Add guardian</button>' : ''}
      <a class="btn ghost" href="/api/export/statement/${s.id}">⤓ CSV</a>
      <button class="btn" data-act="print">🖨 Print statement</button>`,
  });
  const pane = k => ov.querySelector(`[data-spane="${k}"]`);
  ov.querySelectorAll('[data-stab]').forEach(b => b.addEventListener('click', () => {
    ov.querySelectorAll('[data-stab]').forEach(x => x.classList.toggle('on', x === b));
    ['stmt', 'inv', 'sch', 'gd'].forEach(k => pane(k).classList.toggle('hidden', k !== b.dataset.stab));
  }));
  ov.querySelectorAll('[data-open-inv]').forEach(b => b.addEventListener('click', () => { closeModal(); openInvoice(+b.dataset.openInv); }));
  ov.querySelectorAll('[data-del-sch]').forEach(b => b.addEventListener('click', async () => {
    if (!(await confirmModal('Remove scholarship', 'Stop applying this award to future invoices?', 'Remove', true))) return;
    try { await api.del(`/api/scholarships/${b.dataset.delSch}`); toast('Scholarship removed', 'ok'); closeModal(); openStudent(id); } catch (e) { fail(e); }
  }));
  ov.querySelectorAll('[data-del-gd]').forEach(b => b.addEventListener('click', async () => {
    if (!(await confirmModal('Remove guardian', 'Remove this guardian contact?', 'Remove', true))) return;
    try { await api.del(`/api/guardians/${b.dataset.delGd}`); closeModal(); openStudent(id); } catch (e) { fail(e); }
  }));
  const act = ov.querySelector('[data-act="edit"]');
  if (act) act.addEventListener('click', () => {
    closeModal();
    const classes = state.boot.classes.map(c => ({ value: c.id, label: c.name }));
    buildForm({
      title: `Edit ${s.name}`,
      fields: `<div class="row">${field('Full name', 'name', { value: s.name, required: true })}${field('Class', 'classId', { options: classes, value: s.class_id })}</div>
        <div class="row">${field('Admission no.', 'adm', { value: s.adm })}${field('Gender', 'gender', { options: [{ value: '', label: '—' }, { value: 'F', label: 'Female' }, { value: 'M', label: 'Male' }], value: s.gender })}</div>
        ${field('Address', 'address', { value: s.address })}`,
      onSubmit: async v => { await api.put(`/api/students/${s.id}`, v); toast('Student updated', 'ok'); },
    });
  });
  const gb = ov.querySelector('[data-act="guardian"]');
  if (gb) gb.addEventListener('click', () => {
    closeModal();
    buildForm({
      title: 'Add guardian',
      fields: `<div class="row">${field('Name', 'name', { required: true })}${field('Relation', 'relation', { value: 'Guardian' })}</div>
        ${field('Phone', 'phone')}${field('Email', 'email', { type: 'email' })}`,
      onSubmit: async v => { await api.post(`/api/students/${s.id}/guardians`, v); toast('Guardian added', 'ok'); },
    });
  });
  ov.querySelector('[data-act="print"]').addEventListener('click', () => {
    closeModal();
    printNode(statementDoc(d, s, charges, paid, bal), `Statement ${s.adm}`);
  });
}

function statementDoc(d, s, charges, paid, bal) {
  const school = state.boot.school;
  return `<div class="doc">
    <div class="d-head"><div><div class="who">${esc(school.name)}</div><div style="font-size:12px;color:#6b7794">${esc(school.address)}<br>${esc(school.phone)}</div></div>
      <div class="meta"><strong>STATEMENT OF ACCOUNT</strong>${esc(days())}</div></div>
    <div class="d-info">
      <div><strong>${esc(s.name)}</strong><br>Admission ${esc(s.adm)}<br>${esc(s.class_name)}</div>
      <div style="text-align:right">Charges <strong>${money(charges)}</strong><br>Payments <strong>${money(paid)}</strong><br>Balance due <strong>${money(bal)}</strong></div>
    </div>
    <table><thead><tr><th>Date</th><th>Description</th><th class="num">Charge</th><th class="num">Payment</th><th class="num">Running</th></tr></thead><tbody>
      ${(() => { let run = 0; return [...d.ledger].reverse().map(l => { run += l.debit - l.credit; return `<tr><td>${esc(dt(l.posted_at))}</td><td>${esc(l.description)}</td><td class="num">${l.debit ? money(l.debit) : ''}</td><td class="num">${l.credit ? money(l.credit) : ''}</td><td class="num">${money(run)}</td></tr>`; }).join(''); })()}
    </tbody></table>
    <div class="foot-note">This statement reflects all charges and payments posted to the account up to ${esc(days())}.</div>
  </div>`;
}

/* ================================================================
   INVOICES
   ================================================================ */
let invoiceFilter = { status: '', term: '', q: '' };
view('invoices', async () => {
  const [all, accounts] = await Promise.all([api.get('/api/invoices'), api.get('/api/accounts')]);
  state.cache.invoices = all; state.cache.accounts = accounts;
  const terms = state.boot.terms;
  const rows = all.filter(i =>
    (!invoiceFilter.status || i.status === invoiceFilter.status) &&
    (!invoiceFilter.term || String(i.term_id) === String(invoiceFilter.term)) &&
    (!invoiceFilter.q || i.number.toLowerCase().includes(invoiceFilter.q.toLowerCase()) || i.student_name.toLowerCase().includes(invoiceFilter.q.toLowerCase())));

  defer(() => {
    $('#i-q').value = invoiceFilter.q;
    $('#i-q').addEventListener('input', e => { invoiceFilter.q = e.target.value; refresh(); });
    $('#i-status').addEventListener('change', e => { invoiceFilter.status = e.target.value; refresh(); });
    $('#i-term').addEventListener('change', e => { invoiceFilter.term = e.target.value; refresh(); });
    $('#btn-generate').addEventListener('click', openGenerateInvoices);
    $$('[data-open-inv]').forEach(b => b.addEventListener('click', () => openInvoice(+b.dataset.openInv)));
  });

  const totals = all.reduce((a, i) => { a.total += i.total; a.paid += i.paid; return a; }, { total: 0, paid: 0 });
  const counts = all.reduce((a, i) => ((a[i.status] = (a[i.status] || 0) + 1), a), {});

  return `
  ${pageHead('Invoices', `${num(all.length)} invoices · ${money(totals.total)} billed · ${money(totals.total - totals.paid)} outstanding`, `
    ${can('money') ? '<button class="btn" id="btn-generate">⚡ Generate invoices</button>' : ''}
    <a class="btn ghost" href="${csvLink('invoices')}">⤓ Export CSV</a>`)}
  <div class="toolbar">
    <input id="i-q" class="search" placeholder="Search invoice or student…">
    <select id="i-status"><option value="">All statuses</option>
      ${['unpaid', 'partial', 'overdue', 'paid', 'cancelled'].map(s => `<option value="${s}" ${invoiceFilter.status === s ? 'selected' : ''}>${s} (${counts[s] || 0})</option>`).join('')}</select>
    <select id="i-term"><option value="">All terms</option>${terms.map(t => `<option value="${t.id}" ${String(invoiceFilter.term) === String(t.id) ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>
  </div>
  <div class="card"><div class="bd flush"><div class="table-scroll"><table class="tbl">
    <thead><tr><th>Invoice</th><th>Student</th><th>Class</th><th>Term</th><th class="num">Total</th><th class="num">Paid</th><th class="num">Balance</th><th>Status</th><th></th></tr></thead><tbody>
    ${rows.map(i => `<tr>
      <td class="mono">${esc(i.number)}<div class="muted small">${esc(dt(i.created_at))}</div></td>
      <td><a class="link" data-view-student="${i.student_id}">${esc(i.student_name)}</a><div class="muted small">${esc(i.adm)}</div></td>
      <td>${esc(i.class_name)}</td><td>${esc((terms.find(t => t.id === i.term_id) || {}).name || '')}</td>
      <td class="num">${money(i.total)}</td><td class="num pos">${money(i.paid)}</td><td class="num ${i.balance > 0 ? 'neg' : ''}">${money(i.balance)}</td>
      <td>${pill(i.status)}</td>
      <td class="num"><button class="btn sm ghost" data-open-inv="${i.id}">Open</button></td>
    </tr>`).join('') || '<tr><td colspan="9" class="empty">No invoices found.</td></tr>'}
  </tbody></table></div></div></div>`;
});

defer(() => {
  document.addEventListener('click', e => {
    const t = e.target.closest('[data-view-student]');
    if (t) openStudent(+t.dataset.viewStudent);
  });
});

function openGenerateInvoices() {
  const classes = state.boot.classes.map(c => ({ value: c.id, label: c.name }));
  const terms = state.boot.terms.map(t => ({ value: t.id, label: t.name + (t.closed ? ' (closed)' : '') }));
  const activeTerm = state.boot.activeTerm ? state.boot.activeTerm.id : (terms[0] && terms[0].value);
  buildForm({
    title: 'Generate invoices', wide: true, submitLabel: 'Generate',
    note: 'One invoice per active student in the class, built from the term fee schedule. Individual tuition tiers and scholarships are applied automatically; students already invoiced for the term are skipped.',
    fields: `<div class="row">${field('Class', 'classId', { options: classes, required: true })}${field('Term', 'termId', { options: terms, value: activeTerm })}</div>
      <div id="preview" class="note" style="background:#f4f7ff">Select a class to preview the fee breakdown…</div>`,
    onSubmit: async v => {
      const r = await api.post('/api/invoices/generate', { classId: Number(v.classId), termId: Number(v.termId) });
      toast(`${r.created} invoice(s) generated${r.skipped.length ? `, ${r.skipped.length} skipped` : ''}`, 'ok');
      if (r.skipped.length) setTimeout(() => openModal({ title: 'Skipped students', body: `<table class="tbl"><thead><tr><th>Adm</th><th>Name</th><th>Reason</th></tr></thead><tbody>${r.skipped.map(s => `<tr><td class="mono">${esc(s.adm)}</td><td>${esc(s.name)}</td><td>${esc(s.reason)}</td></tr>`).join('')}</tbody></table>`, footer: '<button class="btn" data-close>Close</button>' }), 400);
    },
  });
}

async function openInvoice(id) {
  const inv = await api.get(`/api/invoices/${id}`);
  const accounts = state.cache.accounts || await api.get('/api/accounts');
  const ov = openModal({
    title: `Invoice ${inv.number}`, wide: true,
    body: invoiceDoc(inv),
    footer: `
      ${can('money') && (inv.status === 'unpaid' || inv.status === 'partial' || inv.status === 'overdue') ? '<button class="btn success" data-pay>＋ Record payment</button>' : ''}
      ${can('money') && inv.status !== 'cancelled' && inv.paid === 0 ? '<button class="btn ghost" data-cancel>Cancel invoice</button>' : ''}
      ${can('money') && inv.status !== 'cancelled' ? '<button class="btn ghost" data-adjust>Add adjustment</button>' : ''}
      <button class="btn dark" data-print>🖨 Print</button>`,
  });
  const pay = ov.querySelector('[data-pay]');
  if (pay) pay.addEventListener('click', () => { closeModal(); openPaymentModal(inv, accounts); });
  const cancel = ov.querySelector('[data-cancel]');
  if (cancel) cancel.addEventListener('click', async () => {
    const why = await promptValue('Cancel invoice', 'Reason for cancellation', 'e.g. student withdrew');
    if (why === null) return;
    try { await api.post(`/api/invoices/${id}/cancel`, { reason: why }); toast('Invoice cancelled', 'ok'); closeModal(); refresh(); } catch (e) { fail(e); }
  });
  const adj = ov.querySelector('[data-adjust]');
  if (adj) adj.addEventListener('click', () => {
    closeModal();
    buildForm({
      title: `Adjust ${inv.number}`, note: 'Post an extra charge (positive) or a discount / credit (negative) to this invoice. It is recorded in the ledger and attributed to a fund.',
      fields: `<div class="row">${field('Description', 'description', { required: true, placeholder: 'e.g. Library fine' })}${field('Amount', 'amount', { type: 'number', required: true, placeholder: '50 or -20' })}</div>
        ${field('Fund', 'fundId', { options: state.boot.funds.map(f => ({ value: f.id, label: f.name })), required: true })}`,
      submitLabel: 'Post adjustment',
      onSubmit: async v => { await api.post(`/api/invoices/${id}/adjust`, v); toast('Adjustment posted', 'ok'); },
    });
  });
  ov.querySelector('[data-print]').addEventListener('click', () => {
    const paymentsRows = inv.payments || [];
    printNode(invoiceDoc({ ...inv, payments: paymentsRows }, true), `Invoice ${inv.number}`);
  });
}

function invoiceDoc(inv, printMode = false) {
  const school = state.boot.school;
  const st = printMode ? '' : '';
  return `<div class="doc">
    <div class="d-head">
      <div><div class="who">${esc(school.name)}</div><div style="font-size:12px;color:#6b7794">${esc(school.address)}<br>${esc(school.phone)}</div></div>
      <div class="meta"><strong>INVOICE</strong>${esc(inv.number)}<br>Issued ${esc(dt(inv.created_at))}<br>${pill(inv.status)}</div>
    </div>
    <div class="d-info">
      <div><span class="muted small">BILL TO</span><br><strong>${esc(inv.student_name)}</strong><br>Admission ${esc(inv.adm)} · ${esc(inv.class_name)}${st}</div>
      <div style="text-align:right"><span class="muted small">AMOUNT DUE</span><br><strong style="font-size:1.2rem">${money(inv.balance)}</strong>${inv.status === 'paid' ? '<br><span class="stamp">PAID</span>' : ''}${inv.status === 'cancelled' ? '<br><span class="stamp void">VOID</span>' : ''}</div>
    </div>
    <table>
      <thead><tr><th>Description</th><th>Fund</th><th class="num">Amount</th></tr></thead>
      <tbody>${inv.lines.map(l => `<tr><td>${esc(l.description)}</td><td class="muted small">${esc(l.fund_code || '')}</td><td class="num">${money(l.amount)}</td></tr>`).join('')}</tbody>
    </table>
    <div class="totals">
      <div><span>Invoice total</span><span>${money(inv.total)}</span></div>
      <div><span>Paid to date</span><span>${money(inv.paid)}</span></div>
      <div class="grand"><span>Balance due</span><span>${money(inv.balance)}</span></div>
    </div>
    ${inv.installments && inv.installments.length ? `<div style="margin-top:16px"><table><thead><tr><th>Installment due</th><th>Period</th><th class="num">Amount</th></tr></thead><tbody>
      ${inv.installments.map(i => `<tr><td>${esc(i.due_date)}</td><td>${esc(i.label)}</td><td class="num">${money(i.amount)}</td></tr>`).join('')}</tbody></table></div>` : ''}
    ${inv.payments && inv.payments.length ? `<div style="margin-top:16px"><table><thead><tr><th>Receipt</th><th>Date</th><th>Method</th><th class="num">Amount</th></tr></thead><tbody>
      ${inv.payments.map(p => `<tr><td class="mono small">${esc(p.receipt)}${p.reversed ? ' <em>(reversed)</em>' : ''}</td><td>${esc(p.paid_on)}</td><td>${esc(p.method)}</td><td class="num">${money(p.amount)}</td></tr>`).join('')}</tbody></table></div>` : ''}
    ${inv.status === 'cancelled' ? `<div class="warnbox" style="margin-top:14px">Cancelled${inv.cancelled_reason ? ': ' + esc(inv.cancelled_reason) : ''}</div>` : ''}
    <div class="foot-note">Payment due by the installment dates above. Late installments mark this invoice overdue. Thank you for your prompt payment.</div>
  </div>`;
}

/* ================================================================
   PAYMENTS
   ================================================================ */
let payRange = { from: monthStart(), to: todayISO() };
view('payments', async () => {
  const [rows, accounts] = await Promise.all([
    api.get(`/api/payments?from=${payRange.from}&to=${payRange.to}`),
    api.get('/api/accounts'),
  ]);
  state.cache.accounts = accounts;
  defer(() => {
    $('#p-from').value = payRange.from; $('#p-to').value = payRange.to;
    const reload = () => { payRange.from = $('#p-from').value; payRange.to = $('#p-to').value; refresh(); };
    $('#p-from').addEventListener('change', reload);
    $('#p-to').addEventListener('change', reload);
    $('#btn-quick-pay').addEventListener('click', () => openPaymentModal(null, accounts));
    $$('[data-receipt]').forEach(b => b.addEventListener('click', () => openReceipt(+b.dataset.receipt)));
    $$('[data-reverse]').forEach(b => b.addEventListener('click', () => reversePayment(+b.dataset.reverse)));
  });
  const total = rows.filter(r => !r.reversed).reduce((a, r) => a + r.amount, 0);

  return `
  ${pageHead('Payments', `${money(total)} collected from ${num(rows.filter(r => !r.reversed).length)} receipts`, `
    ${can('money') ? '<button class="btn" id="btn-quick-pay">＋ Record payment</button>' : ''}
    <a class="btn ghost" href="${csvLink('payments')}">⤓ Export CSV</a>`)}
  <div class="toolbar">
    <label class="small muted" style="align-self:center">From</label><input type="date" id="p-from" style="width:auto">
    <label class="small muted" style="align-self:center">To</label><input type="date" id="p-to" style="width:auto">
  </div>
  <div class="card"><div class="bd flush"><div class="table-scroll"><table class="tbl">
    <thead><tr><th>Receipt</th><th>Date</th><th>Student</th><th>Invoice</th><th>Account</th><th>Method</th><th class="num">Amount</th><th></th></tr></thead><tbody>
    ${rows.map(p => `<tr style="${p.reversed ? 'opacity:.55' : ''}">
      <td class="mono">${esc(p.receipt)}${p.reversed ? ' <span class="pill cancelled">reversed</span>' : ''}</td>
      <td class="small">${esc(p.paid_on)}</td>
      <td>${esc(p.student_name)}<div class="muted small">${esc(p.adm)}</div></td>
      <td class="mono small">${esc(p.invoice_number)}</td>
      <td class="small">${esc(p.account_name || '')}<div class="muted small">${esc(p.fund_name || '')}</div></td>
      <td class="small">${esc(p.method)}<div class="muted small">by ${esc(p.user_name || 'system')}</div></td>
      <td class="num ${p.reversed ? '' : 'pos'}">${money(p.amount)}</td>
      <td class="num nowrap"><button class="btn sm ghost" data-receipt="${p.id}">Receipt</button>
        ${can('admin') && !p.reversed ? `<button class="btn sm danger" data-reverse="${p.id}">Reverse</button>` : ''}</td>
    </tr>`).join('') || '<tr><td colspan="8" class="empty">No payments in this period.</td></tr>'}
  </tbody></table></div></div></div>`;
});

async function openPaymentModal(preselect, accounts) {
  let invoices = (state.cache.invoices || []).filter(i => i.balance > 0.004 && i.status !== 'cancelled');
  if (!invoices.length) invoices = (await api.get('/api/invoices')).filter(i => i.balance > 0.004 && i.status !== 'cancelled');
  if (!invoices.length) { toast('Every invoice is fully paid — nothing to collect.', 'ok'); return; }
  if (!accounts) accounts = await api.get('/api/accounts');
  const opts = invoices.map(i => ({ value: i.id, label: `${i.number} · ${i.student_name} (${i.class_name}) — balance ${money(i.balance)}` }));
  const funds = state.boot.funds.map(f => ({ value: f.id, label: f.name }));
  const ov = openModal({
    title: 'Record payment', wide: true,
    body: `<form id="modal-form">
      ${field('Invoice', 'invoiceId', { options: opts, value: preselect ? preselect.id : opts[0].value })}
      <div id="pay-summary" class="note" style="margin-bottom:14px"></div>
      <div class="row">${field('Amount', 'amount', { type: 'number', required: true })}${field('Method', 'method', { options: ['Cash', 'Bank Transfer', 'Mobile Money', 'Cheque', 'Card'].map(m => ({ value: m, label: m })) })}</div>
      <div class="row">${field('Receiving account', 'accountId', { options: accounts.map(a => ({ value: a.id, label: `${a.name} (${a.kind})` })) })}${field('Credit fund', 'fundId', { options: funds })}</div>
      ${field('Reference (optional)', 'reference', { placeholder: 'Bank slip / cheque no.' })}
    </form>`,
    footer: '<button class="btn ghost" data-close>Cancel</button><button class="btn success" data-submit>Post payment</button>',
  });
  const form = $('#modal-form', ov);
  const summary = $('#pay-summary', ov);
  const sync = () => {
    const inv = invoices.find(i => String(i.id) === String(form.invoiceId.value));
    if (!inv) return;
    summary.innerHTML = `<strong>${esc(inv.student_name)}</strong> · ${esc(inv.class_name)} · ${esc(inv.number)}<br>
      Invoice total ${money(inv.total)} · already paid ${money(inv.paid)} · <strong>balance due ${money(inv.balance)}</strong>`;
    form.amount.value = inv.balance.toFixed(2);
    const firstFund = inv.lines && inv.lines[0] ? inv.lines[0].fund_id : null;
    if (firstFund) form.fundId.value = firstFund;
  };
  form.invoiceId.addEventListener('change', sync);
  sync();
  const submit = async (e) => {
    e && e.preventDefault();
    const btn = ov.querySelector('[data-submit]');
    btn.disabled = true;
    try {
      const r = await api.post('/api/payments', formValues(form));
      closeModal();
      toast(`Payment posted · receipt ${r.receipt}`, 'ok');
      await refresh();
      setTimeout(() => openReceipt(r.id), 150);
    } catch (err) { fail(err); } finally { btn.disabled = false; }
  };
  form.addEventListener('submit', submit);
  ov.querySelector('[data-submit]').addEventListener('click', submit);
}

async function openReceipt(paymentId) {
  const r = await api.get(`/api/receipts/${paymentId}`);
  const p = r.payment, inv = r.invoice, st = r.student, school = r.school;
  const html = `<div class="doc">
    <div class="d-head"><div><div class="who">${esc(school.name)}</div><div style="font-size:12px;color:#6b7794">${esc(school.address)}<br>${esc(school.phone)}</div></div>
      <div class="meta"><strong>RECEIPT</strong>${esc(p.receipt)}<br>${esc(p.paid_on)}<br>${p.reversed ? '<span class="stamp void">REVERSED</span>' : '<span class="stamp">PAID</span>'}</div></div>
    <div class="d-info">
      <div><span class="muted small">RECEIVED FROM</span><br><strong>${esc(st.name)}</strong><br>Admission ${esc(st.adm)}</div>
      <div style="text-align:right"><span class="muted small">FOR INVOICE</span><br><strong>${esc(inv.number)}</strong><br>${esc(inv.class_name)}</div>
    </div>
    <div class="totals">
      <div><span>Amount received</span><span>${money(p.amount)}</span></div>
      <div><span>Method</span><span>${esc(p.method)}</span></div>
      ${p.reference ? `<div><span>Reference</span><span>${esc(p.reference)}</span></div>` : ''}
      <div><span>Invoice balance after</span><span>${money(inv.balance)}</span></div>
      <div class="grand"><span>Received</span><span>${money(p.amount)}</span></div>
    </div>
    <div class="foot-note">${p.reversed ? `Reversed${p.reversed_reason ? ': ' + esc(p.reversed_reason) : ''}. ` : ''}Thank you. This receipt is computer generated.</div>
  </div>`;
  const ov = openModal({ title: `Receipt ${p.receipt}`, wide: true, body: html, footer: '<button class="btn ghost" data-close>Close</button><button class="btn dark" data-print>🖨 Print receipt</button>' });
  ov.querySelector('[data-print]').addEventListener('click', () => printNode(html, `Receipt ${p.receipt}`));
}

async function reversePayment(id) {
  const why = await promptValue('Reverse payment', 'Reason for reversal', 'e.g. cheque bounced');
  if (why === null) return;
  try { await api.post(`/api/payments/${id}/reverse`, { reason: why }); toast('Payment reversed', 'ok'); refresh(); } catch (e) { fail(e); }
}

/* ================================================================
   SCHOLARSHIPS
   ================================================================ */
view('scholarships', async () => {
  const [list, students] = await Promise.all([api.get('/api/scholarships'), api.get('/api/students?status=active')]);
  state.cache.students = students;
  defer(() => {
    $('#add-sch').addEventListener('click', () => addScholarship(students));
    $$('[data-del-sch]').forEach(b => b.addEventListener('click', async () => {
      if (!(await confirmModal('Remove award', 'Future invoices will no longer apply this award. Existing invoices are unchanged.', 'Remove', true))) return;
      try { await api.del(`/api/scholarships/${b.dataset.delSch}`); toast('Award removed', 'ok'); refresh(); } catch (e) { fail(e); }
    }));
    $$('[data-view-student]').forEach(a => a.addEventListener('click', () => openStudent(+a.dataset.viewStudent)));
  });
  const active = list.filter(s => s.active);
  const totalPct = active.filter(s => s.type === 'percent').length;
  const totalFixed = active.filter(s => s.type === 'fixed').reduce((a, s) => a + s.value, 0);
  return `
  ${pageHead('Scholarships & bursaries', `${num(active.length)} active awards · ${num(totalPct)} percentage-based · ${money(totalFixed)} in fixed-value awards`,
    can('money') ? '<button class="btn" id="add-sch">＋ Award scholarship</button>' : '')}
  <div class="card"><div class="bd flush"><div class="table-scroll"><table class="tbl">
    <thead><tr><th>Student</th><th>Type</th><th>Value</th><th>Applies to</th><th>Reason</th><th>Status</th><th></th></tr></thead><tbody>
    ${list.map(s => `<tr style="${s.active ? '' : 'opacity:.5'}">
      <td><a class="link" data-view-student="${s.student_id}">${esc(s.student_name)}</a><div class="muted small">${esc(s.adm)}</div></td>
      <td>${s.type === 'percent' ? 'Percentage' : 'Fixed amount'}</td>
      <td class="num">${s.type === 'percent' ? s.value + '%' : money(s.value)}</td>
      <td>${esc(s.item_name || 'All fee items')}${s.term_id ? '' : ''}</td>
      <td class="muted small">${esc(s.reason || '—')}</td>
      <td>${s.active ? '<span class="pill paid">active</span>' : '<span class="pill cancelled">inactive</span>'}</td>
      <td class="num">${s.active && can('money') ? `<button class="btn sm danger" data-del-sch="${s.id}">Remove</button>` : ''}</td>
    </tr>`).join('') || '<tr><td colspan="7" class="empty">No scholarships awarded yet.</td></tr>'}
  </tbody></table></div></div></div>
  <div class="note" style="margin-top:14px">Awards are applied when invoices are generated — tuition, levies and other items are reduced before the invoice total is posted. Removing an award does not alter invoices already issued.</div>`;
});

function addScholarship(students) {
  const items = [{ value: '', label: 'All fee items' }, ...state.boot.feeItems.map(f => ({ value: f.id, label: f.name }))];
  buildForm({
    title: 'Award scholarship', wide: true, note: 'Scholarships are applied at invoice generation time. The student must not already have an active award of the same type for the same fee item.',
    fields: `${field('Student', 'studentId', { options: [{ value: '', label: '— choose student —' }, ...students.map(s => ({ value: s.id, label: `${s.name} (${s.adm}) — ${s.class_name}` }))], required: true })}
      <div class="row">${field('Award type', 'type', { options: [{ value: 'percent', label: 'Percentage off' }, { value: 'fixed', label: 'Fixed amount off' }] })}${field('Value', 'value', { type: 'number', required: true, placeholder: 'e.g. 50 (%) or 120 ($)' })}</div>
      <div class="row">${field('Applies to', 'feeItemId', { options: items })}${field('Term', 'termId', { options: [{ value: '', label: 'Any term' }, ...state.boot.terms.map(t => ({ value: t.id, label: t.name }))] })}</div>
      ${field('Reason / note', 'reason', { placeholder: 'e.g. Merit scholarship 2026' })}`,
    submitLabel: 'Award',
    onSubmit: async v => { await api.post('/api/scholarships', v); toast('Scholarship awarded', 'ok'); },
  });
}

/* ================================================================
   FEE STRUCTURE
   ================================================================ */
view('fees', async () => {
  const [schedules, items] = await Promise.all([api.get('/api/fee-schedules'), api.get('/api/bootstrap')]);
  state.boot = items;
  const terms = state.boot.terms;
  defer(() => {
    $$('[data-edit-amount]').forEach(b => b.addEventListener('click', () => editAmount(+b.dataset.editAmount)));
    const add = $('#add-fee'); if (add) add.addEventListener('click', addFeeSchedule);
    const addItem = $('#add-item'); if (addItem) addItem.addEventListener('click', addFeeItem);
  });
  const byTerm = terms.map(t => {
    const rows = schedules.filter(s => s.term_id === t.id);
    const tuition = rows.filter(s => /^T\d+$/.test(s.code)).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
    const flat = rows.filter(s => !/^T\d+$/.test(s.code));
    return { t, tuition, flat, totalFlat: flat.reduce((a, r) => a + r.amount, 0) };
  });
  return `
  ${pageHead('Fee structure', 'One price per fee item per term. Tuition is tiered by grade.', `
    ${can('admin') ? '<button class="btn ghost" id="add-item">＋ Fee item</button><button class="btn" id="add-fee">＋ Set fee</button>' : ''}`)}
  <div class="stack">
    ${byTerm.map(({ t, tuition, flat }) => `
      <div class="card"><div class="hd"><h3>${esc(t.name)} <span class="muted small">· ${esc(t.start_date)} → ${esc(t.end_date)}${t.closed ? ' · CLOSED' : ''}</span></h3>
        ${t.id === (state.boot.activeTerm || {}).id ? '<span class="pill tag">active term</span>' : ''}</div>
        <div class="bd">
          ${tuition.length ? `<div class="muted small" style="margin-bottom:6px;font-weight:700;text-transform:uppercase;letter-spacing:.05em">Tuition per grade</div>
          <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;margin-bottom:16px">
            ${tuition.map(s => `<div style="border:1px solid var(--line);border-radius:9px;padding:10px 12px">
              <div class="muted small">${esc(s.name)}</div>
              <div style="font-weight:700;font-size:1.05rem">${money(s.amount)}</div>
              ${can('admin') ? `<button class="btn sm ghost" style="margin-top:6px" data-edit-amount="${s.id}">Edit</button>` : ''}
            </div>`).join('')}
          </div>` : ''}
          ${flat.length ? `<table class="tbl"><thead><tr><th>Item</th><th>Category</th><th>Fund</th><th class="num">Amount / student</th><th></th></tr></thead><tbody>
            ${flat.map(s => `<tr><td><strong>${esc(s.name)}</strong> <span class="mono muted small">${esc(s.code)}</span></td><td class="small">${esc(s.category)}</td>
              <td class="small">${esc(s.fund_name)}</td><td class="num">${money(s.amount)}</td>
              <td class="num">${can('admin') ? `<button class="btn sm ghost" data-edit-amount="${s.id}">Edit</button>` : ''}</td></tr>`).join('')}
          </tbody></table>` : '<div class="empty">No fees scheduled for this term.</div>'}
        </div></div>`).join('')}
  </div>`;
});

async function editAmount(id) {
  const schedules = await api.get('/api/fee-schedules');
  const s = schedules.find(x => x.id === id);
  if (!s) return;
  buildForm({
    title: `Edit ${s.name} · ${s.term_name}`,
    fields: `${field('Amount', 'amount', { type: 'number', value: s.amount, required: true })}
      ${field('Fund', 'fundId', { options: state.boot.funds.map(f => ({ value: f.id, label: f.name })), value: s.fund_id })}`,
    note: 'This changes the price used for future invoices only. Existing invoices keep their amounts.',
    onSubmit: async v => { await api.put(`/api/fee-schedules/${id}`, v); toast('Fee updated', 'ok'); },
  });
}
function addFeeSchedule() {
  buildForm({
    title: 'Set a fee', wide: true,
    note: 'Pick the fee item (tuition items are code T1…T8 for each grade), the term and its price.',
    fields: `<div class="row">${field('Fee item', 'feeItemId', { options: state.boot.feeItems.map(f => ({ value: f.id, label: `${f.name} (${f.code})` })), required: true })}
      ${field('Term', 'termId', { options: state.boot.terms.map(t => ({ value: t.id, label: t.name })), value: (state.boot.activeTerm || {}).id, required: true })}</div>
      <div class="row">${field('Amount', 'amount', { type: 'number', required: true })}${field('Fund', 'fundId', { options: state.boot.funds.map(f => ({ value: f.id, label: f.name })), required: true })}</div>`,
    onSubmit: async v => { await api.post('/api/fee-schedules', v); toast('Fee set', 'ok'); },
  });
}
function addFeeItem() {
  buildForm({
    title: 'New fee item',
    fields: `<div class="row">${field('Code', 'code', { required: true, placeholder: 'e.g. LAB' })}${field('Name', 'name', { required: true, placeholder: 'e.g. Lab Fee' })}</div>
      ${field('Category', 'category', { options: ['Tuition', 'Meals', 'Transport', 'Levy', 'Academic', 'Supplies', 'Other'].map(c => ({ value: c, label: c })) })}`,
    onSubmit: async v => { await api.post('/api/fee-items', v); toast('Fee item created', 'ok'); },
  });
}

/* ================================================================
   FUNDS & EXPENSES
   ================================================================ */
view('funds', async () => {
  const [funds, expenses, accounts] = await Promise.all([api.get('/api/funds'), api.get('/api/expenses'), api.get('/api/accounts')]);
  defer(() => {
    const exp = $('#add-expense'); if (exp) exp.addEventListener('click', addExpense);
    const fund = $('#add-fund'); if (fund) fund.addEventListener('click', addFund);
    const acc = $('#add-account'); if (acc) acc.addEventListener('click', addAccount);
  });
  const totalReceived = funds.reduce((a, f) => a + f.received, 0);
  const totalSpent = funds.reduce((a, f) => a + f.expenses, 0);
  return `
  ${pageHead('Funds & expenses', `${money(totalReceived)} received · ${money(totalSpent)} spent · ${money(totalReceived - totalSpent)} available`, `
    ${can('money') ? '<button class="btn ghost" id="add-account">＋ Account</button><button class="btn" id="add-expense">＋ Post expense</button>' : ''}`)}
  <div class="grid-2">
    <div class="card"><div class="hd"><h3>Fund balances</h3>${can('money') ? '<button class="btn sm ghost" id="add-fund">＋ Fund</button>' : ''}</div>
      <div class="bd flush"><table class="tbl"><thead><tr><th>Fund</th><th class="num">Received</th><th class="num">Spent</th><th class="num">Balance</th><th style="width:120px">Utilised</th></tr></thead><tbody>
        ${funds.map(f => { const used = f.received ? Math.min(100, f.expenses / f.received * 100) : 0; return `<tr>
          <td><strong>${esc(f.name)}</strong><div class="muted small">${esc(f.description)}</div></td>
          <td class="num pos">${money(f.received)}</td><td class="num">${money(f.expenses)}</td>
          <td class="num ${f.balance < 0 ? 'neg' : ''}">${money(f.balance)}</td>
          <td><div class="progress ${used > 90 ? 'bad' : used > 70 ? 'warn' : ''}"><span style="width:${used}%"></span></div></td></tr>`; }).join('')}
      </tbody></table></div></div>
    <div class="card"><div class="hd"><h3>Bank & cash accounts</h3><span class="muted small">Receiving accounts</span></div>
      <div class="bd flush"><table class="tbl"><thead><tr><th>Account</th><th>Type</th><th class="num">Opening</th></tr></thead><tbody>
        ${accounts.map(a => `<tr><td><strong>${esc(a.name)}</strong><div class="mono muted small">${esc(a.code)}</div></td><td class="small">${esc(a.kind)}</td><td class="num">${money(a.opening)}</td></tr>`).join('')}
      </tbody></table></div></div>
  </div>
  <div class="card" style="margin-top:18px"><div class="hd"><h3>Expenses</h3><span class="muted small">Charged against funds</span></div>
    <div class="bd flush"><div class="table-scroll"><table class="tbl"><thead><tr><th>Date</th><th>Description</th><th>Category</th><th>Fund</th><th class="num">Amount</th></tr></thead><tbody>
      ${expenses.map(e => `<tr><td class="small">${esc(e.spent_on)}</td><td>${esc(e.description)}</td><td class="small">${esc(e.category)}</td><td class="small">${esc(e.fund_name)}</td><td class="num neg">${money(e.amount)}</td></tr>`).join('') || '<tr><td colspan="5" class="empty">No expenses posted.</td></tr>'}
    </tbody></table></div></div></div>`;
});

function addExpense() {
  buildForm({
    title: 'Post expense', note: 'Expenses reduce the selected fund balance and are recorded against the open business day.',
    fields: `<div class="row">${field('Description', 'description', { required: true, placeholder: 'e.g. Fuel for bus' })}${field('Amount', 'amount', { type: 'number', required: true })}</div>
      <div class="row">${field('Fund', 'fundId', { options: state.boot.funds.map(f => ({ value: f.id, label: f.name })), required: true })}
        ${field('Category', 'category', { options: ['Supplies', 'Utilities', 'Transport', 'Salaries', 'Maintenance', 'Other'].map(c => ({ value: c, label: c })) })}</div>`,
    submitLabel: 'Post expense',
    onSubmit: async v => { await api.post('/api/expenses', v); toast('Expense posted', 'ok'); },
  });
}
function addFund() {
  buildForm({
    title: 'New fund',
    fields: `<div class="row">${field('Code', 'code', { required: true, placeholder: 'e.g. LIB' })}${field('Name', 'name', { required: true, placeholder: 'e.g. Library Fund' })}</div>${field('Description', 'description')}`,
    onSubmit: async v => { await api.post('/api/funds', v); toast('Fund created', 'ok'); },
  });
}
function addAccount() {
  buildForm({
    title: 'New account',
    fields: `<div class="row">${field('Code', 'code', { required: true })}${field('Name', 'name', { required: true })}</div>
      <div class="row">${field('Type', 'kind', { options: [{ value: 'bank', label: 'Bank' }, { value: 'cash', label: 'Cash' }, { value: 'mobile', label: 'Mobile money' }] })}${field('Opening balance', 'opening', { type: 'number' })}</div>`,
    onSubmit: async v => { await api.post('/api/accounts', v); toast('Account created', 'ok'); },
  });
}

/* ================================================================
   REPORTS
   ================================================================ */
let reportRange = { from: monthStart(), to: todayISO() };
view('reports', async () => {
  const r = await api.get(`/api/reports?from=${reportRange.from}&to=${reportRange.to}`);
  defer(() => {
    $('#r-from').value = reportRange.from; $('#r-to').value = reportRange.to;
    const reload = () => { reportRange = { from: $('#r-from').value, to: $('#r-to').value }; refresh(); };
    $('#r-from').addEventListener('change', reload);
    $('#r-to').addEventListener('change', reload);
    $$('[data-print-table]').forEach(b => b.addEventListener('click', () => {
      const tbl = document.getElementById(b.dataset.printTable);
      printNode(`<div class="doc"><div class="d-head"><div class="who">${esc(state.boot.school.name)}</div><div class="meta"><strong>${esc(b.dataset.title)}</strong>${esc(r.from)} → ${esc(r.to)}</div></div>${tbl.outerHTML}</div>`, b.dataset.title);
    }));
  });
  const c = r.collections;
  const maxDay = Math.max(1, ...c.byDay.map(d => d.amount));
  return `
  ${pageHead('Reports', 'Financial performance and receivables analysis', `
    <label class="small muted" style="align-self:center">From</label><input type="date" id="r-from" style="width:auto">
    <label class="small muted" style="align-self:center">To</label><input type="date" id="r-to" style="width:auto">
    <a class="btn ghost" href="${csvLink('ledger')}">⤓ General ledger CSV</a>`)}
  <div class="kpis">
    <div class="kpi green"><span class="bar"></span><div class="label">Collections</div><div class="value pos">${money(c.total)}</div><div class="foot">${num(c.byDay.reduce((a, d) => a + d.n, 0))} receipts in period</div></div>
    <div class="kpi red"><span class="bar"></span><div class="label">Expenses</div><div class="value">${money(c.expenses)}</div><div class="foot">Posted in period</div></div>
    <div class="kpi navy"><span class="bar"></span><div class="label">Net cash</div><div class="value ${c.net < 0 ? 'neg' : ''}">${money(c.net)}</div><div class="foot">Collections − expenses</div></div>
    <div class="kpi amber"><span class="bar"></span><div class="label">Outstanding</div><div class="value">${money(r.aging.current + r.aging.d30 + r.aging.d60 + r.aging.d90)}</div><div class="foot">${money(r.aging.d90)} over 60 days</div></div>
  </div>

  <div class="grid-2">
    <div class="card"><div class="hd"><h3>Collections by method</h3><button class="btn sm ghost" data-print-table="rep-method" data-title="Collections by method">🖨</button></div>
      <div class="bd flush"><table class="tbl" id="rep-method"><thead><tr><th>Method</th><th class="num">Receipts</th><th class="num">Amount</th><th class="num">Share</th></tr></thead><tbody>
        ${c.byMethod.map(m => `<tr><td>${esc(m.method)}</td><td class="num">${num(m.n)}</td><td class="num">${money(m.amount)}</td><td class="num">${pct(c.total ? m.amount / c.total * 100 : 0)}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">No collections in period.</td></tr>'}
      </tbody></table></div></div>
    <div class="card"><div class="hd"><h3>Receivables aging</h3><button class="btn sm ghost" data-print-table="rep-aging" data-title="Receivables aging">🖨</button></div>
      <div class="bd"><div class="aging">
        ${[['Current', r.aging.current], ['1–30 days', r.aging.d30], ['31–60 days', r.aging.d60], ['60+ days', r.aging.d90]].map(([l, v]) => {
          const mx = Math.max(1, ...Object.values(r.aging));
          return `<div class="aging-row"><span>${l}</span><div class="bar"><span style="width:${v / mx * 100}%"></span></div><span class="num mono">${money(v)}</span></div>`;
        }).join('')}
      </div>
      <table class="tbl hidden" id="rep-aging"><thead><tr><th>Bucket</th><th class="num">Amount</th></tr></thead><tbody>
        ${[['Current', r.aging.current], ['1–30 days', r.aging.d30], ['31–60 days', r.aging.d60], ['60+ days', r.aging.d90]].map(([l, v]) => `<tr><td>${l}</td><td class="num">${money(v)}</td></tr>`).join('')}
      </tbody></table></div></div>
  </div>

  <div class="card" style="margin-top:18px"><div class="hd"><h3>Collection by class</h3><button class="btn sm ghost" data-print-table="rep-class" data-title="Collection by class">🖨</button></div>
    <div class="bd flush"><table class="tbl" id="rep-class"><thead><tr><th>Class</th><th class="num">Students</th><th class="num">Billed</th><th class="num">Collected</th><th class="num">Balance</th><th style="width:160px">Collection</th></tr></thead><tbody>
      ${r.byClass.map(x => `<tr><td><strong>${esc(x.name)}</strong></td><td class="num">${num(x.students)}</td><td class="num">${money(x.billed)}</td><td class="num pos">${money(x.collected)}</td>
        <td class="num ${x.balance > 0 ? 'neg' : ''}">${money(x.balance)}</td>
        <td><div style="display:flex;gap:8px;align-items:center"><div class="progress ${x.collectionsPct < 50 ? 'bad' : x.collectionsPct < 75 ? 'warn' : ''}"><span style="width:${x.collectionsPct}%"></span></div><span class="small">${x.collectionsPct}%</span></div></td></tr>`).join('')}
    </tbody></table></div></div>

  <div class="card" style="margin-top:18px"><div class="hd"><h3>Daily collections</h3><span class="muted small">${esc(c.from)} → ${esc(c.to)}</span></div>
    <div class="bd">${c.byDay.length ? `<div style="display:grid;gap:6px">${c.byDay.map(d => `<div style="display:grid;grid-template-columns:90px 1fr 110px;gap:10px;align-items:center;font-size:.83rem">
      <span class="mono muted">${esc(d.paid_on)}</span><div class="progress" style="height:16px;border-radius:5px"><span style="width:${d.amount / maxDay * 100}%;background:#6d9bff;border-radius:5px"></span></div><span class="num">${money(d.amount)}</span></div>`).join('')}</div>` : '<div class="empty">No payments in this period.</div>'}</div></div>`;
});

/* ================================================================
   TERMS & CLASSES
   ================================================================ */
view('terms', async () => {
  const [terms, classes] = await Promise.all([api.get('/api/terms'), api.get('/api/bootstrap')]);
  state.boot = classes;
  defer(() => {
    const t = $('#add-term'); if (t) t.addEventListener('click', addTerm);
    const c = $('#add-class'); if (c) c.addEventListener('click', addClass);
    $$('[data-activate]').forEach(b => b.addEventListener('click', async () => {
      try { await api.post(`/api/terms/${b.dataset.activate}/activate`); toast('Active term switched', 'ok'); await bootRefresh(); } catch (e) { fail(e); }
    }));
  });
  return `
  ${pageHead('Terms & classes', 'Academic calendar and class registry', `
    ${can('admin') ? '<button class="btn ghost" id="add-class">＋ Class</button><button class="btn" id="add-term">＋ Term</button>' : ''}`)}
  <div class="grid-2">
    <div class="card"><div class="hd"><h3>Terms</h3></div><div class="bd flush"><table class="tbl"><thead><tr><th>Term</th><th>Period</th><th>Status</th><th></th></tr></thead><tbody>
      ${terms.map(t => `<tr><td><strong>${esc(t.name)}</strong></td><td class="small mono">${esc(t.start_date)} → ${esc(t.end_date)}</td>
        <td>${(state.boot.activeTerm || {}).id === t.id ? '<span class="pill paid">active</span>' : '<span class="muted small">inactive</span>'}${t.closed ? ' <span class="pill cancelled">closed</span>' : ''}</td>
        <td class="num">${can('admin') && (state.boot.activeTerm || {}).id !== t.id ? `<button class="btn sm ghost" data-activate="${t.id}">Activate</button>` : ''}</td></tr>`).join('')}
    </tbody></table></div></div>
    <div class="card"><div class="hd"><h3>Classes</h3></div><div class="bd flush"><table class="tbl"><thead><tr><th>Class</th><th>Level</th><th>Room</th></tr></thead><tbody>
      ${classes.classes.map(c => `<tr><td><strong>${esc(c.name)}</strong></td><td>${c.level}</td><td class="muted small">${esc(c.room || '—')}</td></tr>`).join('')}
    </tbody></table></div></div>
  </div>`;
});
async function bootRefresh() {
  state.boot = await api.get('/api/bootstrap');
  state.user = state.boot.user;
  await refresh();
}
function addTerm() {
  buildForm({
    title: 'New term',
    fields: `<div class="row">${field('Name', 'name', { required: true, placeholder: 'e.g. Term 1' })}${field('Start date', 'start_date', { type: 'date', required: true })}</div>
      ${field('End date', 'end_date', { type: 'date', required: true })}`,
    onSubmit: async v => { await api.post('/api/terms', v); toast('Term created', 'ok'); },
  });
}
function addClass() {
  buildForm({
    title: 'New class',
    fields: `<div class="row">${field('Name', 'name', { required: true, placeholder: 'e.g. Grade 9' })}${field('Level', 'level', { type: 'number', value: 9, step: '1' })}</div>${field('Room', 'room')}`,
    onSubmit: async v => { await api.post('/api/classes', v); toast('Class created', 'ok'); },
  });
}

/* ================================================================
   USERS / AUDIT / SYSTEM
   ================================================================ */
view('users', async () => {
  const users = await api.get('/api/users');
  defer(() => {
    $('#add-user').addEventListener('click', addUser);
    $$('[data-toggle-user]').forEach(b => b.addEventListener('click', async () => {
      try { await api.post(`/api/users/${b.dataset.toggleUser}/toggle`); toast('User updated', 'ok'); refresh(); } catch (e) { fail(e); }
    }));
    $$('[data-reset-pw]').forEach(b => b.addEventListener('click', async () => {
      const pw = await promptValue('Reset password', `New password (min 8 chars) for ${b.dataset.name}`);
      if (!pw) return;
      try { await api.post(`/api/users/${b.dataset.resetPw}/password`, { password: pw }); toast('Password changed', 'ok'); } catch (e) { fail(e); }
    }));
  });
  return `
  ${pageHead('Users', 'Staff accounts and role-based access', '<button class="btn" id="add-user">＋ Create user</button>')}
  <div class="card"><div class="bd flush"><table class="tbl"><thead><tr><th>User</th><th>Username</th><th>Role</th><th>Status</th><th>Created</th><th></th></tr></thead><tbody>
    ${users.map(u => `<tr><td><strong>${esc(u.name)}</strong></td><td class="mono">${esc(u.username)}</td>
      <td><span class="pill tag">${esc(u.role)}</span></td>
      <td>${u.active ? '<span class="pill paid">active</span>' : '<span class="pill cancelled">disabled</span>'}</td>
      <td class="small muted">${esc(dt(u.created_at))}</td>
      <td class="num nowrap"><button class="btn sm ghost" data-reset-pw="${u.id}" data-name="${esc(u.name)}">Reset password</button>
        ${u.id !== state.user.id ? `<button class="btn sm ${u.active ? 'danger' : 'success'}" data-toggle-user="${u.id}">${u.active ? 'Disable' : 'Enable'}</button>` : ''}</td></tr>`).join('')}
  </tbody></table></div></div>
  <div class="note" style="margin-top:14px"><strong>Roles:</strong> <em>admin</em> — full control incl. users, reversals, backups. <em>accountant</em> — invoicing, payments, expenses, scholarships. <em>clerk</em> — enroll students and look things up. <em>viewer</em> — read-only.</div>`;
});
function addUser() {
  buildForm({
    title: 'Create user',
    fields: `<div class="row">${field('Full name', 'name', { required: true })}${field('Username', 'username', { required: true })}</div>
      <div class="row">${field('Password', 'password', { type: 'password', required: true, placeholder: 'min 8 characters' })}
        ${field('Role', 'role', { options: ['accountant', 'clerk', 'viewer', 'admin'].map(r => ({ value: r, label: r })) })}</div>`,
    onSubmit: async v => { await api.post('/api/users', v); toast('User created', 'ok'); },
  });
}

view('audit', async () => {
  const rows = await api.get('/api/audit');
  return `${pageHead('Audit log', `${num(rows.length)} most recent actions`)}
  <div class="card"><div class="bd flush"><div class="table-scroll"><table class="tbl">
    <thead><tr><th>When</th><th>User</th><th>Action</th><th>Entity</th><th>Details</th></tr></thead><tbody>
    ${rows.map(a => `<tr><td class="small mono">${esc(a.at.replace('T', ' ').slice(0, 19))}</td><td class="small">${esc(a.user_name || '—')}</td>
      <td><span class="pill tag">${esc(a.action)}</span></td><td class="small">${esc(a.entity)} ${a.entity_id ? '#' + a.entity_id : ''}</td>
      <td class="mono small">${esc(a.details)}</td></tr>`).join('') || '<tr><td colspan="5" class="empty">No actions recorded.</td></tr>'}
  </tbody></table></div></div></div>`;
});

view('system', async () => {
  const backups = await api.get('/api/backups');
  defer(() => {
    $('#do-backup').addEventListener('click', async () => {
      try { const r = await api.post('/api/backups'); toast(`Backup written: ${r.file}`, 'ok'); refresh(); } catch (e) { fail(e); }
    });
    $$('[data-restore]').forEach(b => b.addEventListener('click', async () => {
      if (!(await confirmModal('Restore backup', `Replace the current database with <strong>${esc(b.dataset.restore)}</strong>? A safety snapshot of the current state is taken first.`, 'Restore', true))) return;
      try { await api.post('/api/backups/restore', { file: b.dataset.restore }); toast('Database restored', 'ok'); await bootRefresh(); } catch (e) { fail(e); }
    }));
  });
  return `${pageHead('System', 'Business day, database backups and integrity')}
  <div class="grid-2">
    <div class="stack">
      <div class="card"><div class="hd"><h3>Business day</h3>${state.boot.dayOpen ? '<span class="pill paid">open — postings allowed</span>' : '<span class="pill unpaid">closed</span>'}</div>
        <div class="bd">
          <p class="small muted" style="line-height:1.6;margin-bottom:12px">Payments, invoices and expenses can only be posted while a business day is open. Closing the day snapshots its totals; the next day opens automatically.</p>
          ${state.boot.dayOpen ? '<button class="btn danger" id="close-day">Close business day</button>' : '<button class="btn success" id="open-day">Open business day</button>'}
        </div></div>
      <div class="card"><div class="hd"><h3>Database</h3></div><div class="bd">
        <p class="small muted" style="line-height:1.6">SQLite file stored under <span class="mono">data/billing.db</span>. Backups are written to <span class="mono">data/backups</span>.</p>
        <button class="btn" id="do-backup" style="margin-top:10px">💾 Back up now</button>
      </div></div>
    </div>
    <div class="card"><div class="hd"><h3>Backups</h3><span class="muted small">${backups.length} archived</span></div>
      <div class="bd flush"><div class="table-scroll"><table class="tbl"><thead><tr><th>File</th><th class="num">Size</th><th></th></tr></thead><tbody>
        ${backups.map(b => `<tr><td class="mono small">${esc(b.file)}</td><td class="num small">${(b.size / 1024).toFixed(0)} KB</td>
          <td class="num"><button class="btn sm ghost" data-restore="${esc(b.file)}">Restore</button></td></tr>`).join('') || '<tr><td colspan="3" class="empty">No backups yet.</td></tr>'}
      </tbody></table></div></div></div>
  </div>`;
});
defer(() => {
  document.addEventListener('click', async e => {
    if (e.target.id === 'close-day') {
      if (!(await confirmModal('Close business day', 'Totals for today will be snapshotted and no further postings allowed until a new day opens.', 'Close day', true))) return;
      try { await api.post('/api/business-days/close'); toast('Business day closed', 'ok'); await bootRefresh(); } catch (err) { fail(err); }
    }
    if (e.target.id === 'open-day') {
      try { await api.post('/api/business-days/open'); toast('Business day opened', 'ok'); await bootRefresh(); } catch (err) { fail(err); }
    }
  });
});

/* ---------------- bootstrapping ---------------- */
window.__billing = { go, refresh, quickPay: () => openPaymentModal(null), openStudent, openInvoice };
boot();
