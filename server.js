/* School Billing v2 — HTTP server, auth, RBAC, REST API. Zero dependencies. */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import * as S from './src/store.js';
import * as Tracker from './src/tracker-store.js';
import * as HospitalBot from './src/hospital-generator.js';
import * as Hospital from './src/hospital-store.js';
import { classifyM1Exit, DEFAULT_SYMBOL, SYMBOLS } from './public/bot-engine.js';
import { mt5TimeframeForInterval, normalizeMt5Candles, normalizeMt5Quote } from './src/mt5-market-data.js';
import { mt5SignalKey, validateMt5AutoOrder } from './src/mt5-execution.js';
import {
  createTerm, createClass, createStudent, updateStudent, archiveStudent, restoreStudent,
  createAccount, applyPayment, reversePayment, generateInvoices, cancelInvoice, adjustInvoice,
  createScholarship, deleteScholarship, openDay, closeDay, backupNow, listBackups, restoreBackup,
  invoiceView, invoiceStatus, invoicePaid, invoiceTotal, feeLines, studentBalance,
} from './src/store.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 4173);
const PUBLIC = path.join(ROOT, 'public');
const bridgeTokenPath = path.resolve(process.env.MT5_BRIDGE_TOKEN_FILE
  || path.join(process.env.LOCALAPPDATA || path.join(homedir(), 'AppData', 'Local'), 'SchoolBilling', 'mt5-bridge.token'));

function loadMt5BridgeToken() {
  if (process.env.MT5_BRIDGE_TOKEN) {
    if (process.env.MT5_BRIDGE_TOKEN.length < 32) throw new Error('MT5_BRIDGE_TOKEN must contain at least 32 characters.');
    return process.env.MT5_BRIDGE_TOKEN;
  }
  const readExisting = () => {
    let token = '';
    const wait = new Int32Array(new SharedArrayBuffer(4));
    for (let attempt = 0; attempt < 10; attempt++) {
      token = fs.readFileSync(bridgeTokenPath, 'utf8').trim();
      if (token.length >= 64) return token;
      Atomics.wait(wait, 0, 0, 10);
    }
    throw new Error('MT5 bridge token file must contain at least 64 characters.');
  };
  fs.mkdirSync(path.dirname(bridgeTokenPath), { recursive: true });
  try {
    return readExisting();
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const token = crypto.randomBytes(32).toString('hex');
    try {
      fs.writeFileSync(bridgeTokenPath, token, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
      return token;
    } catch (writeError) {
      if (writeError.code !== 'EEXIST') throw writeError;
      return readExisting();
    }
  }
}

const MT5_BRIDGE_TOKEN = loadMt5BridgeToken();

/* ---------------- auth plumbing ---------------- */
const sessions = new Map();
const loginAttempts = new Map();
const SESSION_TTL = 1000 * 60 * 60 * 8; // 8h
const hash = (pw, salt) => crypto.scryptSync(String(pw), salt, 32).toString('hex');
const newSalt = () => crypto.randomBytes(16).toString('hex');
const ROLES = ['admin', 'accountant', 'clerk', 'viewer'];
const CAN = {
  read: ['admin', 'accountant', 'clerk', 'viewer'],
  write: ['admin', 'accountant', 'clerk'],
  money: ['admin', 'accountant'],
  admin: ['admin'],
};

function verifyPassword(pw, rec) {
  if (!rec || !rec.salt) return false;
  const a = Buffer.from(hash(pw, rec.salt), 'hex');
  const b = Buffer.from(rec.hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/* bootstrap the first admin from env (DEFAULT_ADMIN_PASSWORD) or a printed one-time password */
function ensureBootAdmin() {
  if (S.countUsers()) return;
  const pw = process.env.DEFAULT_ADMIN_PASSWORD || 'admin123';
  const salt = newSalt();
  S.insertUser({ username: 'admin', name: 'Avery Sinclair', role: 'admin', salt, hash: hash(pw, salt) });
  if (!process.env.DEFAULT_ADMIN_PASSWORD) console.log(`[billing] default admin created — username: admin  password: ${pw}`);
}

function getSession(req) {
  const m = /(?:^|;\s*)sid=([a-f0-9]{64})/.exec(req.headers.cookie || '');
  if (!m) return null;
  const sess = sessions.get(m[1]);
  if (!sess) return null;
  if (sess.expires < Date.now()) { sessions.delete(m[1]); return null; }
  sess.expires = Date.now() + SESSION_TTL;
  return { id: m[1], ...sess };
}

/* ---------------- helpers ---------------- */
const json = (res, code, body) => {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
};
const fail = (res, code, msg, extra = {}) => json(res, code, { error: msg, ...extra });

class MarketDataUnavailableError extends Error {}
class Mt5BridgeError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > 1 << 20) { reject(new Error('Payload too large')); req.destroy(); return; }
      data += c;
    });
    req.on('end', () => {
      if (!data) return resolve({});
      try { resolve(JSON.parse(data)); } catch { reject(new Error('Invalid JSON body')); }
    });
    req.on('error', reject);
  });
}

const rateLimit = (key, limit = 10, windowMs = 5 * 60 * 1000) => {
  const now = Date.now();
  const rec = loginAttempts.get(key) || { n: 0, until: now + windowMs };
  if (now > rec.until) { rec.n = 0; rec.until = now + windowMs; }
  rec.n++;
  loginAttempts.set(key, rec);
  return rec.n > limit;
};

/* ---------------- route table ---------------- */
const routes = [];
const route = (method, pattern, perm, handler) => {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$');
  routes.push({ method, re, keys, perm, handler });
};

/* ---- auth ---- */
/* POST /api/login is handled inline in the request dispatcher (rate-limited, cookie-setting). */

route('POST', '/api/logout', null, async (req, res) => {
  const sess = getSession(req);
  if (sess) sessions.delete(sess.id);
  res.setHeader('Set-Cookie', 'sid=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0');
  json(res, 200, { ok: true });
});

route('GET', '/api/me', null, async (req, res, u) => json(res, 200, { user: S.publicUser(u) }));

/* ---- reference data ---- */
route('GET', '/api/bootstrap', 'read', async (req, res, u) => {
  const school = S.getSchool();
  const term = school.term_id ? S.get('SELECT * FROM terms WHERE id=?', school.term_id) : null;
  json(res, 200, {
    user: S.publicUser(u),
    school,
    activeTerm: term,
    periods: S.all('SELECT * FROM periods ORDER BY code'),
    classes: S.all('SELECT * FROM classes ORDER BY level, name'),
    terms: S.all('SELECT * FROM terms ORDER BY created_at DESC'),
    funds: S.all('SELECT * FROM funds ORDER BY id'),
    feeItems: S.all('SELECT * FROM fee_items ORDER BY name'),
    dayOpen: !!S.get("SELECT id FROM business_days WHERE status='open'"),
    permissions: Object.fromEntries(Object.entries(CAN).map(([k, v]) => [k, v])),
  });
});

route('GET', '/api/terms', 'read', async () => S.all('SELECT * FROM terms ORDER BY created_at DESC'));
route('POST', '/api/terms', 'admin', async (req, res, u) => {
  const b = await readBody(req);
  const t = createTerm(b);
  S.audit(u.id, 'TERM_CREATE', 'term', t.id, b);
  json(res, 201, t);
});
route('POST', '/api/terms/:id/activate', 'admin', async (req, res, u, p) => {
  const t = S.getTerm(Number(p.id));
  if (!t) return fail(res, 404, 'Term not found.');
  S.updateSchool({ term_id: t.id });
  S.audit(u.id, 'TERM_ACTIVATE', 'term', t.id, {});
  json(res, 200, t);
});

route('POST', '/api/classes', 'admin', async (req, res, u) => {
  const b = await readBody(req);
  const c = createClass(b);
  S.audit(u.id, 'CLASS_CREATE', 'class', c.id, b);
  json(res, 201, c);
});

/* ---- students ---- */
route('GET', '/api/students', 'read', async (req, res, u, p, q) => {
  const sw = String(q.get('status') || '');
  let sql = `SELECT s.*, c.name AS class_name, c.level,
      COALESCE((SELECT SUM(l.debit - l.credit) FROM ledger l WHERE l.student_id = s.id),0) AS balance
     FROM students s LEFT JOIN classes c ON c.id = s.class_id`;
  const args = [];
  if (sw) { sql += ' WHERE s.status = ?'; args.push(sw); }
  sql += ' ORDER BY s.adm';
  json(res, 200, S.all(sql, ...args));
});

