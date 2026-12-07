/* Data store + billing domain rules (double-entry ledger, invoices, payments, scholarships). */
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DATA_DIR = process.env.BILLING_DATA_DIR || path.join(ROOT, 'data');
export const DB_PATH = path.join(DATA_DIR, 'billing.db');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
fs.mkdirSync(BACKUP_DIR, { recursive: true });

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

export class ConflictError extends Error { constructor(m, d) { super(m); this.details = d; } }
export class ValidationError extends Error { }
export class NotFoundError extends Error { }

/* ---------------- schema ---------------- */
db.exec(`
CREATE TABLE IF NOT EXISTS school (id INTEGER PRIMARY KEY CHECK (id = 1), name TEXT, motto TEXT, address TEXT, phone TEXT, version TEXT, term_id INTEGER);
CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('admin','accountant','clerk','viewer')), salt TEXT NOT NULL, hash TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS terms (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, start_date TEXT NOT NULL, end_date TEXT NOT NULL, closed INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS periods (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE, label TEXT NOT NULL, start_date TEXT NOT NULL, end_date TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS classes (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, level INTEGER NOT NULL DEFAULT 1, room TEXT DEFAULT '', teacher TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS students (id INTEGER PRIMARY KEY AUTOINCREMENT, adm TEXT NOT NULL UNIQUE, name TEXT NOT NULL, class_id INTEGER NOT NULL REFERENCES classes(id), dob TEXT DEFAULT '', gender TEXT DEFAULT '', address TEXT DEFAULT '', status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')), enrolled_on TEXT NOT NULL, prev_balance REAL NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS guardians (id INTEGER PRIMARY KEY AUTOINCREMENT, student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE, name TEXT NOT NULL, relation TEXT DEFAULT 'Guardian', phone TEXT DEFAULT '', email TEXT DEFAULT '', is_primary INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS funds (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, description TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS fee_items (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, category TEXT DEFAULT 'Tuition', taxable INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS fee_schedules (id INTEGER PRIMARY KEY AUTOINCREMENT, fee_item_id INTEGER NOT NULL REFERENCES fee_items(id), term_id INTEGER NOT NULL REFERENCES terms(id), amount REAL NOT NULL, fund_id INTEGER NOT NULL REFERENCES funds(id), UNIQUE (fee_item_id, term_id));
CREATE TABLE IF NOT EXISTS invoices (id INTEGER PRIMARY KEY AUTOINCREMENT, number TEXT UNIQUE NOT NULL, student_id INTEGER NOT NULL REFERENCES students(id), term_id INTEGER NOT NULL REFERENCES terms(id), period_id INTEGER NOT NULL REFERENCES periods(id), status TEXT NOT NULL DEFAULT 'issued' CHECK (status IN ('issued','cancelled')), total REAL NOT NULL DEFAULT 0, periodized INTEGER NOT NULL DEFAULT 1, created_by INTEGER, created_at TEXT NOT NULL, cancelled_reason TEXT, next_due TEXT);
CREATE TABLE IF NOT EXISTS invoice_lines (id INTEGER PRIMARY KEY AUTOINCREMENT, invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE, fee_item_id INTEGER REFERENCES fee_items(id), description TEXT NOT NULL, amount REAL NOT NULL, fund_id INTEGER NOT NULL REFERENCES funds(id));
CREATE TABLE IF NOT EXISTS invoice_installments (id INTEGER PRIMARY KEY AUTOINCREMENT, invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE, period_id INTEGER NOT NULL REFERENCES periods(id), amount REAL NOT NULL, due_date TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS payments (id INTEGER PRIMARY KEY AUTOINCREMENT, receipt TEXT UNIQUE NOT NULL, invoice_id INTEGER NOT NULL REFERENCES invoices(id), student_id INTEGER NOT NULL, amount REAL NOT NULL, method TEXT NOT NULL DEFAULT 'Cash', account_id INTEGER, fund_id INTEGER, reference TEXT DEFAULT '', paid_on TEXT NOT NULL, posted_at TEXT NOT NULL, user_id INTEGER, reversed INTEGER NOT NULL DEFAULT 0, reversal_of INTEGER, reversed_reason TEXT);
CREATE TABLE IF NOT EXISTS ledger (id INTEGER PRIMARY KEY AUTOINCREMENT, student_id INTEGER NOT NULL REFERENCES students(id), ref_type TEXT NOT NULL, ref_id INTEGER, description TEXT NOT NULL, debit REAL NOT NULL DEFAULT 0, credit REAL NOT NULL DEFAULT 0, type TEXT NOT NULL, period_id INTEGER REFERENCES periods(id), fund_id INTEGER REFERENCES funds(id), account_id INTEGER REFERENCES accounts(id), posted_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS scholarships (id INTEGER PRIMARY KEY AUTOINCREMENT, student_id INTEGER NOT NULL REFERENCES students(id), fee_item_id INTEGER REFERENCES fee_items(id), type TEXT NOT NULL, value REAL NOT NULL, reason TEXT, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, term_id INTEGER);
CREATE TABLE IF NOT EXISTS accounts (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, kind TEXT DEFAULT 'bank', opening REAL NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS expenses (id INTEGER PRIMARY KEY AUTOINCREMENT, fund_id INTEGER NOT NULL REFERENCES funds(id), description TEXT NOT NULL, amount REAL NOT NULL, category TEXT DEFAULT 'Other', spent_on TEXT NOT NULL, user_id INTEGER, period_id INTEGER);
CREATE TABLE IF NOT EXISTS business_days (id INTEGER PRIMARY KEY AUTOINCREMENT, opened_on TEXT NOT NULL, closed_on TEXT, status TEXT NOT NULL DEFAULT 'open', summary TEXT, user_id INTEGER);
CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, action TEXT NOT NULL, entity TEXT, entity_id INTEGER, details TEXT, at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_ledger_student ON ledger(student_id);
CREATE INDEX IF NOT EXISTS idx_payments_invoice ON payments(invoice_id);
`);

