import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DATA_DIR = process.env.BILLING_DATA_DIR || path.join(ROOT, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
export const HOSPITAL_DB_PATH = path.join(DATA_DIR, 'hospital.db');

export const db = new DatabaseSync(HOSPITAL_DB_PATH);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
db.exec(`
CREATE TABLE IF NOT EXISTS patients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_number TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  dob TEXT DEFAULT '',
  gender TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  address TEXT DEFAULT '',
  blood_group TEXT DEFAULT '',
  department TEXT DEFAULT '',
  diagnosis TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Admitted',
  admitted_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS employees (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_number TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  department TEXT DEFAULT '',
  role TEXT DEFAULT '',
  level TEXT DEFAULT 'Level 1',
  phone TEXT DEFAULT '',
  email TEXT DEFAULT '',
  salary REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'Active',
  hired_at TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS shifts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER REFERENCES employees(id) ON DELETE CASCADE,
  employee_name TEXT NOT NULL,
  shift_date TEXT NOT NULL,
  shift_type TEXT NOT NULL DEFAULT 'Morning',
  start_time TEXT DEFAULT '',
  end_time TEXT DEFAULT '',
  department TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Scheduled',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS supplies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_name TEXT NOT NULL,
  category TEXT DEFAULT '',
  quantity INTEGER NOT NULL DEFAULT 0,
  unit TEXT DEFAULT 'units',
  reorder_level INTEGER NOT NULL DEFAULT 0,
  supplier TEXT DEFAULT '',
  location TEXT DEFAULT '',
  expiry_date TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Available',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS food (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  meal_name TEXT NOT NULL,
  meal_type TEXT DEFAULT 'General',
  category TEXT DEFAULT '',
  quantity INTEGER NOT NULL DEFAULT 0,
  unit TEXT DEFAULT 'portions',
  serving_date TEXT DEFAULT '',
  dietary_notes TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Planned',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS vehicles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  vehicle_number TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  vehicle_type TEXT DEFAULT 'Ambulance',
  driver_name TEXT DEFAULT '',
  department TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Available',
  fuel_level INTEGER NOT NULL DEFAULT 100,
  last_service TEXT DEFAULT '',
  next_service TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

export class HospitalValidationError extends Error {}
export class HospitalNotFoundError extends Error {}

const CONFIG = {
  patients: {
    table: 'patients',
    required: ['name'],
    fields: ['patient_number','name','dob','gender','phone','address','blood_group','department','diagnosis','status','admitted_at'],
  },
  employees: {
    table: 'employees',
    required: ['name'],
    fields: ['employee_number','name','department','role','level','phone','email','salary','status','hired_at'],
  },
  shifts: {
    table: 'shifts',
    required: ['employee_name','shift_date'],
    fields: ['employee_id','employee_name','shift_date','shift_type','start_time','end_time','department','status'],
  },
  supplies: {
    table: 'supplies',
    required: ['item_name'],
    fields: ['item_name','category','quantity','unit','reorder_level','supplier','location','expiry_date','status'],
  },
  food: {
    table: 'food',
    required: ['meal_name'],
    fields: ['meal_name','meal_type','category','quantity','unit','serving_date','dietary_notes','status'],
  },
  vehicles: {
    table: 'vehicles',
    required: ['name'],
    fields: ['vehicle_number','name','vehicle_type','driver_name','department','status','fuel_level','last_service','next_service'],
  },
};

function today() {
  return new Date().toISOString().slice(0, 10);
}

function nextNumber(prefix, table, column) {
  const row = db.prepare(`SELECT ${column} FROM ${table} ORDER BY id DESC LIMIT 1`).get();
  const current = row ? Number(String(row[column]).replace(/\D/g, '')) : 0;
  return `${prefix}-${String(current + 1).padStart(5, '0')}`;
}

export function listHospitalRecords(type) {
  const cfg = CONFIG[type];
  if (!cfg) throw new HospitalValidationError('Unknown record type.');
  return db.prepare(`SELECT * FROM ${cfg.table} ORDER BY id DESC`).all();
}

export function getHospitalRecord(type, id) {
  const cfg = CONFIG[type];
  if (!cfg) throw new HospitalValidationError('Unknown record type.');
  const row = db.prepare(`SELECT * FROM ${cfg.table} WHERE id=?`).get(Number(id));
  if (!row) throw new HospitalNotFoundError('Record not found.');
  return row;
}

export function createHospitalRecord(type, input = {}) {
  const cfg = CONFIG[type];
  if (!cfg) throw new HospitalValidationError('Unknown record type.');
  for (const field of cfg.required) {
    if (!String(input[field] ?? '').trim()) throw new HospitalValidationError(`${field.replaceAll('_', ' ')} is required.`);
  }

  const values = { ...input };
  if (type === 'patients') {
    values.patient_number = String(input.patient_number || nextNumber('PT', 'patients', 'patient_number')).trim();
    values.admitted_at = input.admitted_at || today();
  }
  if (type === 'employees') {
    values.employee_number = String(input.employee_number || nextNumber('EMP', 'employees', 'employee_number')).trim();
    values.salary = Number(input.salary || 0);
  }
  if (type === 'shifts') values.shift_date = input.shift_date || today();
  if (type === 'vehicles') values.vehicle_number = String(input.vehicle_number || nextNumber('VH', 'vehicles', 'vehicle_number')).trim();
  if (type === 'supplies') values.quantity = Number(input.quantity || 0);
  if (type === 'food') values.quantity = Number(input.quantity || 0);

  const fields = cfg.fields.filter(field => Object.prototype.hasOwnProperty.call(values, field));
  if (!fields.length) throw new HospitalValidationError('No fields supplied.');
  const placeholders = fields.map(() => '?').join(', ');
  const result = db.prepare(`INSERT INTO ${cfg.table} (${fields.join(', ')}) VALUES (${placeholders})`).run(...fields.map(field => values[field]));
  return getHospitalRecord(type, result.lastInsertRowid);
}

export function updateHospitalRecord(type, id, input = {}) {
  const cfg = CONFIG[type];
  if (!cfg) throw new HospitalValidationError('Unknown record type.');
  getHospitalRecord(type, id);
  const fields = cfg.fields.filter(field => Object.prototype.hasOwnProperty.call(input, field));
  if (!fields.length) throw new HospitalValidationError('No fields supplied.');
  if (type === 'employees' && Object.prototype.hasOwnProperty.call(input, 'salary')) input.salary = Number(input.salary || 0);
  if (type === 'supplies' && Object.prototype.hasOwnProperty.call(input, 'quantity')) input.quantity = Number(input.quantity || 0);
  if (type === 'food' && Object.prototype.hasOwnProperty.call(input, 'quantity')) input.quantity = Number(input.quantity || 0);
  db.prepare(`UPDATE ${cfg.table} SET ${fields.map(field => `${field}=?`).join(', ')} WHERE id=?`).run(...fields.map(field => input[field]), Number(id));
  return getHospitalRecord(type, id);
}

export function deleteHospitalRecord(type, id) {
  const cfg = CONFIG[type];
  if (!cfg) throw new HospitalValidationError('Unknown record type.');
  getHospitalRecord(type, id);
  db.prepare(`DELETE FROM ${cfg.table} WHERE id=?`).run(Number(id));
  return { ok: true };
}

export function hospitalDashboard() {
  const count = table => db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count;
  const admitted = db.prepare("SELECT COUNT(*) AS count FROM patients WHERE status='Admitted'").get().count;
  const activeEmployees = db.prepare("SELECT COUNT(*) AS count FROM employees WHERE status='Active'").get().count;
  const payroll = db.prepare("SELECT COALESCE(SUM(salary),0) AS total FROM employees WHERE status='Active'").get().total;
  const lowSupplies = db.prepare('SELECT COUNT(*) AS count FROM supplies WHERE quantity <= reorder_level').get().count;
  return {
    patients: count('patients'),
    admitted,
    employees: count('employees'),
    activeEmployees,
    shiftsToday: db.prepare('SELECT COUNT(*) AS count FROM shifts WHERE shift_date=?').get(today()).count,
    supplies: count('supplies'),
    lowSupplies,
    food: count('food'),
    vehicles: count('vehicles'),
    payroll,
  };
}