route('GET', '/api/students/:id', 'read', async (req, res, u, p) => {
  const s = S.get('SELECT s.*, c.name AS class_name FROM students s LEFT JOIN classes c ON c.id=s.class_id WHERE s.id=?', Number(p.id));
  if (!s) return fail(res, 404, 'Student not found.');
  const ledger = S.all('SELECT l.*, f.code AS fund_code, f.name AS fund_name FROM ledger l LEFT JOIN funds f ON f.id=l.fund_id WHERE l.student_id=? ORDER BY l.id DESC LIMIT 500', s.id);
  const invoices = S.all('SELECT * FROM invoices WHERE student_id=? ORDER BY id DESC', s.id).map(invoiceView);
  const scholarships = S.all('SELECT sc.*, fi.name AS item_name FROM scholarships sc LEFT JOIN fee_items fi ON fi.id = sc.fee_item_id WHERE sc.student_id=? AND sc.active=1', s.id);
  const guardians = S.all('SELECT * FROM guardians WHERE student_id=?', s.id);
  json(res, 200, { student: s, ledger, invoices, scholarships, guardians });
});

route('POST', '/api/students', 'write', async (req, res, u) => {
  const b = await readBody(req);
  const s = createStudent(b);
  S.audit(u.id, 'STUDENT_CREATE', 'student', s.id, { adm: s.adm, name: s.name });
  json(res, 201, s);
});
route('PUT', '/api/students/:id', 'write', async (req, res, u, p) => {
  const b = await readBody(req);
  const s = updateStudent(Number(p.id), b);
  S.audit(u.id, 'STUDENT_UPDATE', 'student', s.id, b);
  json(res, 200, s);
});
route('POST', '/api/students/:id/archive', 'write', async (req, res, u, p) => {
  const s = archiveStudent(Number(p.id));
  S.audit(u.id, 'STUDENT_ARCHIVE', 'student', s.id, {});
  json(res, 200, s);
});
route('POST', '/api/students/:id/restore', 'write', async (req, res, u, p) => {
  const s = restoreStudent(Number(p.id));
  S.audit(u.id, 'STUDENT_RESTORE', 'student', s.id, {});
  json(res, 200, s);
});

/* ---- guardians ---- */
route('POST', '/api/students/:id/guardians', 'write', async (req, res, u, p) => {
  const b = await readBody(req);
  if (!b.name) return fail(res, 400, 'Guardian name is required.');
  const g = S.insert('guardians', { student_id: Number(p.id), name: b.name, relation: b.relation || 'Guardian', phone: b.phone || '', email: b.email || '', is_primary: b.is_primary ? 1 : 0 });
  S.audit(u.id, 'GUARDIAN_ADD', 'student', Number(p.id), { guardianId: g.id });
  json(res, 201, g);
});
route('DELETE', '/api/guardians/:id', 'write', async (req, res, u, p) => {
  S.del('guardians', Number(p.id));
  S.audit(u.id, 'GUARDIAN_DELETE', 'guardian', Number(p.id), {});
  json(res, 200, { ok: true });
});

/* ---- finance ---- */
route('GET', '/api/dashboard', 'read', async (req, res) => {
  json(res, 200, S.dashboardSnapshot());
});
route('GET', '/api/trend', 'read', async (req, res, u, p, q) => {
  json(res, 200, S.monthlyTrend(Number(q.get('months') || 6)));
});

route('GET', '/api/funds', 'read', async () => {
  const collected = {};
  for (const r of S.all("SELECT fund_id, SUM(credit) AS amt FROM ledger WHERE type='payment' GROUP BY fund_id")) collected[r.fund_id] = Number(r.amt) || 0;
  const spent = {};
  for (const r of S.all('SELECT fund_id, SUM(amount) AS amt FROM expenses GROUP BY fund_id')) spent[r.fund_id] = Number(r.amt) || 0;
  return S.all('SELECT * FROM funds ORDER BY id').map(f => {
    const received = Math.round((collected[f.id] || 0) * 100) / 100;
    const expenses = Math.round((spent[f.id] || 0) * 100) / 100;
    return { ...f, received, expenses, balance: Math.round((received - expenses) * 100) / 100 };
  });
});
route('POST', '/api/funds', 'money', async (req, res, u) => {
  const b = await readBody(req);
  if (!b.code || !b.name) return fail(res, 400, 'Code and name are required.');
  const f = S.insert('funds', { code: b.code, name: b.name, description: b.description || '' });
  S.audit(u.id, 'FUND_CREATE', 'fund', f.id, b);
  json(res, 201, f);
});

route('POST', '/api/expenses', 'money', async (req, res, u) => {
  const b = await readBody(req);
  const amount = Number(b.amount);
  if (!b.description || !(amount > 0)) return fail(res, 400, 'Description and a positive amount are required.');
  if (!S.get("SELECT id FROM business_days WHERE status='open'")) return fail(res, 409, 'Open the business day before posting expenses.');
  const fund = b.fundId ? S.get('SELECT id FROM funds WHERE id=?', Number(b.fundId)) : null;
  if (!fund) return fail(res, 400, 'Choose a fund.');
  const e = S.insert('expenses', { fund_id: fund.id, description: b.description, amount, category: b.category || 'Other', spent_on: new Date().toISOString().slice(0, 10), user_id: u.id });
  S.audit(u.id, 'EXPENSE_POST', 'expense', e.id, e);
  json(res, 201, e);
});
route('GET', '/api/expenses', 'read', async () => S.all('SELECT e.*, f.name AS fund_name FROM expenses e JOIN funds f ON f.id=e.fund_id ORDER BY e.id DESC LIMIT 300'));

route('GET', '/api/accounts', 'read', async () => S.all('SELECT * FROM accounts ORDER BY id'));
route('POST', '/api/accounts', 'money', async (req, res, u) => {
  const b = await readBody(req);
  const a = createAccount(b);
  S.audit(u.id, 'ACCOUNT_CREATE', 'account', a.id, b);
  json(res, 201, a);
});

/* ---- invoicing ---- */
route('GET', '/api/invoices', 'read', async (req, res, u, p, q) => {
  const status = String(q.get('status') || '');
  const termId = Number(q.get('termId') || 0);
  let rows = S.all('SELECT * FROM invoices ORDER BY id DESC').map(invoiceView);
  if (status) rows = rows.filter(r => r.status === status);
  if (termId) rows = rows.filter(r => r.term_id === termId);
  json(res, 200, rows);
});
route('GET', '/api/invoices/:id', 'read', async (req, res, u, p) => {
  const inv = S.get('SELECT * FROM invoices WHERE id=?', Number(p.id));
  if (!inv) return fail(res, 404, 'Invoice not found.');
  json(res, 200, { ...invoiceView(inv), payments: S.all('SELECT p.*, a.name AS account_name FROM payments p LEFT JOIN accounts a ON a.id=p.account_id WHERE p.invoice_id=? ORDER BY p.id', inv.id) });
});
route('POST', '/api/invoices/generate', 'money', async (req, res, u) => {
  const b = await readBody(req);
  const out = generateInvoices({ classId: Number(b.classId), termId: Number(b.termId), periodId: Number(b.periodId) }, u);
  S.audit(u.id, 'INVOICES_GENERATE', 'term', b.termId, out);
  json(res, 201, out);
});
route('POST', '/api/invoices/:id/cancel', 'money', async (req, res, u, p) => {
  const b = await readBody(req);
  const inv = cancelInvoice(Number(p.id), b.reason, u);
  S.audit(u.id, 'INVOICE_CANCEL', 'invoice', inv.id, { reason: b.reason });
  json(res, 200, invoiceView(inv));
});
route('POST', '/api/invoices/:id/adjust', 'money', async (req, res, u, p) => {
  const b = await readBody(req);
  const inv = adjustInvoice(Number(p.id), b, u);
  S.audit(u.id, 'INVOICE_ADJUST', 'invoice', inv.id, b);
  json(res, 200, invoiceView(inv));
});

/* ---- payments & receipts ---- */
route('POST', '/api/payments', 'money', async (req, res, u) => {
  const b = await readBody(req);
  const pay = applyPayment({ invoiceId: Number(b.invoiceId), amount: Number(b.amount), method: b.method, accountId: Number(b.accountId), fundId: Number(b.fundId), reference: b.reference }, u);
  S.audit(u.id, 'PAYMENT_POST', 'payment', pay.id, { invoiceId: pay.invoice_id, amount: pay.amount, fund: pay.fund_id });
  json(res, 201, pay);
});
route('GET', '/api/payments', 'read', async (req, res, u, p, q) => {
  const from = String(q.get('from') || '');
  const to = String(q.get('to') || '');
  let sql = `SELECT p.*, s.name AS student_name, s.adm, i.number AS invoice_number, a.name AS account_name, f.name AS fund_name, u.name AS user_name
     FROM payments p JOIN students s ON s.id=p.student_id JOIN invoices i ON i.id=p.invoice_id
     LEFT JOIN accounts a ON a.id=p.account_id LEFT JOIN funds f ON f.id=p.fund_id LEFT JOIN users u ON u.id=p.user_id`;
  const args = [];
  if (from && to) { sql += ' WHERE p.paid_on BETWEEN ? AND ?'; args.push(from, to); }
  sql += ' ORDER BY p.id DESC LIMIT 1000';
  json(res, 200, S.all(sql, ...args));
});
route('POST', '/api/payments/:id/reverse', 'admin', async (req, res, u, p) => {
  const b = await readBody(req);
  const rv = reversePayment(Number(p.id), b.reason, u);
  S.audit(u.id, 'PAYMENT_REVERSE', 'payment', Number(p.id), { reason: b.reason });
  json(res, 200, rv);
});
route('GET', '/api/receipts/:id', 'read', async (req, res, u, p) => {
  const r = S.receiptData(Number(p.id));
  if (!r) return fail(res, 404, 'Receipt not found.');
  json(res, 200, r);
});