/* ---------------- generic helpers ---------------- */
export const all = (sql, ...a) => db.prepare(sql).all(...a);
export const get = (sql, ...a) => db.prepare(sql).get(...a);
export const run = (sql, ...a) => db.prepare(sql).run(...a);
const now = () => new Date().toISOString();
const today = () => new Date().toISOString().slice(0, 10);
const r2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

export function insert(table, row) {
  const cols = Object.keys(row);
  const stmt = db.prepare(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`);
  const res = stmt.run(...cols.map(c => row[c]));
  return { ...row, id: Number(res.lastInsertRowid) };
}

export function del(table, id, col = 'id') { db.prepare(`DELETE FROM ${table} WHERE ${col}=?`).run(id); }

export function audit(userId, action, entity, entityId, details = {}) {
  insert('audit', { user_id: userId ?? null, action, entity: entity || '', entity_id: entityId ?? 0, details: JSON.stringify(details), at: now() });
}

/* ---------------- school / seed ---------------- */
export const getSchool = () => get('SELECT * FROM school WHERE id=1');
export function updateSchool(patch) {
  const cols = Object.keys(patch);
  if (cols.length) run(`UPDATE school SET ${cols.map(c => `${c}=?`).join(',')} WHERE id=1`, ...cols.map(c => patch[c]));
  return getSchool();
}
export const findUserByUsername = (u) => get('SELECT * FROM users WHERE username=?', u);
export const insertUser = (u) => insert('users', { ...u, active: 1, created_at: now() });
export const countUsers = () => get('SELECT COUNT(*) AS n FROM users').n;
export const publicUser = (u) => ({ id: u.id, username: u.username, name: u.name, role: u.role, active: !!u.active });
export const getTerm = (id) => get('SELECT * FROM terms WHERE id=?', id);
export const activeTerm = () => { const s = getSchool(); return s.term_id ? getTerm(s.term_id) : null; };

function seed() {
  if (get('SELECT id FROM school WHERE id=1')) return;
  const year = new Date().getFullYear();
  db.exec('BEGIN');
  try {
    insert('school', { id: 1, name: 'Riverside Academy', motto: 'Knowledge • Integrity • Service', address: '12 River Road, Springfield', phone: '+1 555 0100', version: '2.0.0' });
    ['Sept–Dec', 'Jan–Mar', 'Apr–Jun', 'Jul–Aug'].forEach((label, i) => {
      const starts = [`${year}-09-01`, `${year + 1}-01-01`, `${year + 1}-04-01`, `${year + 1}-07-01`];
      const ends = [`${year}-12-31`, `${year + 1}-03-31`, `${year + 1}-06-30`, `${year + 1}-08-31`];
      insert('periods', { label, code: `${year}-P${i + 1}`, start_date: starts[i], end_date: ends[i] });
    });
    insert('terms', { name: 'Term 1', start_date: `${year}-09-01`, end_date: `${year}-12-20`, closed: 0, created_at: now() });
    insert('terms', { name: 'Term 2', start_date: `${year + 1}-01-08`, end_date: `${year + 1}-03-31`, closed: 0, created_at: now() });
    insert('terms', { name: 'Term 3', start_date: `${year + 1}-04-08`, end_date: `${year + 1}-07-10`, closed: 0, created_at: now() });
    ['Grade 1', 'Grade 2', 'Grade 3', 'Grade 4', 'Grade 5', 'Grade 6', 'Grade 7', 'Grade 8'].forEach((name, i) => insert('classes', { name, level: i + 1, room: `R${101 + i}`, teacher: '' }));
    insert('funds', { code: 'TUITION', name: 'Tuition Fund', description: 'Core teaching & staff' });
    insert('funds', { code: 'TRANSPORT', name: 'Transport Fund', description: 'Buses & fuel' });
    insert('funds', { code: 'MEALS', name: 'Lunch Program', description: 'Kitchen & food' });
    insert('funds', { code: 'CAPITAL', name: 'Capital Projects', description: 'Buildings & equipment' });
    const fees = [
      ['TUI', 'Tuition', 'Tuition', 1], ['LUN', 'Lunch', 'Meals', 3], ['TRN', 'Transport', 'Transport', 2],
      ['DEV', 'Development Levy', 'Levy', 1], ['EXM', 'Exam Fee', 'Academic', 1], ['UNI', 'Uniform', 'Supplies', 4], ['BKS', 'Books & Stationery', 'Supplies', 4],
    ];
    const feeIds = {};
    fees.forEach(([code, name, category, fund]) => { feeIds[code] = insert('fee_items', { code, name, category, taxable: 0 }).id; });
    const term1 = get('SELECT * FROM terms WHERE name=?', 'Term 1').id;
    const tuitionRates = [[1, 210], [2, 235], [3, 260], [4, 285], [5, 310], [6, 335], [7, 360], [8, 385]];
    // non-tuition items are flat for the term
    insert('fee_schedules', { fee_item_id: feeIds.DEV, term_id: term1, amount: 40, fund_id: 4 });
    insert('fee_schedules', { fee_item_id: feeIds.EXM, term_id: term1, amount: 15, fund_id: 1 });
    insert('fee_schedules', { fee_item_id: feeIds.LUN, term_id: term1, amount: 70, fund_id: 3 });
    insert('fee_schedules', { fee_item_id: feeIds.TRN, term_id: term1, amount: 55, fund_id: 2 });
    // tuition is tiered per grade, stored as separate per-level fee items
    tuitionRates.forEach(([level, rate]) => {
      const item = insert('fee_items', { code: `T${level}`, name: `Tuition (Grade ${level})`, category: 'Tuition', taxable: 0 });
      insert('fee_schedules', { fee_item_id: item.id, term_id: term1, amount: rate, fund_id: 1 });
    });
    insert('accounts', { code: 'CASH', name: 'Petty Cash', kind: 'cash', opening: 500, active: 1 });
    insert('accounts', { code: 'BANK-1', name: 'Main Bank Account', kind: 'bank', opening: 12000, active: 1 });
    insert('accounts', { code: 'MOBILE', name: 'Mobile Money Account', kind: 'mobile', opening: 0, active: 1 });

    // demo cohort
    const first = ['Amina', 'Brian', 'Chloe', 'David', 'Elena', 'Farid', 'Grace', 'Hassan', 'Ivy', 'Jamal', 'Keisha', 'Liam', 'Maya', 'Noah', 'Olivia', 'Priya', 'Quinn', 'Rosa', 'Samuel', 'Tara'];
    const last = ['Okafor', 'Smith', 'Chen', 'Patel', 'Kim', 'Ali', 'Brown', 'Nguyen', 'Garcia', 'Johnson'];
    let adm = 1001;
    const studentIds = [];
    for (let g = 1; g <= 8; g++) {
      for (let i = 0; i < 3; i++) {
        const name = `${first[(adm + i) % first.length]} ${last[(g * 3 + i) % last.length]}`;
        const st = insert('students', {
          adm: String(adm), name, class_id: g, gender: adm % 2 ? 'M' : 'F',
          address: `${(adm % 90) + 1} Elm Street`, status: 'active', enrolled_on: `${year}-09-01`,
          prev_balance: 0,
        });
        insert('guardians', { student_id: st.id, name: `${last[(g * 3 + i) % last.length]} Guardian`, relation: 'Guardian', phone: `555-01${String(adm).slice(-2)}`, email: '', is_primary: 1 });
        studentIds.push({ id: st.id, level: g });
        adm++;
      }
    }
    updateSchool({ term_id: term1 });
    insert('business_days', { opened_on: today(), closed_on: null, status: 'open', summary: null, user_id: null });
    db.exec('COMMIT');
    // generate demo invoices across the whole school and post a few payments
    for (const s of studentIds) {
      try {
        const { invoices } = generateInvoices({ classId: s.level, termId: term1, periodId: null }, null, true);
        const inv = invoices[0];
        if (!inv) continue;
        const pick = s.id % 5;
        if (pick === 0) applyPayment({ invoiceId: inv.id, amount: invoiceView(inv).total, method: 'Bank Transfer', accountId: 2, fundId: 1 }, null, true);
        else if (pick === 1) applyPayment({ invoiceId: inv.id, amount: Math.round(invoiceView(inv).total * 0.4), method: 'Cash', accountId: 1, fundId: 1 }, null, true);
        else if (pick === 2) applyPayment({ invoiceId: inv.id, amount: Math.round(invoiceView(inv).total * 0.7), method: 'Mobile Money', accountId: 3, fundId: 1 }, null, true);
      } catch (e) { console.error('[billing] seed row failed:', e.message); }
    }
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
seed();

/* ---------------- terms & classes ---------------- */
export function createTerm(b) {
  if (!b.name || !b.start_date || !b.end_date) throw new ValidationError('Term name, start and end dates are required.');
  if (b.end_date < b.start_date) throw new ValidationError('End date must be after the start date.');
  return insert('terms', { name: b.name.trim(), start_date: b.start_date, end_date: b.end_date, closed: 0, created_at: now() });
}
export function createClass(b) {
  if (!b.name) throw new ValidationError('Class name is required.');
  if (get('SELECT id FROM classes WHERE name=?', b.name.trim())) throw new ConflictError('A class with that name already exists.');
  return insert('classes', { name: b.name.trim(), level: Number(b.level) || 1, room: b.room || '', teacher: b.teacher || '' });
}

/* ---------------- students ---------------- */
function nextAdm() {
  const rows = all("SELECT adm FROM students WHERE adm GLOB '[0-9]*' ORDER BY CAST(adm AS INTEGER) DESC LIMIT 1");
  return String(rows.length ? Number(rows[0].adm) + 1 : 1001);
}

export function createStudent(b) {
  const name = String(b.name || '').trim();
  if (!name) throw new ValidationError('Student name is required.');
  const classId = Number(b.classId);
  if (!get('SELECT id FROM classes WHERE id=?', classId)) throw new ValidationError('Choose a valid class.');
  const adm = String(b.adm || nextAdm()).trim();
  if (get('SELECT id FROM students WHERE adm=?', adm)) throw new ConflictError(`Admission number ${adm} is already in use.`);
  const prevBalance = b.prevBalance !== undefined && b.prevBalance !== null && b.prevBalance !== '' ? r2(Number(b.prevBalance)) : 0;
  if (b.prevBalance !== undefined && b.prevBalance !== null && b.prevBalance !== '' && !(prevBalance > 0)) throw new ValidationError('Previous balance must be a positive amount.');
  const st = insert('students', {
    adm, name, class_id: classId, dob: b.dob || '', gender: b.gender || '', address: b.address || '',
    status: 'active', enrolled_on: today(), prev_balance: 0,
  });
  if (prevBalance > 0) {
    postLedger({ student_id: st.id, ref_type: 'opening', ref_id: st.id, description: 'Opening balance carried forward', debit: prevBalance, credit: 0, type: 'opening' });
    run('UPDATE students SET prev_balance=? WHERE id=?', prevBalance, st.id);
  }
  if (b.guardianName) insert('guardians', { student_id: st.id, name: b.guardianName, relation: b.guardianRelation || 'Guardian', phone: b.guardianPhone || '', email: '', is_primary: 1 });
  return get('SELECT * FROM students WHERE id=?', st.id);
}

export function updateStudent(id, b) {
  const st = get('SELECT * FROM students WHERE id=?', id);
  if (!st) throw new NotFoundError('Student not found.');
  const name = String(b.name ?? st.name).trim();
  if (!name) throw new ValidationError('Student name cannot be empty.');
  const classId = Number(b.classId ?? st.class_id);
  if (!get('SELECT id FROM classes WHERE id=?', classId)) throw new ValidationError('Invalid class.');
  const adm = String(b.adm ?? st.adm).trim();
  const clash = get('SELECT id FROM students WHERE adm=? AND id<>?', adm, id);
  if (clash) throw new ConflictError(`Admission number ${adm} belongs to another student.`);
  run('UPDATE students SET adm=?, name=?, class_id=?, dob=?, gender=?, address=? WHERE id=?', adm, name, classId, b.dob ?? st.dob, b.gender ?? st.gender, b.address ?? st.address, id);
  return get('SELECT * FROM students WHERE id=?', id);
}

export function archiveStudent(id) {
  const st = get('SELECT * FROM students WHERE id=?', id);
  if (!st) throw new NotFoundError('Student not found.');
  const bal = studentBalance(id);
  if (bal > 0.004) throw new ConflictError(`Cannot archive: outstanding balance of ${fmtMoney(bal)} must be settled or written off first.`, { balance: bal });
  run("UPDATE students SET status='archived' WHERE id=?", id);
  return get('SELECT * FROM students WHERE id=?', id);
}
export function restoreStudent(id) {
  run("UPDATE students SET status='active' WHERE id=?", id);
  return get('SELECT * FROM students WHERE id=?', id);
}

/* ---------------- money primitives ---------------- */
export const fmtMoney = n => '$' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function postLedger(row) {
  const day = get("SELECT * FROM business_days WHERE status='open'");
  if (!day) throw new ConflictError('The business day is closed. Open a new day before posting transactions.');
  return insert('ledger', {
    student_id: row.student_id, ref_type: row.ref_type, ref_id: row.ref_id ?? null, description: row.description,
    debit: r2(row.debit || 0), credit: r2(row.credit || 0), type: row.type,
    period_id: row.period_id ?? null, fund_id: row.fund_id ?? null, account_id: row.account_id ?? null, posted_at: now(),
  });
}

export const studentBalance = (id) => r2(get('SELECT COALESCE(SUM(debit - credit),0) AS b FROM ledger WHERE student_id=?', id).b);

/* ---------------- invoices ---------------- */
export function nextInvoiceNumber() {
  const y = new Date().getFullYear();
  const row = get("SELECT number FROM invoices WHERE number LIKE ? ORDER BY id DESC LIMIT 1", `INV-${y}-%`);
  const n = row ? Number(row.number.split('-')[2]) + 1 : 1;
  return `INV-${y}-${String(n).padStart(4, '0')}`;
}
export function nextReceiptNumber() {
  const y = new Date().getFullYear();
  const row = get("SELECT receipt FROM payments WHERE receipt LIKE ? ORDER BY id DESC LIMIT 1", `RCP-${y}-%`);
  const n = row ? Number(row.receipt.split('-')[2]) + 1 : 1;
  return `RCP-${y}-${String(n).padStart(4, '0')}`;
}

export function feeLines(termId) {
  return all(`SELECT fs.*, fi.name, fi.code, fi.category FROM fee_schedules fs JOIN fee_items fi ON fi.id=fs.fee_item_id WHERE fs.term_id=? ORDER BY fi.name`, termId);
}

/* Tuition is tiered per grade: items T1..T8 exist, and only the matching grade's tier applies. */
/* function declaration so seed() (which runs earlier) can call it */
function tuitionTier(level) {
  return `T${Math.max(1, Math.min(8, Number(level) || 1))}`;
}
export function linesForStudent(termId, level) {
  const tier = tuitionTier(level);
  return feeLines(termId).filter(l => !/^T\d+$/.test(l.code) || l.code === tier);
}

export function scholarshipFor(studentId, feeItemId, termId) {
  const rows = all('SELECT * FROM scholarships WHERE student_id=? AND active=1 AND (fee_item_id IS NULL OR fee_item_id=?) AND (term_id IS NULL OR term_id=?)', studentId, feeItemId ?? -1, termId ?? -1);
  return rows;
}

export function projectScholarship(feeItemId, termId) {
  return all('SELECT * FROM scholarships WHERE active=1 AND fee_item_id=? AND (term_id IS NULL OR term_id=?)', feeItemId, termId ?? -1)[0] ?? null;
}

export function generateInvoices({ classId, termId, periodId }, user, silent = false) {
  const term = getTerm(termId);
  if (!term) throw new ValidationError('Select a term.');
  if (term.closed) throw new ConflictError(`${term.name} is closed — no new invoices can be raised.`);
  const students = all("SELECT * FROM students WHERE class_id=? AND status='active'", classId);
  if (!students.length) throw new ValidationError('No active students in that class.');
  const baseLines = feeLines(termId);
  if (!baseLines.length) throw new ValidationError('No fee schedule exists for that term yet.');
  const periods = periodId ? [get('SELECT * FROM periods WHERE id=?', periodId)] : all('SELECT * FROM periods ORDER BY start_date');
  const period = periods[0];
  if (!period) throw new ValidationError('No billing period defined.');

  const created = [];
  const skipped = [];
  db.exec('BEGIN');
  try {
    for (const st of students) {
      const existing = get("SELECT * FROM invoices WHERE student_id=? AND term_id=? AND status='issued'", st.id, termId);
      if (existing) { skipped.push({ adm: st.adm, name: st.name, reason: 'Already invoiced' }); continue; }
      const level = get('SELECT level FROM classes WHERE id=?', st.class_id)?.level || 1;
      const lines = linesForStudent(termId, level);
      const finalLines = [];
      for (const l of lines) {
        let amount = r2(l.amount);
        for (const s of scholarshipFor(st.id, l.fee_item_id, termId)) {
          if (s.type === 'percent') amount -= r2(amount * s.value / 100);
          else amount -= s.value;
        }
        amount = Math.max(0, r2(amount));
        if (amount < 0.005) continue; // fully covered item
        finalLines.push({ item: l, amount });
      }
      if (!finalLines.length) { skipped.push({ adm: st.adm, name: st.name, reason: 'Fully covered by scholarships' }); continue; }
      const total = r2(finalLines.reduce((a, l) => a + l.amount, 0));
      const number = nextInvoiceNumber();
      const inv = insert('invoices', {
        number, student_id: st.id, term_id: termId, period_id: period.id, status: 'issued', total,
        periodized: periodId ? 0 : 1, created_by: user?.id ?? null, created_at: now(),
        next_due: period.end_date,
      });
      for (const l of finalLines) {
        insert('invoice_lines', { invoice_id: inv.id, fee_item_id: l.item.fee_item_id, description: l.item.name, amount: l.amount, fund_id: l.item.fund_id });
      }
      // split evenly across billing periods inside the term
      const n = periods.length;
      const base = Math.floor((total / n) * 100) / 100;
      let acc = 0;
      periods.forEach((p, i) => {
        const amt = i === n - 1 ? r2(total - acc) : base;
        acc = r2(acc + amt);
        insert('invoice_installments', { invoice_id: inv.id, period_id: p.id, amount: amt, due_date: p.end_date });
      });
      postLedger({
        student_id: st.id, ref_type: 'invoice', ref_id: inv.id, description: `Invoice ${number}`,
        debit: total, credit: 0, type: 'invoice', period_id: period.id,
      });
      created.push(get('SELECT * FROM invoices WHERE id=?', inv.id));
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return { created: created.length, invoices: created.map(invoiceView), skipped };
}

export function invoiceTotal(inv) {
  return r2(get('SELECT COALESCE(SUM(amount),0) AS t FROM invoice_lines WHERE invoice_id=?', inv.id).t);
}
export function invoicePaid(inv) {
  return r2(get("SELECT COALESCE(SUM(amount),0) AS t FROM payments WHERE invoice_id=? AND reversed=0", inv.id).t);
}
export function invoiceStatus(inv) {
  if (inv.status === 'cancelled') return 'cancelled';
  const paid = invoicePaid(inv), total = invoiceTotal(inv);
  if (paid >= total - 0.005) return 'paid';
  if (paid > 0) return 'partial';
  if (inv.periodized) {
    const due = get(`SELECT COALESCE(SUM(amount),0) AS t FROM invoice_installments WHERE invoice_id=? AND due_date <= date('now')`, inv.id).t;
    if (paid < due - 0.005) return 'overdue';
  }
  return 'unpaid';
}

export function invoiceView(inv) {
  const total = invoiceTotal(inv), paid = invoicePaid(inv);
  const st = get('SELECT s.*, c.name AS class_name FROM students s JOIN classes c ON c.id=s.class_id WHERE s.id=?', inv.student_id) || {};
  return {
    ...inv, student_name: st.name, adm: st.adm, class_name: st.class_name,
    lines: all('SELECT il.*, f.code AS fund_code FROM invoice_lines il LEFT JOIN funds f ON f.id=il.fund_id WHERE il.invoice_id=?', inv.id),
    installments: all(`SELECT ii.*, p.code, p.label FROM invoice_installments ii JOIN periods p ON p.id=ii.period_id WHERE ii.invoice_id=? ORDER BY p.start_date`, inv.id),
    total, paid, balance: r2(total - paid), status: invoiceStatus(inv),
  };
}

function invoiceDueDate(inv) {
  const inst = all('SELECT * FROM invoice_installments WHERE invoice_id=? ORDER BY due_date', inv.id);
  const paid = invoicePaid(inv);
  let acc = 0;
  for (const i of inst) {
    acc = r2(acc + i.amount);
    if (paid < acc - 0.005) return i.due_date;
  }
  return inst.length ? inst[inst.length - 1].due_date : null;
}

export function cancelInvoice(id, reason, user) {
  const inv = get('SELECT * FROM invoices WHERE id=?', id);
  if (!inv) throw new NotFoundError('Invoice not found.');
  if (inv.status === 'cancelled') throw new ConflictError('Invoice is already cancelled.');
  if (invoicePaid(inv) > 0.004) throw new ConflictError('This invoice has payments. Reverse the payments before cancelling it.');
  db.exec('BEGIN');
  try {
    postLedger({ student_id: inv.student_id, ref_type: 'invoice_cancel', ref_id: inv.id, description: `Cancellation of ${inv.number}${reason ? ' — ' + reason : ''}`, debit: 0, credit: invoiceTotal(inv), type: 'invoice_cancel' });
    run("UPDATE invoices SET status='cancelled', cancelled_reason=? WHERE id=?", reason || '', id);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return get('SELECT * FROM invoices WHERE id=?', id);
}

export function adjustInvoice(id, b, user) {
  const inv = get('SELECT * FROM invoices WHERE id=?', id);
  if (!inv) throw new NotFoundError('Invoice not found.');
  if (inv.status === 'cancelled') throw new ConflictError('Cannot adjust a cancelled invoice.');
  const rawAmount = r2(Number(b.amount));
  if (!rawAmount) throw new ValidationError('Adjustment amount is required.');
  const fund = b.fundId ? get('SELECT id FROM funds WHERE id=?', Number(b.fundId)) : null;
  if (!fund) throw new ValidationError('Choose the fund to charge the adjustment to.');
  if (rawAmount < 0 && Math.abs(rawAmount) > invoicePaid(inv) + 0.005) throw new ValidationError('A credit cannot exceed the amount already paid on this invoice.');
  const newTotal = r2(invoiceTotal(inv) + rawAmount);
  if (newTotal < invoicePaid(inv) - 0.005) throw new ValidationError('This adjustment would drop the invoice total below what has already been paid.');
  db.exec('BEGIN');
  try {
    insert('invoice_lines', { invoice_id: inv.id, fee_item_id: null, description: b.description || 'Manual adjustment', amount: rawAmount, fund_id: fund.id });
    run('UPDATE invoices SET total=? WHERE id=?', newTotal, id);
    postLedger(rawAmount >= 0
      ? { student_id: inv.student_id, ref_type: 'adjustment', ref_id: inv.id, description: `Adjustment on ${inv.number}: ${b.description || ''}`, debit: rawAmount, credit: 0, type: 'adjustment', fund_id: fund.id }
      : { student_id: inv.student_id, ref_type: 'adjustment', ref_id: inv.id, description: `Credit on ${inv.number}: ${b.description || ''}`, debit: 0, credit: Math.abs(rawAmount), type: 'adjustment', fund_id: fund.id });
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return get('SELECT * FROM invoices WHERE id=?', id);
}

/* ---------------- payments ---------------- */
export function applyPayment(b, user, silent = false) {
  const inv = get('SELECT * FROM invoices WHERE id=?', b.invoiceId);
  if (!inv) throw new ValidationError('Choose an invoice.');
  if (inv.status === 'cancelled') throw new ConflictError('Cannot post a payment to a cancelled invoice.');
  const amount = r2(Number(b.amount));
  if (!(amount > 0)) throw new ValidationError('Payment amount must be greater than zero.');
  const balance = r2(invoiceTotal(inv) - invoicePaid(inv));
  if (amount > balance + 0.005) throw new ValidationError(`Overpayment rejected: the outstanding balance on ${inv.number} is ${fmtMoney(balance)}.`);
  const account = b.accountId ? get('SELECT * FROM accounts WHERE id=?', Number(b.accountId)) : null;
  if (!account) throw new ValidationError('Choose the receiving account (cash/bank).');
  const thisInvoiceFund = get('SELECT fund_id FROM invoice_lines WHERE invoice_id=? ORDER BY id LIMIT 1', inv.id);
  const fundId = Number(b.fundId) || thisInvoiceFund?.fund_id || 1;
  const fund = get('SELECT id FROM funds WHERE id=?', fundId);
  if (!fund) throw new ValidationError('Invalid fund.');

  db.exec('BEGIN');
  try {
    const receipt = nextReceiptNumber();
    const pay = insert('payments', {
      receipt, invoice_id: inv.id, student_id: inv.student_id, amount, method: b.method || 'Cash',
      account_id: account.id, fund_id: fund.id, reference: b.reference || '', paid_on: today(), posted_at: now(),
      user_id: user?.id ?? null, reversed: 0, reversal_of: null, reversed_reason: null,
    });
    const firstLine = get('SELECT period_id FROM invoices WHERE id=?', inv.id);
    postLedger({
      student_id: inv.student_id, ref_type: 'payment', ref_id: pay.id, description: `Payment ${receipt} for ${inv.number}`,
      debit: 0, credit: amount, type: 'payment', period_id: firstLine.period_id, fund_id: fund.id, account_id: account.id,
    });
    db.exec('COMMIT');
    return pay;
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

export function reversePayment(id, reason, user) {
  const p = get('SELECT * FROM payments WHERE id=?', id);
  if (!p) throw new NotFoundError('Payment not found.');
  if (p.reversed) throw new ConflictError('This payment has already been reversed.');
  if (!p.reversed_reason && reason === undefined) { /* fine */ }
  db.exec('BEGIN');
  try {
    run("UPDATE payments SET reversed=1, reversed_reason=? WHERE id=?", reason || '', id);
    postLedger({
      student_id: p.student_id, ref_type: 'reversal', ref_id: p.id, description: `Reversal of ${p.receipt}${reason ? ' — ' + reason : ''}`,
      debit: r2(p.amount), credit: 0, type: 'reversal', fund_id: p.fund_id, account_id: p.account_id,
    });
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return get('SELECT * FROM payments WHERE id=?', id);
}

export function receiptData(id) {
  const p = get('SELECT * FROM payments WHERE id=?', id);
  if (!p) return null;
  const inv = invoiceView(get('SELECT * FROM invoices WHERE id=?', p.invoice_id));
  const school = getSchool(), st = get('SELECT * FROM students WHERE id=?', p.student_id);
  return { payment: p, invoice: inv, student: st, school };
}

/* ---------------- funds, accounts, expenses ---------------- */
export function createAccount(b) {
  if (!b.code || !b.name) throw new ValidationError('Account code and name are required.');
  if (get('SELECT id FROM accounts WHERE code=?', b.code)) throw new ConflictError('An account with this code already exists.');
  return insert('accounts', { code: b.code.trim(), name: b.name.trim(), kind: b.kind || 'bank', opening: r2(Number(b.opening) || 0), active: 1 });
}

/* ---------------- scholarships ---------------- */
export function createScholarship(b, user) {
  const student = get('SELECT * FROM students WHERE id=?', Number(b.studentId));
  if (!student) throw new ValidationError('Choose a student.');
  const type = b.type === 'fixed' ? 'fixed' : 'percent';
  const value = Number(b.value);
  if (!(value > 0)) throw new ValidationError('Award value must be greater than zero.');
  if (type === 'percent' && value > 100) throw new ValidationError('Percentage cannot exceed 100.');
  const item = b.feeItemId ? get('SELECT * FROM fee_items WHERE id=?', Number(b.feeItemId)) : null;
  if (b.feeItemId && !item) throw new ValidationError('Choose a valid fee item.');
  const term = b.termId ? get('SELECT id FROM terms WHERE id=?', Number(b.termId)) : null;
  if (b.termId && !term) throw new ValidationError('Choose a valid term.');
  const exists = get('SELECT id FROM scholarships WHERE student_id=? AND active=1 AND IFNULL(fee_item_id,-1)=? AND IFNULL(term_id,-1)=?', student.id, item ? item.id : -1, term ? term.id : -1);
  if (exists) throw new ConflictError('An active award of this type already exists for that student and item.');
  return insert('scholarships', {
    student_id: student.id, fee_item_id: item ? item.id : null, type, value: r2(value), reason: b.reason || '',
    active: 1, created_at: now(), term_id: b.termId ? Number(b.termId) : null,
  });
}
export function deleteScholarship(id) {
  const s = get('SELECT * FROM scholarships WHERE id=?', id);
  if (!s) throw new NotFoundError('Scholarship not found.');
  run('UPDATE scholarships SET active=0 WHERE id=?', id);
}

/* ---------------- business day & backups ---------------- */
export function openDay(user) {
  const existing = get("SELECT * FROM business_days WHERE status='open'");
  if (existing) throw new ConflictError('A business day is already open — close it first.');
  return insert('business_days', { opened_on: today(), closed_on: null, status: 'open', summary: null, user_id: user?.id ?? null });
}
export function closeDay(user) {
  const day = get("SELECT * FROM business_days WHERE status='open'");
  if (!day) throw new ConflictError('There is no open business day to close.');
  const summary = {
    payments: get("SELECT COUNT(*) AS n, COALESCE(SUM(amount),0) AS amt FROM payments WHERE reversed=0 AND paid_on=?", day.opened_on),
    expenses: get('SELECT COUNT(*) AS n, COALESCE(SUM(amount),0) AS amt FROM expenses WHERE spent_on=?', day.opened_on),
    byMethod: all("SELECT method, COUNT(*) AS n, SUM(amount) AS amt FROM payments WHERE reversed=0 AND paid_on=? GROUP BY method", day.opened_on),
  };
  run("UPDATE business_days SET status='closed', closed_on=?, summary=? WHERE id=?", now(), JSON.stringify(summary), day.id);
  return get('SELECT * FROM business_days WHERE id=?', day.id);
}
/* auto-reopen a day at the start of a new calendar day so the books are never locked permanently */
export function syncNextDay() {
  const last = get('SELECT * FROM business_days ORDER BY id DESC LIMIT 1');
  if (!last) return;
  if (last.status === 'closed' && last.opened_on < today()) {
    insert('business_days', { opened_on: today(), closed_on: null, status: 'open', summary: null, user_id: null });
  }
}
export function backupNow() {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const file = `billing-${stamp}.db`;
  db.exec(`VACUUM INTO '${path.join(BACKUP_DIR, file).replace(/'/g, "''")}'`);
  return file;
}
export function listBackups() {
  return fs.readdirSync(BACKUP_DIR).filter(f => f.endsWith('.db')).sort().reverse()
    .map(f => ({ file: f, size: fs.statSync(path.join(BACKUP_DIR, f)).size, created: fs.statSync(path.join(BACKUP_DIR, f)).mtime.toISOString() }));
}
export function restoreBackup(file) {
  // safety: snapshot current state before overwriting
  try { backupNow(); } catch { /* ignore */ }
  const src = path.join(BACKUP_DIR, file);
  if (!fs.existsSync(src)) throw new NotFoundError('Backup not found.');
  db.exec(`ATTACH DATABASE '${src.replace(/'/g, "''")}' AS bak`);
  db.exec(`
    PRAGMA foreign_keys = OFF;
    DELETE FROM school; DELETE FROM users; DELETE FROM terms; DELETE FROM periods; DELETE FROM classes; DELETE FROM students;
    DELETE FROM guardians; DELETE FROM funds; DELETE FROM fee_items; DELETE FROM fee_schedules; DELETE FROM invoices; DELETE FROM invoice_lines;
    DELETE FROM invoice_installments; DELETE FROM payments; DELETE FROM ledger; DELETE FROM scholarships; DELETE FROM accounts;
    DELETE FROM expenses; DELETE FROM business_days; DELETE FROM audit;
    INSERT INTO school SELECT * FROM bak.school; INSERT INTO users SELECT * FROM bak.users; INSERT INTO terms SELECT * FROM bak.terms;
    INSERT INTO periods SELECT * FROM bak.periods; INSERT INTO classes SELECT * FROM bak.classes; INSERT INTO students SELECT * FROM bak.students;
    INSERT INTO guardians SELECT * FROM bak.guardians; INSERT INTO funds SELECT * FROM bak.funds; INSERT INTO fee_items SELECT * FROM bak.fee_items;
    INSERT INTO fee_schedules SELECT * FROM bak.fee_schedules; INSERT INTO invoices SELECT * FROM bak.invoices; INSERT INTO invoice_lines SELECT * FROM bak.invoice_lines;
    INSERT INTO invoice_installments SELECT * FROM bak.invoice_installments; INSERT INTO payments SELECT * FROM bak.payments; INSERT INTO ledger SELECT * FROM bak.ledger;
    INSERT INTO scholarships SELECT * FROM bak.scholarships; INSERT INTO accounts SELECT * FROM bak.accounts; INSERT INTO expenses SELECT * FROM bak.expenses;
    INSERT INTO business_days SELECT * FROM bak.business_days; INSERT INTO audit SELECT * FROM bak.audit;
    PRAGMA foreign_keys = ON;
  `);
  db.exec('DETACH DATABASE bak');
}