route('GET', '/api/fee-schedules', 'read', async () => S.all(`SELECT fs.*, fi.name, fi.code, fi.category, f.name AS fund_name, t.name AS term_name
  FROM fee_schedules fs JOIN fee_items fi ON fi.id=fs.fee_item_id JOIN funds f ON f.id=fs.fund_id JOIN terms t ON t.id=fs.term_id ORDER BY fs.term_id, fi.code`));
route('POST', '/api/fee-schedules', 'admin', async (req, res, u) => {
  const b = await readBody(req);
  const termId = Number(b.termId), itemId = Number(b.feeItemId), amount = Math.round(Number(b.amount) * 100) / 100;
  if (!S.get('SELECT id FROM terms WHERE id=?', termId)) return fail(res, 400, 'Choose a term.');
  if (!S.get('SELECT id FROM fee_items WHERE id=?', itemId)) return fail(res, 400, 'Choose a fee item.');
  if (!S.get('SELECT id FROM funds WHERE id=?', Number(b.fundId))) return fail(res, 400, 'Choose a fund.');
  if (!(amount > 0)) return fail(res, 400, 'Amount must be greater than zero.');
  if (S.get('SELECT id FROM fee_schedules WHERE term_id=? AND fee_item_id=?', termId, itemId)) return fail(res, 409, 'That item already has a price for the selected term.');
  const row = S.insert('fee_schedules', { fee_item_id: itemId, term_id: termId, amount, fund_id: Number(b.fundId) });
  S.audit(u.id, 'FEE_SCHEDULE_ADD', 'fee_schedule', row.id, { termId, itemId, amount });
  json(res, 201, row);
});
route('PUT', '/api/fee-schedules/:id', 'admin', async (req, res, u, p) => {
  const b = await readBody(req);
  const amount = Math.round(Number(b.amount) * 100) / 100;
  if (!(amount > 0)) return fail(res, 400, 'Amount must be greater than zero.');
  S.run('UPDATE fee_schedules SET amount=?, fund_id=? WHERE id=?', amount, Number(b.fundId) || 1, Number(p.id));
  S.audit(u.id, 'FEE_SCHEDULE_UPDATE', 'fee_schedule', Number(p.id), { amount });
  json(res, 200, S.get('SELECT * FROM fee_schedules WHERE id=?', Number(p.id)));
});
route('POST', '/api/fee-items', 'admin', async (req, res, u) => {
  const b = await readBody(req);
  if (!b.code || !b.name) return fail(res, 400, 'Code and name are required.');
  if (S.get('SELECT id FROM fee_items WHERE code=?', b.code)) return fail(res, 409, 'That fee code already exists.');
  const item = S.insert('fee_items', { code: String(b.code).toUpperCase(), name: b.name, category: b.category || 'Other', taxable: 0 });
  S.audit(u.id, 'FEE_ITEM_CREATE', 'fee_item', item.id, b);
  json(res, 201, item);
});

/* ---- scholarships ---- */
route('GET', '/api/scholarships', 'read', async () => S.all(`SELECT sc.*, s.name AS student_name, s.adm, fi.name AS item_name FROM scholarships sc
  JOIN students s ON s.id=sc.student_id LEFT JOIN fee_items fi ON fi.id=sc.fee_item_id ORDER BY sc.id DESC`));
route('POST', '/api/scholarships', 'money', async (req, res, u) => {
  const b = await readBody(req);
  const sc = createScholarship(b, u);
  S.audit(u.id, 'SCHOLARSHIP_CREATE', 'scholarship', sc.id, b);
  json(res, 201, sc);
});
route('DELETE', '/api/scholarships/:id', 'money', async (req, res, u, p) => {
  deleteScholarship(Number(p.id), u);
  S.audit(u.id, 'SCHOLARSHIP_DELETE', 'scholarship', Number(p.id), {});
  json(res, 200, { ok: true });
});

/* ---- billing day ---- */
route('POST', '/api/business-days/open', 'admin', async (req, res, u) => {
  const d = openDay(u);
  S.audit(u.id, 'DAY_OPEN', 'business_day', d.id, d);
  json(res, 201, d);
});
route('POST', '/api/business-days/close', 'admin', async (req, res, u) => {
  const d = closeDay(u);
  S.audit(u.id, 'DAY_CLOSE', 'business_day', d.id, { summary: d.summary });
  json(res, 200, d);
});

/* ---- reports ---- */
route('GET', '/api/reports', 'read', async (req, res, u, p, q) => {
  const today = new Date().toISOString().slice(0, 10);
  const from = String(q.get('from') || today.slice(0, 8) + '01');
  const to = String(q.get('to') || today);
  json(res, 200, {
    from, to,
    collections: S.collectionsReport(from, to),
    aging: S.agingReport(),
    byClass: S.classReport(),
    revenue: S.revenueByFund(from, to),
  });
});
/* ---- exports ---- */
const csvCell = v => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const sendCsv = (res, filename, header, rows) => {
  const body = [header.join(','), ...rows.map(r => header.map(h => csvCell(r[h])).join(','))].join('\r\n');
  res.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${filename}"`,
    'Cache-Control': 'no-store',
  });
  res.end('\uFEFF' + body);
};
route('GET', '/api/export/:what', 'read', async (req, res, u, p) => {
  const what = p.what;
  if (what === 'ledger') {
    const rows = S.all(`SELECT l.id, s.adm, s.name AS student, l.posted_at, l.type, l.description, l.debit, l.credit, f.name AS fund
      FROM ledger l JOIN students s ON s.id=l.student_id LEFT JOIN funds f ON f.id=l.fund_id ORDER BY l.id`);
    return sendCsv(res, 'ledger.csv', ['id', 'adm', 'student', 'posted_at', 'type', 'description', 'debit', 'credit', 'fund'], rows);
  }
  if (what === 'invoices') {
    const rows = S.all('SELECT * FROM invoices ORDER BY id').map(invoiceView).map(i => ({
      number: i.number, adm: i.adm, student: i.student_name, class: i.class_name, term_id: i.term_id,
      total: i.total, paid: i.paid, balance: i.balance, status: i.status, created_at: i.created_at,
    }));
    return sendCsv(res, 'invoices.csv', ['number', 'adm', 'student', 'class', 'term_id', 'total', 'paid', 'balance', 'status', 'created_at'], rows);
  }
  if (what === 'payments') {
    const rows = S.all(`SELECT p.receipt, s.adm, s.name AS student, i.number AS invoice, p.amount, p.method, p.paid_on, p.reversed, a.name AS account
      FROM payments p JOIN students s ON s.id=p.student_id JOIN invoices i ON i.id=p.invoice_id LEFT JOIN accounts a ON a.id=p.account_id ORDER BY p.id`);
    return sendCsv(res, 'payments.csv', ['receipt', 'adm', 'student', 'invoice', 'amount', 'method', 'paid_on', 'reversed', 'account'], rows);
  }
  if (what === 'students') {
    const rows = S.all(`SELECT s.adm, s.name, c.name AS class, s.gender, s.status, s.enrolled_on,
      (SELECT COALESCE(SUM(debit-credit),0) FROM ledger WHERE student_id=s.id) AS balance
      FROM students s JOIN classes c ON c.id=s.class_id ORDER BY s.adm`);
    return sendCsv(res, 'students.csv', ['adm', 'name', 'class', 'gender', 'status', 'enrolled_on', 'balance'], rows);
  }
  if (what === 'statement') {
    return fail(res, 404, 'Use /api/export/statement/:id.');
  }
  return fail(res, 404, 'Unknown export.');
});
route('GET', '/api/export/statement/:id', 'read', async (req, res, u, p) => {
  const st = S.get('SELECT * FROM students WHERE id=?', Number(p.id));
  if (!st) return fail(res, 404, 'Student not found.');
  const rows = S.all('SELECT posted_at, type, description, debit, credit FROM ledger WHERE student_id=? ORDER BY id', st.id);
  return sendCsv(res, `statement-${st.adm}.csv`, ['posted_at', 'type', 'description', 'debit', 'credit'], rows);
});