/* ---------------- analytics ---------------- */
export function dashboardSnapshot() {
  const term = activeTerm();
  const days = new Date().toISOString().slice(0, 10);
  const invoiced = r2(get("SELECT COALESCE(SUM(total),0) AS t FROM invoices WHERE status='issued'").t);
  const collected = r2(get('SELECT COALESCE(SUM(amount),0) AS t FROM payments WHERE reversed=0').t);
  const students = get("SELECT COUNT(*) AS n FROM students WHERE status='active'").n;
  const defaulters = get(`SELECT COUNT(*) AS n FROM students st WHERE st.status='active' AND (SELECT COALESCE(SUM(debit-credit),0) FROM ledger WHERE student_id=st.id) > 0.004`).n;
  const todayPay = get('SELECT COALESCE(SUM(amount),0) AS t, COUNT(*) AS n FROM payments WHERE reversed=0 AND paid_on=?', days);
  const termAgg = term ? get("SELECT COALESCE(SUM(l.debit),0) AS billed FROM ledger l WHERE l.type='invoice'") : null;
  void termAgg;
  const aging = agingBuckets();
  const scholarships = get('SELECT COUNT(*) AS n, COALESCE(SUM(value),0) AS v FROM scholarships WHERE active=1');
  return {
    school: getSchool(), term,
    metrics: {
      students, invoiced, collected, outstanding: r2(invoiced - collected),
      collectionRate: invoiced ? Math.round((collected / invoiced) * 100) : 0,
      defaulters, todayCollected: r2(todayPay.t), todayPayments: todayPay.n,
    },
    aging,
    byFund: all(`SELECT f.name, f.code,
        COALESCE(SUM(CASE WHEN l.type='payment' THEN l.credit END),0) AS collected,
        COALESCE(SUM(CASE WHEN l.type IN ('adjustment','reversal') THEN l.debit END),0) AS charges
        FROM funds f LEFT JOIN ledger l ON l.fund_id=f.id GROUP BY f.id ORDER BY f.id`),
    recentPayments: all(`SELECT p.receipt, p.amount, p.method, p.paid_on, p.reversed, s.name AS student_name FROM payments p JOIN students s ON s.id=p.student_id ORDER BY p.id DESC LIMIT 8`),
    topDebtors: all(`SELECT s.name, s.adm, c.name AS class_name, (SELECT COALESCE(SUM(debit-credit),0) FROM ledger WHERE student_id=s.id) AS balance
        FROM students s JOIN classes c ON c.id=s.class_id WHERE s.status='active' ORDER BY balance DESC LIMIT 8`).filter(r => r.balance > 0),
    scholarships: { count: scholarships.n, awarded: r2(scholarships.v) },
  };
}