/* ---- audit & users ---- */
route('GET', '/api/audit', 'admin', async () => S.all('SELECT a.*, u.name AS user_name FROM audit a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 400'));
route('GET', '/api/users', 'admin', async () => S.all('SELECT id, username, name, role, active, created_at FROM users ORDER BY id'));
route('POST', '/api/users', 'admin', async (req, res, u) => {
  const b = await readBody(req);
  if (!b.username || !b.password || b.password.length < 8) return fail(res, 400, 'Username and a password of at least 8 characters are required.');
  if (!ROLES.includes(b.role)) return fail(res, 400, 'Invalid role.');
  if (S.findUserByUsername(String(b.username).toLowerCase())) return fail(res, 409, 'Username already exists.');
  const salt = newSalt();
  const nu = S.insertUser({ username: String(b.username).toLowerCase(), name: b.name || b.username, role: b.role, salt, hash: hash(b.password, salt) });
  S.audit(u.id, 'USER_CREATE', 'user', nu.id, { role: b.role });
  json(res, 201, S.publicUser(nu));
});
route('POST', '/api/users/:id/toggle', 'admin', async (req, res, u, p) => {
  const t = S.get('SELECT * FROM users WHERE id=?', Number(p.id));
  if (!t) return fail(res, 404, 'User not found.');
  if (t.id === u.id) return fail(res, 400, 'You cannot deactivate your own account.');
  S.run('UPDATE users SET active = ? WHERE id = ?', t.active ? 0 : 1, t.id);
  S.audit(u.id, 'USER_TOGGLE', 'user', t.id, { active: !t.active });
  json(res, 200, { ok: true });
});
route('POST', '/api/users/:id/password', 'admin', async (req, res, u, p) => {
  const b = await readBody(req);
  if (!b.password || b.password.length < 8) return fail(res, 400, 'Password must be at least 8 characters.');
  const salt = newSalt();
  S.run('UPDATE users SET salt=?, hash=? WHERE id=?', salt, hash(b.password, salt), Number(p.id));
  S.audit(u.id, 'USER_PASSWORD', 'user', Number(p.id), {});
  json(res, 200, { ok: true });
});

/* ---- backup / restore ---- */
route('GET', '/api/backups', 'admin', async () => listBackups());
route('POST', '/api/backups', 'admin', async (req, res, u) => {
  const f = backupNow();
  S.audit(u.id, 'BACKUP_CREATE', 'backup', 0, { file: f });
  json(res, 201, { file: f });
});
route('POST', '/api/backups/restore', 'admin', async (req, res, u) => {
  const b = await readBody(req);
  if (!/^[\w.-]+\.db$/.test(String(b.file || ''))) return fail(res, 400, 'Invalid backup file.');
  restoreBackup(String(b.file));
  S.audit(u.id, 'BACKUP_RESTORE', 'backup', 0, { file: b.file });
  json(res, 200, { ok: true });
});

/* ---------------- Multi-market analysis and guarded MT5 demo execution ----------------
 * Gold market data uses the local MT5 bridge for the exact XAUUSD terminal symbol; Bitcoin uses Binance spot endpoints.
 * The bridge is restricted to demo-only XAUUSD orders and bot-owned position exits.
 */
const BOT_SYMBOLS = new Set(['XAUUSD', 'BTCUSD']);
const botState = { positions: [], tradeLog: [], signalLog: [], balance: 10000, settings: { accountSize: null, riskPercent: 10, minConfidence: 55, maxDailyLossPercent: 2, maxOpenPositions: 2, profitLockR: 2, autoTrade: false, mode: 'scalp', symbol: DEFAULT_SYMBOL }, mt5: { url: 'http://127.0.0.1:8080', connected: false, account: null, liveRouting: false, autoTradeLeaseUntil: 0 } };
const executedSignals = new Set();
const pendingSignals = new Set();
const mt5PositionState = { positions: [], lastExit: null, error: null, updatedAt: null };
const mt5TradeHistoryState = { error: null, updatedAt: 0 };
const MT5_HISTORY_CACHE_MS = 15_000;
const knownBotTickets = new Set();
const pendingExitActions = new Map();
const closingTickets = new Set();
const lastM1Evaluation = new Map();
let positionMonitorBusy = false;
let monitorM1Candles = null;
let monitorM1FetchedAt = 0;

async function mt5Call(path, method = 'GET', body = null) {
  const base = botState.mt5.url.replace(/\/$/, '');
  let res;
  try {
    res = await fetch(base + path, {
      method, signal: AbortSignal.timeout(10_000),
      headers: {
        'X-MT5-Bridge-Token': MT5_BRIDGE_TOKEN,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (error) {
    throw new MarketDataUnavailableError(
      `MT5 bridge is unreachable at ${base}. Start the bridge after logging in to MT5.`,
      { cause: error },
    );
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Mt5BridgeError(data.error || `MT5 bridge returned HTTP ${res.status}.`, res.status);
  }
  return data;
}

function signalComment(order) {
  return `bot-${order.mode}-${order.signalTime}`.slice(0, 31);
}

function recordBotSignal(order) {
  const key = mt5SignalKey(order);
  const existing = botState.signalLog.find(signal => signal.key === key);
  if (existing) return existing;

  const signal = {
    key,
    symbol: order.symbol,
    mode: order.mode,
    side: order.side,
    signalTime: Number(order.signalTime),
    entry: Number(order.entry),
    stopLoss: Number(order.stopLoss),
    takeProfit: Number(order.takeProfit),
    lots: Number(order.lots),
    comment: signalComment(order),
    status: 'not-executed',
    outcome: null,
    netProfit: null,
    ticket: null,
    createdAt: Date.now(),
  };
  botState.signalLog.push(signal);
  if (botState.signalLog.length > 200) botState.signalLog.splice(0, botState.signalLog.length - 200);
  return signal;
}

function signalFromComment(comment) {
  const match = /^bot-(scalp|sniper|swing|m1-sniper)-(\d+)$/.exec(String(comment || ''));
  return match ? { mode: match[1], signalTime: Number(match[2]) } : null;
}

function findSignalForTrade(trade) {
  const byComment = botState.signalLog.find(signal => signal.comment === trade.comment);
  if (byComment) return byComment;
  const parsed = signalFromComment(trade.comment);
  if (!parsed) return null;
  return recordBotSignal({
    symbol: trade.symbol,
    side: trade.side,
    mode: parsed.mode,
    signalTime: parsed.signalTime,
    entry: trade.entry,
    stopLoss: trade.stopLoss,
    takeProfit: trade.takeProfit,
    lots: trade.lots,
  });
}

function syncSignalWithTrade(trade, status = trade.outcome) {
  const signal = findSignalForTrade(trade);
  if (!signal) return;
  const numeric = value => value !== null && value !== undefined && Number.isFinite(Number(value))
    ? Number(value)
    : null;
  Object.assign(signal, {
    status,
    outcome: trade.outcome || null,
    ticket: Number(trade.ticket),
    entry: numeric(trade.entry) ?? signal.entry,
    stopLoss: numeric(trade.stopLoss) ?? signal.stopLoss,
    takeProfit: numeric(trade.takeProfit) ?? signal.takeProfit,
    lots: numeric(trade.lots) ?? signal.lots,
    netProfit: numeric(trade.netProfit),
    exitPrice: numeric(trade.exitPrice),
    openedAt: Number(trade.openedAt) || signal.openedAt || null,
    closedAt: Number(trade.closedAt) || null,
  });
}

async function refreshMt5TradeHistory() {
  if (Date.now() - mt5TradeHistoryState.updatedAt < MT5_HISTORY_CACHE_MS) return;
  mt5TradeHistoryState.updatedAt = Date.now();
  try {
    const result = await mt5Call('/history?symbol=XAUUSD&days=90&limit=100');
    if (!Array.isArray(result.trades)) throw new Error('MT5 bridge returned an invalid trade-history list.');
    mt5TradeHistoryState.error = null;
    for (const trade of result.trades) syncSignalWithTrade(trade);
  } catch (error) {
    mt5TradeHistoryState.error = error.message;
  }
}

function recentSignalSummary() {
  const recent = [...botState.signalLog]
    .sort((a, b) => Number(b.signalTime) - Number(a.signalTime))
    .slice(0, 5);
  const closedStatuses = new Set(['take-profit', 'stop-loss', 'profit', 'loss', 'breakeven']);
  const resolved = recent.filter(signal => closedStatuses.has(signal.status) && Number.isFinite(signal.netProfit));
  const wins = resolved.filter(signal => signal.netProfit > 0).length;
  return {
    signals: recent,
    stats: {
      resolved: resolved.length,
      wins,
      losses: resolved.filter(signal => signal.netProfit < 0).length,
      winRate: resolved.length ? Number((wins / resolved.length * 100).toFixed(1)) : null,
    },
  };
}

async function fetchJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`Market data provider returned ${res.status}`);
  return res.json();
}

function marketDataSource(symbol) {
  return symbol === 'XAUUSD'
    ? 'MT5 terminal (XAUUSD)'
    : `Binance Spot API (${SYMBOLS[symbol].feed})`;
}

async function fetchCandles(interval, symbol = DEFAULT_SYMBOL, count = 500) {
  const config = SYMBOLS[symbol];
  if (!config) throw new Error(`Unsupported symbol ${symbol}.`);
  if (symbol === 'XAUUSD') {
    const params = new URLSearchParams({
      symbol,
      tf: mt5TimeframeForInterval(interval),
      count: String(count),
    });
    return normalizeMt5Candles(await mt5Call(`/candles?${params}`));
  }
  const url = `https://api.binance.com/api/v3/klines?symbol=${config.feed}&interval=${interval}&limit=${count}`;
  const data = await fetchJson(url);
  return data.map(k => ({ time: k[0], open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5] }));
}

async function fetchMarketQuote(symbol) {
  const config = SYMBOLS[symbol];
  if (!config) throw new Error(`Unsupported symbol ${symbol}.`);
  if (symbol === 'XAUUSD') {
    const params = new URLSearchParams({ symbol });
    const quote = normalizeMt5Quote(await mt5Call(`/quote?${params}`));
    return { ...quote, source: marketDataSource(symbol), symbol };
  }
  const quote = await fetchJson(`https://api.binance.com/api/v3/ticker/bookTicker?symbol=${config.feed}`);
  const bid = Number(quote.bidPrice);
  const ask = Number(quote.askPrice);
  if (!Number.isFinite(bid) || !Number.isFinite(ask) || bid <= 0 || ask < bid) {
    throw new Error(`Market data provider returned an invalid ${symbol} quote.`);
  }
  return { bid, ask, spread: ask - bid, source: marketDataSource(symbol), symbol };
}

let calendarCache = { fetchedAt: 0, events: [] };
async function fetchEconomicCalendar() {
  const now = Date.now();
  if (now - calendarCache.fetchedAt < 10 * 60_000) {
    return { available: true, source: 'Forex Factory calendar feed', fetchedAt: calendarCache.fetchedAt, events: calendarCache.events };
  }
  try {
    const raw = await fetchJson('https://nfs.faireconomy.media/ff_calendar_thisweek.json');
    if (!Array.isArray(raw)) throw new Error('Calendar provider returned an invalid event list.');
    const events = raw
      .filter(event => ['USD', 'ALL'].includes(String(event.country || '').toUpperCase()))
      .map(event => ({
        title: String(event.title || 'Economic event'),
        currency: String(event.country || '').toUpperCase(),
        impact: String(event.impact || '').toLowerCase(),
        time: Date.parse(event.date),
      }))
      .filter(event => Number.isFinite(event.time) && ['high', 'medium', 'low'].includes(event.impact));
    calendarCache = { fetchedAt: now, events };
    return { available: true, source: 'Forex Factory calendar feed', fetchedAt: now, events };
  } catch (error) {
    return {
      available: false,
      source: 'Forex Factory calendar feed',
      fetchedAt: calendarCache.fetchedAt || null,
      events: calendarCache.events,
      error: `Economic calendar unavailable: ${error.message}`,
    };
  }
}

async function fetchDxyContext() {
  const data = await fetchJson('https://query1.finance.yahoo.com/v8/finance/chart/DX-Y.NYB?range=1mo&interval=1d');
  const result = data.chart?.result?.[0];
  const quote = result?.indicators?.quote?.[0];
  const closes = (quote?.close || []).filter(Number.isFinite);
  if (closes.length < 6) throw new Error('DXY provider returned too few valid daily closes.');
  const current = closes[closes.length - 1];
  const prior = closes[closes.length - 6];
  const changePct = ((current - prior) / prior) * 100;
  return {
    available: true,
    source: 'Yahoo Finance DX-Y.NYB daily index proxy',
    price: current,
    changePct,
    bias: changePct > 0.1 ? 'bullish' : changePct < -0.1 ? 'bearish' : 'neutral',
    period: '5 trading sessions',
  };
}

async function getBotCandles() {
  const [c15, c1h, c4h, c1d] = await Promise.all([
    fetchCandles('15m'), fetchCandles('1h'), fetchCandles('4h'), fetchCandles('1d'),
  ]);
  return { '15m': c15, '1h': c1h, '4h': c4h, '1d': c1d };
}

function setPositionMonitorError(error) {
  const message = error instanceof Error ? error.message : String(error);
  if (mt5PositionState.error !== message) console.error(`[bot] MT5 position monitor: ${message}`);
  mt5PositionState.error = message;
  mt5PositionState.updatedAt = Date.now();
}

function recordPositionExit(position, reason, closedAt = Date.now(), extra = {}) {
  mt5PositionState.lastExit = {
    status: 'closed-wait',
    ticket: Number(position.ticket),
    symbol: position.symbol,
    side: position.side,
    reason,
    netProfit: Number.isFinite(position.netProfit) ? position.netProfit : null,
    profitR: Number.isFinite(position.profitR) ? position.profitR : null,
    closedAt,
    time: closedAt,
    ...extra,
  };
}

async function getMonitorM1Candles() {
  if (!monitorM1Candles || Date.now() - monitorM1FetchedAt >= 5_000) {
    const raw = await fetchCandles('M1', 'XAUUSD', 100);
    monitorM1Candles = raw.slice(0, -1);
    monitorM1FetchedAt = Date.now();
  }
  return monitorM1Candles;
}

async function closeBotPosition(position, reason) {
  const ticketKey = String(position.ticket);
  if (closingTickets.has(ticketKey)) return false;
  const exit = pendingExitActions.get(ticketKey) || {
    status: 'close-now',
    ticket: Number(position.ticket),
    symbol: position.symbol,
    side: position.side,
    reason,
    triggeredAt: Date.now(),
    lastAttemptAt: 0,
  };
  pendingExitActions.set(ticketKey, exit);
  exit.reason = reason;
  exit.lastAttemptAt = Date.now();
  exit.error = null;
  closingTickets.add(ticketKey);
  try {
    const result = await mt5Call('/close', 'POST', { symbol: 'XAUUSD', ticket: position.ticket });
    if (result.ok !== true) throw new Error(result.error || `MT5 did not confirm closing position ${position.ticket}.`);
    pendingExitActions.delete(ticketKey);
    lastM1Evaluation.delete(ticketKey);
    recordPositionExit(position, reason, Date.now(), { triggeredAt: exit.triggeredAt, closePrice: result.price ?? null });
    return true;
  } catch (error) {
    exit.error = error.message;
    setPositionMonitorError(error);
    return false;
  } finally {
    closingTickets.delete(ticketKey);
  }
}

async function monitorMt5BotPositions() {
  if (positionMonitorBusy) return;
  positionMonitorBusy = true;
  try {
    const account = await mt5Call('/ping');
    if (account.isDemo !== true) {
      const livePositions = await mt5Call('/positions?symbol=XAUUSD');
      if (!Array.isArray(livePositions.positions)) throw new Error('MT5 bridge returned an invalid positions list.');
      mt5PositionState.positions = livePositions.positions.map(position => ({
        ...position,
        exitState: { status: 'paused', reason: 'Automated exits require a demo account.' },
      }));
      knownBotTickets.clear();
      for (const position of mt5PositionState.positions) knownBotTickets.add(String(position.ticket));
      mt5PositionState.updatedAt = Date.now();
      setPositionMonitorError(new Error('Exit automation is paused because the connected MT5 account is not a demo account.'));
      return;
    }

    const result = await mt5Call('/positions?symbol=XAUUSD');
    if (!Array.isArray(result.positions)) throw new Error('MT5 bridge returned an invalid positions list.');
    const positions = result.positions;
    const currentTickets = new Set(positions.map(position => String(position.ticket)));
    for (const ticket of knownBotTickets) {
      if (currentTickets.has(ticket)) continue;
      const previous = mt5PositionState.positions.find(position => String(position.ticket) === ticket);
      if (previous && mt5PositionState.lastExit?.ticket !== Number(ticket)) {
        recordPositionExit(previous, 'Position closed in MT5 (stop-loss, take-profit, or manual close)');
      }
      pendingExitActions.delete(ticket);
      lastM1Evaluation.delete(ticket);
    }

    let closedM1 = null;
    if (positions.length) {
      try {
        closedM1 = await getMonitorM1Candles();
      } catch (error) {
        setPositionMonitorError(error);
      }
    }

    const active = [];
    for (const position of positions) {
      const ticketKey = String(position.ticket);
      const pending = pendingExitActions.get(ticketKey);
      if (pending) {
        if (Date.now() - pending.lastAttemptAt >= 1_000) {
          if (await closeBotPosition(position, pending.reason)) continue;
        }
        active.push({ ...position, exitState: pendingExitActions.get(ticketKey) || pending });
        continue;
      }

      if (Number.isFinite(position.profitR) && position.profitR >= botState.settings.profitLockR) {
        if (await closeBotPosition(position, `Net profit-lock reached ${botState.settings.profitLockR}R`)) continue;
        active.push({ ...position, exitState: pendingExitActions.get(ticketKey) });
        continue;
      }

      const latestM1 = closedM1?.[closedM1.length - 1];
      if (latestM1 && latestM1.time > (lastM1Evaluation.get(ticketKey) || 0)
        && latestM1.time + 60_000 > Number(position.time)) {
        lastM1Evaluation.set(ticketKey, latestM1.time);
        const exit = classifyM1Exit(position, closedM1);
        if (exit && await closeBotPosition(position, exit.reason)) continue;
      }
      active.push({ ...position, exitState: { status: 'hold' } });
    }

    knownBotTickets.clear();
    for (const position of active) knownBotTickets.add(String(position.ticket));
    mt5PositionState.positions = active;
    mt5PositionState.updatedAt = Date.now();
    if ((closedM1 || positions.length === 0) && !active.some(position => position.exitState?.error)) {
      mt5PositionState.error = null;
    }
  } catch (error) {
    setPositionMonitorError(error);
  } finally {
    positionMonitorBusy = false;
  }
}

const TF_ALIASES = {
  M1: { mt5: 'M1', feed: '1m' },
  M5: { mt5: 'M5', feed: '5m' },
  M15: { mt5: 'M15', feed: '15m' },
  '15M': { mt5: 'M15', feed: '15m' },
  H1: { mt5: 'H1', feed: '1h' },
  '1H': { mt5: 'H1', feed: '1h' },
  H4: { mt5: 'H4', feed: '4h' },
  '4H': { mt5: 'H4', feed: '4h' },
  D1: { mt5: 'D1', feed: '1d' },
  '1D': { mt5: 'D1', feed: '1d' },
};

route('GET', '/api/bot/candles', 'read', async (req, res, u, p, q) => {
  const interval = String(q.get('interval') || 'M5').toUpperCase();
  const symbol = String(q.get('symbol') || botState.settings.symbol || DEFAULT_SYMBOL).toUpperCase();
  const timeframe = TF_ALIASES[interval];
  if (!timeframe) return fail(res, 400, `unsupported interval ${interval}`);
  if (!BOT_SYMBOLS.has(symbol)) return fail(res, 400, `unsupported symbol ${symbol}`);
  const candles = await fetchCandles(timeframe.feed, symbol);
  return { symbol, interval, candles, source: marketDataSource(symbol) };
});

route('GET', '/api/bot/context/calendar', 'read', async () => fetchEconomicCalendar());

route('GET', '/api/bot/context/dxy', 'read', async () => {
  try {
    return await fetchDxyContext();
  } catch (error) {
    return {
      available: false,
      source: 'Yahoo Finance DX-Y.NYB daily index proxy',
      error: `DXY data unavailable: ${error.message}`,
    };
  }
});

route('POST', '/api/bot/mt5/connect', 'write', async (req, res) => {
  return fail(res, 410, 'MT5 authentication and broker connection are disabled for manual analysis.');
});

route('POST', '/api/bot/mt5/routing', 'admin', async (req, res) => {
  const b = await readBody(req);
  if (typeof b.enabled !== 'boolean') return fail(res, 400, 'enabled must be true or false.');
  if (!b.enabled) {
    botState.settings.autoTrade = false;
    botState.mt5.autoTradeLeaseUntil = 0;
    return { ok: true, autoTrade: false };
  }
  if (String(b.symbol || '').toUpperCase() !== 'XAUUSD') {
    return fail(res, 400, 'Automatic MT5 execution is limited to XAUUSD.');
  }
  const account = await mt5Call('/ping');
  if (account.isDemo !== true) {
    botState.settings.autoTrade = false;
    botState.mt5.autoTradeLeaseUntil = 0;
    return fail(res, 403, 'Automatic execution is disabled unless the connected MT5 account is explicitly identified as demo.');
  }
  if (account.tradingAllowed !== true) {
    botState.settings.autoTrade = false;
    botState.mt5.autoTradeLeaseUntil = 0;
    return fail(res, 403, 'Enable MT5 Algo Trading manually and confirm the account permits expert trading before starting auto-scan.');
  }
  botState.settings.autoTrade = true;
  botState.mt5.autoTradeLeaseUntil = Date.now() + 90_000;
  botState.mt5.account = { server: account.server, isDemo: true };
  return {
    ok: true,
    autoTrade: true,
    account: botState.mt5.account,
    riskPercent: botState.settings.riskPercent,
    maxDailyLossPercent: botState.settings.maxDailyLossPercent,
    maxOpenPositions: botState.settings.maxOpenPositions,
  };
});

route('GET', '/api/bot/mt5/positions', 'read', async (req, res, u, p, q) => {
  await refreshMt5TradeHistory();
  for (const position of mt5PositionState.positions) syncSignalWithTrade(position, 'open');
  const recent = recentSignalSummary();
  return {
    positions: mt5PositionState.positions,
    lastExit: mt5PositionState.lastExit,
    error: mt5PositionState.error,
    updatedAt: mt5PositionState.updatedAt,
    signals: recent.signals,
    signalStats: recent.stats,
    historyError: mt5TradeHistoryState.error,
  };
});

route('POST', '/api/bot/signals', 'read', async (req, res) => {
  const { order } = await readBody(req);
  if (!order || order.action !== 'enter') return fail(res, 400, 'A confirmed entry signal is required.');
  const symbol = String(order.symbol || '').toUpperCase();
  const side = String(order.side || '').toLowerCase();
  const mode = String(order.mode || '');
  const signalTime = Number(order.signalTime);
  const entry = Number(order.entry);
  const stopLoss = Number(order.stopLoss);
  const takeProfit = Number(order.takeProfit);
  const lots = Number(order.lots);
  if (!BOT_SYMBOLS.has(symbol) || !['buy', 'sell'].includes(side)
    || !['scalp', 'sniper', 'swing', 'm1-sniper'].includes(mode)
    || !Number.isSafeInteger(signalTime) || signalTime <= 0
    || ![entry, stopLoss, takeProfit, lots].every(Number.isFinite)
    || entry <= 0 || stopLoss <= 0 || takeProfit <= 0 || lots <= 0) {
    return fail(res, 400, 'The entry signal contains invalid market, side, timing, price, or size details.');
  }
  if (side === 'buy' ? !(stopLoss < entry && entry < takeProfit) : !(takeProfit < entry && entry < stopLoss)) {
    return fail(res, 400, 'The entry, stop loss, and take profit do not form a valid directional setup.');
  }
  return { ok: true, signal: recordBotSignal({ ...order, symbol, side, mode, signalTime, entry, stopLoss, takeProfit, lots }) };
});

route('GET', '/api/bot/mt5/symbol-info', 'read', async (req, res, u, p, q) => {
  return fail(res, 410, 'MT5 symbol access is disabled.');
});

route('POST', '/api/bot/mt5/close', 'admin', async (req, res) => {
  const b = await readBody(req);
  const ticket = Number(b.ticket);
  if (!Number.isSafeInteger(ticket) || ticket <= 0) return fail(res, 400, 'A valid bot position ticket is required.');
  const position = mt5PositionState.positions.find(item => Number(item.ticket) === ticket);
  if (!position) return fail(res, 404, 'That bot-owned MT5 position is not currently open.');
  if (await closeBotPosition(position, 'Manual close requested from bot dashboard')) {
    mt5PositionState.positions = mt5PositionState.positions.filter(item => Number(item.ticket) !== ticket);
    return { ok: true, lastExit: mt5PositionState.lastExit };
  }
  return fail(res, 502, mt5PositionState.error || 'MT5 did not confirm closing this position.');
});

route('POST', '/api/bot/mt5/modify', 'write', async (req, res) => {
  return fail(res, 410, 'Automatic MT5 modification is disabled.');
});

route('GET', '/api/bot/quote', 'read', async (req, res, u, p, q) => {
  const symbol = String(q.get('symbol') || botState.settings.symbol || DEFAULT_SYMBOL).toUpperCase();
  if (!BOT_SYMBOLS.has(symbol)) return fail(res, 400, `unsupported symbol ${symbol}`);
  return fetchMarketQuote(symbol);
});

route('POST', '/api/bot/analyze', 'read', async (req, res) => {
  const b = await readBody(req);
  const candles = b.timeframes; // { '15m': [...], '1h': [...] }
  if (!candles || typeof candles !== 'object') return fail(res, 400, 'timeframes object required');
  const symbol = String(b.symbol ?? botState.settings.symbol ?? DEFAULT_SYMBOL).toUpperCase();
  if (!BOT_SYMBOLS.has(symbol)) return fail(res, 400, `unsupported symbol ${symbol}`);
  const [calendar, dxy, marketQuote] = await Promise.all([
    fetchEconomicCalendar(),
    fetchDxyContext().catch(error => ({ available: false, error: `DXY data unavailable: ${error.message}` })),
    fetchMarketQuote(symbol),
  ]);
  const report = await import('./public/bot-engine.js');
  const mode = b.mode ?? botState.settings.mode;
  const options = {
    timeframes: Object.entries(candles).map(([label, cs]) => ({ label, candles: cs })),
    riskPercent: Number(b.riskPercent ?? botState.settings.riskPercent),
    accountBalance: Number(b.accountBalance ?? botState.balance),
    mode,
    spread: marketQuote.spread,
    marketQuote,
    events: calendar.events,
    newsConfirmed: b.newsConfirmed === true,
    minConfidence: Number(b.minConfidence ?? botState.settings.minConfidence),
    symbol,
    marketContext: { calendarAvailable: calendar.available, dxy },
  };
  return mode === 'm1-sniper'
    ? report.generateM1SniperSignal(options)
    : report.generateSignal(options);
});

route('GET', '/api/bot/state', 'read', () => ({
  ...botState,
  stats: (() => {
    const closed = botState.tradeLog;
    const wins = closed.filter(t => t.pnl > 0).length;
    return {
      balance: +botState.balance.toFixed(2),
      openPositions: botState.positions.length + mt5PositionState.positions.length,
      totalTrades: closed.length,
      winRate: closed.length ? +(wins / closed.length * 100).toFixed(1) : 0,
      realizedPnl: +closed.reduce((s, t) => s + t.pnl, 0).toFixed(2),
    };
  })(),
}));

route('POST', '/api/bot/execute', 'admin', async (req, res) => {
  const b = await readBody(req);
  const order = b.order;
  if (!botState.settings.autoTrade || botState.mt5.autoTradeLeaseUntil < Date.now()) {
    return fail(res, 409, 'Demo auto-trading is off or its browser heartbeat expired. Enable it again from the bot page.');
  }

  const quote = await fetchMarketQuote('XAUUSD');
  let validation;
  try {
    validation = validateMt5AutoOrder(order, quote);
  } catch (error) {
    return fail(res, 400, error.message);
  }
  if (mt5PositionState.lastExit && Number(order.signalTime) <= mt5PositionState.lastExit.time) {
    return fail(res, 409, 'Wait for a fresh signal candle that formed after the previous trade closed.');
  }
  const key = mt5SignalKey(order);
  if (executedSignals.has(key)) return { ok: true, duplicate: true, message: 'This signal candle was already submitted.' };
  if (pendingSignals.has(key)) return { ok: true, duplicate: true, message: 'This signal is already being submitted.' };

  pendingSignals.add(key);
  try {
    const account = await mt5Call('/ping');
    if (account.isDemo !== true) {
      botState.settings.autoTrade = false;
      botState.mt5.autoTradeLeaseUntil = 0;
      return fail(res, 403, 'The connected MT5 account is not a demo account; auto-trading has been disabled.');
    }
    if (account.tradingAllowed !== true) {
      botState.settings.autoTrade = false;
      botState.mt5.autoTradeLeaseUntil = 0;
      return fail(res, 403, 'MT5 trading permission was disabled; auto-trading has been stopped.');
    }
    let result;
    try {
      result = await mt5Call('/order', 'POST', {
        symbol: order.symbol,
        side: order.side,
        lots: order.lots,
        entry: validation.price,
        stopLoss: order.stopLoss,
        takeProfit: order.takeProfit,
        riskPercent: botState.settings.riskPercent,
        comment: `bot-${order.mode}-${order.signalTime}`.slice(0, 31),
      });
    } catch (error) {
      if (error instanceof Mt5BridgeError && error.status === 409 && /signal.*already/i.test(error.message)) {
        executedSignals.add(key);
        return { ok: true, duplicate: true, message: 'This signal candle was already submitted to MT5.' };
      }
      throw error;
    }
    executedSignals.add(key);
    mt5PositionState.lastExit = null;
    const signal = recordBotSignal(order);
    syncSignalWithTrade({
      ...signal,
      comment: signal.comment,
      ticket: result.ticket,
      entry: result.price,
      lots: result.volume,
      netProfit: null,
    }, 'open');
    return {
      ok: true,
      ticket: result.ticket,
      price: result.price,
      lots: result.volume,
      riskAmount: result.riskAmount,
      side: result.side,
      symbol: order.symbol,
      message: `Demo order opened: ${order.symbol} ${result.side} ${result.volume} lots.`,
    };
  } finally {
    pendingSignals.delete(key);
  }
});

route('POST', '/api/bot/tick', 'write', async (req, res) => {
  const b = await readBody(req);
  const symbol = String(b.symbol || botState.settings.symbol || DEFAULT_SYMBOL).toUpperCase();
  const price = Number(b.price);
  if (!BOT_SYMBOLS.has(symbol)) return fail(res, 400, `unsupported symbol ${symbol}`);
  if (!Number.isFinite(price) || price <= 0) return fail(res, 400, 'A positive price is required.');
  const time = Number(b.time) || Date.now();
  const stillOpen = [];
  const closed = [];
  for (const pos of botState.positions) {
    if (pos.symbol !== symbol) {
      stillOpen.push(pos);
      continue;
    }
    const hitStop = pos.side === 'buy' ? price <= pos.stopLoss : price >= pos.stopLoss;
    const hitTarget = pos.side === 'buy' ? price >= pos.takeProfit : price <= pos.takeProfit;
    if (hitStop || hitTarget) {
      const exit = hitTarget ? pos.takeProfit : pos.stopLoss;
      const move = (exit - pos.entry) * (pos.side === 'buy' ? 1 : -1);
      const contractSize = pos.contractSize ?? SYMBOLS[symbol].contractSize;
      const pnl = move * contractSize * (pos.lots ?? 0.01) - 7 * (pos.lots ?? 0.01) * 2;
      botState.balance += pnl;
      const done = { ...pos, exit, exitTime: time, pnl: +pnl.toFixed(2), outcome: hitTarget ? 'take-profit' : 'stop-loss' };
      botState.tradeLog.push(done);
      closed.push(done);
    } else stillOpen.push(pos);
  }
  botState.positions = stillOpen;
  return { closed, open: stillOpen.length, balance: +botState.balance.toFixed(2) };
});

route('POST', '/api/bot/settings', 'write', async (req, res) => {
  const b = await readBody(req);
  if (b.riskPercent !== undefined) {
    const riskPercent = Number(b.riskPercent);
    if (!Number.isFinite(riskPercent) || riskPercent < 0.5 || riskPercent > 10) {
      return fail(res, 400, 'Risk per setup must be between 0.5% and 10%.');
    }
    botState.settings.riskPercent = riskPercent;
  }
  if (b.accountSize !== undefined) {
    const accountSize = Number(b.accountSize);
    if (!Number.isFinite(accountSize) || accountSize <= 0) return fail(res, 400, 'Account size must be a positive number.');
    botState.settings.accountSize = accountSize;
  }
  if (b.minConfidence !== undefined) {
    const minConfidence = Number(b.minConfidence);
    if (!Number.isFinite(minConfidence) || minConfidence < 1 || minConfidence > 100) {
      return fail(res, 400, 'Minimum confidence must be between 1 and 100.');
    }
    botState.settings.minConfidence = minConfidence;
  }
  if (b.maxDailyLossPercent !== undefined && Number(b.maxDailyLossPercent) !== 2) {
    return fail(res, 400, 'The automatic MT5 daily loss limit is fixed at 2%.');
  }
  if (b.profitLockR !== undefined) {
    const profitLockR = Number(b.profitLockR);
    if (!Number.isFinite(profitLockR) || profitLockR < 0.5 || profitLockR > 10) {
      return fail(res, 400, 'Profit-lock target must be between 0.5R and 10R.');
    }
    botState.settings.profitLockR = profitLockR;
  }
  if (['scalp', 'sniper', 'swing', 'm1-sniper'].includes(b.mode)) botState.settings.mode = b.mode;
  if (typeof b.symbol === 'string') {
    const symbol = b.symbol.toUpperCase();
    if (!BOT_SYMBOLS.has(symbol)) return fail(res, 400, `unsupported symbol ${symbol}`);
    botState.settings.symbol = symbol;
  }
  return { ok: true, settings: botState.settings };
});

/* ---------------- Sleep & Daily Behavior Tracker API ---------------- */
route('GET', '/api/tracker/sleep', null, async (req, res, u, p, q) => {
  const from = q.get('from') || undefined;
  const to = q.get('to') || undefined;
  const limit = q.get('limit') ? Number(q.get('limit')) : 100;
  return Tracker.getSleepLogs({ from, to, limit });
});

route('GET', '/api/tracker/sleep/:date', null, async (req, res, u, p) => {
  const log = Tracker.getSleepLogByDate(p.date);
  if (!log) return fail(res, 404, 'Sleep log not found for date.');
  return log;
});

route('POST', '/api/tracker/sleep', null, async (req, res) => {
  const b = await readBody(req);
  const log = Tracker.saveSleepLog(b);
  json(res, 201, log);
});

route('DELETE', '/api/tracker/sleep/:id', null, async (req, res, u, p) => {
  return Tracker.deleteSleepLog(Number(p.id));
});

route('GET', '/api/tracker/behavior', null, async (req, res, u, p, q) => {
  const from = q.get('from') || undefined;
  const to = q.get('to') || undefined;
  const limit = q.get('limit') ? Number(q.get('limit')) : 100;
  return Tracker.getBehaviorLogs({ from, to, limit });
});

route('GET', '/api/tracker/behavior/:date', null, async (req, res, u, p) => {
  const log = Tracker.getBehaviorLogByDate(p.date);
  if (!log) return fail(res, 404, 'Behavior log not found for date.');
  return log;
});

route('POST', '/api/tracker/behavior', null, async (req, res) => {
  const b = await readBody(req);
  const log = Tracker.saveBehaviorLog(b);
  json(res, 201, log);
});

route('DELETE', '/api/tracker/behavior/:id', null, async (req, res, u, p) => {
  return Tracker.deleteBehaviorLog(Number(p.id));
});

route('GET', '/api/tracker/habits', null, async (req, res, u, p, q) => {
  const date = q.get('date');
  if (date) {
    return Tracker.getHabitsForDate(date);
  }
  return Tracker.getAllHabits(false);
});

route('POST', '/api/tracker/habits', null, async (req, res) => {
  const b = await readBody(req);
  const habit = Tracker.createHabit(b);
  json(res, 201, habit);
});

route('POST', '/api/tracker/habits/toggle', null, async (req, res) => {
  const b = await readBody(req);
  const resToggle = Tracker.toggleHabitCompletion(Number(b.habitId), String(b.date), b.completed !== false);
  return resToggle;
});

route('GET', '/api/tracker/streaks', null, async () => {
  return Tracker.getHabitStreaks();
});

route('GET', '/api/tracker/correlations', null, async (req, res, u, p, q) => {
  const days = q.get('days') ? Number(q.get('days')) : 60;
  return Tracker.analyzeCorrelations(days);
});

route('POST', '/api/tracker/seed-demo', null, async (req, res) => {
  const b = await readBody(req);
  const days = b.days ? Number(b.days) : 14;
  const out = Tracker.seedDemoData(days);
  return out;
});

/* ---------------- Hospital Level 5 Website Generator Bot API ---------------- */
route('GET', '/api/hospital/defaults', null, async () => {
  return {
    defaults: HospitalBot.LEVEL_5_DEFAULTS,
    departments: HospitalBot.LEVEL_5_DEPARTMENTS,
    specialists: HospitalBot.SAMPLE_SPECIALISTS,
  };
});

route('POST', '/api/hospital/generate', null, async (req, res) => {
  const options = await readBody(req);
  const bundle = HospitalBot.generateHospitalWebsite(options);
  json(res, 200, bundle);
});

/* ---------------- Hospital management records ---------------- */
route('GET', '/api/hospital/dashboard', null, async () => Hospital.hospitalDashboard());
route('GET', '/api/hospital/:type', null, async (req, res, u, p) => Hospital.listHospitalRecords(p.type));
route('GET', '/api/hospital/:type/:id', null, async (req, res, u, p) => Hospital.getHospitalRecord(p.type, p.id));
route('POST', '/api/hospital/:type', null, async (req, res, u, p) => {
  const out = Hospital.createHospitalRecord(p.type, await readBody(req));
  json(res, 201, out);
});
route('PUT', '/api/hospital/:type/:id', null, async (req, res, u, p) => {
  return Hospital.updateHospitalRecord(p.type, p.id, await readBody(req));
});
route('DELETE', '/api/hospital/:type/:id', null, async (req, res, u, p) => {
  return Hospital.deleteHospitalRecord(p.type, p.id);
});

/* ---------------- static files ---------------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };
function serveStatic(req, res, urlPath) {
  const raw = String(urlPath || '/').split('?')[0];
  let safe = path.normalize(decodeURIComponent(raw)).replace(/^([/\\])+/, '');
  if (!safe || safe === '.' || safe.endsWith('/')) safe = 'index.html';
  const file = path.join(PUBLIC, safe);
  if (!file.startsWith(PUBLIC)) return fail(res, 403, 'Forbidden');
  fs.readFile(file, (err, data) => {
    if (err) {
      if (urlPath !== '/' && !urlPath.includes('.')) return fs.readFile(path.join(PUBLIC, 'index.html'), (e2, d2) => e2 ? fail(res, 404, 'Not found') : res.writeHead(200, { 'Content-Type': MIME['.html'] }).end(d2));
      return fail(res, 404, 'Not found');
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
}

/* ---------------- server ---------------- */
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const pathname = url.pathname;

  if (!pathname.startsWith('/api/')) return serveStatic(req, res, pathname);

  const match = routes.find(r => r.method === req.method && r.re.test(pathname));
  if (!match && pathname !== '/api/login') return fail(res, 404, 'Unknown endpoint.');

  // login is the only unauthenticated endpoint
  if (pathname === '/api/login') {
    try {
      const body = await readBody(req);
      const ip = req.socket.remoteAddress || 'local';
      if (rateLimit(`${ip}:${body.username || ''}`)) return fail(res, 429, 'Too many attempts. Try again in a few minutes.');
      const u = S.findUserByUsername(String(body.username || '').trim().toLowerCase());
      if (!u || !u.active || !verifyPassword(body.password, u)) return fail(res, 401, 'Invalid username or password.');
      const sid = crypto.randomBytes(32).toString('hex');
      sessions.set(sid, { userId: u.id, expires: Date.now() + SESSION_TTL });
      S.audit(u.id, 'LOGIN', 'user', u.id, {});
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Set-Cookie': `sid=${sid}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_TTL / 1000}`, 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify({ user: S.publicUser(u) }));
    } catch (e) { return fail(res, 400, e.message); }
  }

  let user = null;
  if (match.perm) {
    const sess = getSession(req);
    if (!sess) return fail(res, 401, 'Not authenticated.');
    user = S.get('SELECT * FROM users WHERE id=? AND active=1', sess.userId);
    if (!user) return fail(res, 401, 'Session user no longer valid.');
    if (!CAN[match.perm].includes(user.role)) return fail(res, 403, 'You do not have permission to perform this action.');
  } else {
    const sess = getSession(req);
    if (sess) user = S.get('SELECT * FROM users WHERE id=? AND active=1', sess.userId);
  }

  const m = match.re.exec(pathname);
  const params = Object.fromEntries(match.keys.map((k, i) => [k, m[i + 1]]));
  const query = new URLSearchParams(url.search);
  try {
    const out = await match.handler(req, res, user, params, query);
    if (!res.writableEnded) json(res, 200, out);
  } catch (e) {
    if (e instanceof S.ConflictError) return fail(res, 409, e.message, e.details || {});
    if (e instanceof S.ValidationError || e instanceof Tracker.ValidationError) return fail(res, 400, e.message);
    if (e instanceof Hospital.HospitalValidationError) return fail(res, 400, e.message);
    if (e instanceof Hospital.HospitalNotFoundError) return fail(res, 404, e.message);
    if (e instanceof S.NotFoundError || e instanceof Tracker.NotFoundError) return fail(res, 404, e.message);
    if (e instanceof MarketDataUnavailableError) return fail(res, 503, e.message);
    if (e instanceof Mt5BridgeError) return fail(res, e.status, e.message);
    console.error('[billing] handler error:', e);
    fail(res, 500, 'Internal server error.');
  }
});

/* graceful shutdown: close an open business day so the ledger never ends half-posted */
function shutdown() {
  try { S.db.close?.(); } catch { /* ignore */ }
  try { Tracker.db.close?.(); } catch { /* ignore */ }
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

ensureBootAdmin();
S.syncNextDay();
const positionMonitorTimer = setInterval(() => { void monitorMt5BotPositions(); }, 1_000);
positionMonitorTimer.unref();
server.listen(PORT, () => {
  const school = S.getSchool();
  console.log(`[billing] ${school.name} v${school.version} listening on http://localhost:${PORT}`);
  console.log(`[billing] data file: ${S.DB_PATH}`);
  void monitorMt5BotPositions();
});