function agingBuckets() {
  const rows = all(`SELECT ii.invoice_id, ii.amount, ii.due_date FROM invoice_installments ii
    JOIN invoices i ON i.id = ii.invoice_id WHERE i.status = 'issued'`);
  const paidByInvoice = {};
  for (const p of all('SELECT invoice_id, SUM(amount) AS amt FROM payments WHERE reversed=0 GROUP BY invoice_id')) paidByInvoice[p.invoice_id] = r2(p.amt);
  const byInvoice = {};
  for (const r of rows) (byInvoice[r.invoice_id] = byInvoice[r.invoice_id] || []).push(r);
  const buckets = { current: 0, d30: 0, d60: 0, d90: 0 };
  const nowD = new Date().toISOString().slice(0, 10);
  for (const invId of Object.keys(byInvoice)) {
    const insts = byInvoice[invId].sort((a, b) => a.due_date.localeCompare(b.due_date));
    // apply payments to the earliest installments first, then age the remainder
    let remainingPaid = paidByInvoice[invId] || 0;
    for (const inst of insts) {
      let outstanding = r2(inst.amount);
      if (remainingPaid >= outstanding - 0.005) { remainingPaid = r2(remainingPaid - outstanding); continue; }
      if (remainingPaid > 0) { outstanding = r2(outstanding - remainingPaid); remainingPaid = 0; }
      if (outstanding < 0.005) continue;
      if (inst.due_date > nowD) { buckets.current = r2(buckets.current + outstanding); continue; }
      const daysLate = Math.floor((new Date(nowD) - new Date(inst.due_date)) / 86400000);
      if (daysLate <= 30) buckets.d30 = r2(buckets.d30 + outstanding);
      else if (daysLate <= 60) buckets.d60 = r2(buckets.d60 + outstanding);
      else buckets.d90 = r2(buckets.d90 + outstanding);
    }
  }
  return buckets;
}

export function monthlyTrend(months = 6) {
  const rows = [];
  const now = new Date();
  const ym = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  for (let i = months - 1; i >= 0; i--) {
    rows.push(ym(new Date(now.getFullYear(), now.getMonth() - i, 1)));
  }
  return rows.map(m => ({
    month: m,
    invoiced: r2(get("SELECT COALESCE(SUM(total),0) AS t FROM invoices WHERE substr(created_at,1,7)=? AND status='issued'", m).t),
    collected: r2(get("SELECT COALESCE(SUM(amount),0) AS t FROM payments WHERE substr(paid_on,1,7)=? AND reversed=0", m).t),
  }));
}

export function collectionsReport(from, to) {
  const byMethod = all(`SELECT method, COUNT(*) AS n, SUM(amount) AS amount FROM payments WHERE reversed=0 AND paid_on BETWEEN ? AND ? GROUP BY method ORDER BY amount DESC`, from, to);
  const byDay = all(`SELECT paid_on, COUNT(*) AS n, SUM(amount) AS amount FROM payments WHERE reversed=0 AND paid_on BETWEEN ? AND ? GROUP BY paid_on ORDER BY paid_on`, from, to);
  const total = r2(byMethod.reduce((a, m) => a + m.amount, 0));
  const expenses = r2(get('SELECT COALESCE(SUM(amount),0) AS t FROM expenses WHERE spent_on BETWEEN ? AND ?', from, to).t);
  return { from, to, total, byMethod, byDay, expenses, net: r2(total - expenses) };
}
export function agingReport() { return agingBuckets(); }
export function classReport() {
  return all(`SELECT c.id, c.name, c.level, COUNT(DISTINCT s.id) AS students,
     COALESCE(SUM(CASE WHEN l.type IN ('invoice','adjustment','opening') THEN l.debit ELSE 0 END),0) AS billed,
     COALESCE(SUM(CASE WHEN l.type='payment' THEN l.credit ELSE 0 END),0) AS collected
     FROM classes c LEFT JOIN students s ON s.class_id=c.id AND s.status='active'
     LEFT JOIN ledger l ON l.student_id=s.id GROUP BY c.id ORDER BY c.level`)
    .map(r => ({ ...r, billed: r2(r.billed), collected: r2(r.collected), balance: r2(r.billed - r.collected), collectionsPct: r.billed ? Math.round((r.collected / r.billed) * 100) : 0 }));
}
export function revenueByFund(from, to) {
  return all(`SELECT f.name, f.code,
      COALESCE(SUM(CASE WHEN l.type='payment' AND l.posted_at >= ? AND l.posted_at < date(?, '+1 day') THEN l.credit END),0) AS collected,
      COALESCE(SUM(CASE WHEN l.type='adjustment' AND l.posted_at >= ? AND l.posted_at < date(?, '+1 day') THEN l.debit END),0) AS adjustments
     FROM funds f LEFT JOIN ledger l ON l.fund_id=f.id GROUP BY f.id ORDER BY collected DESC`, from, to, from, to);
}
