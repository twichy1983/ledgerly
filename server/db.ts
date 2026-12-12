import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { SEED_CATEGORIES, SEED_RULES } from './seed.ts';

const dataDir = path.resolve(import.meta.dirname, '..', 'data');
fs.mkdirSync(dataDir, { recursive: true });

export const DB_PATH = process.env.FINANCE_DB ?? path.join(dataDir, 'finance.db');
export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

type Param = string | number | null | bigint | Uint8Array;

export function all<T = any>(sql: string, ...params: Param[]): T[] {
  return db.prepare(sql).all(...params) as T[];
}
export function get<T = any>(sql: string, ...params: Param[]): T | undefined {
  return db.prepare(sql).get(...params) as T | undefined;
}
export function run(sql: string, ...params: Param[]) {
  const r = db.prepare(sql).run(...params);
  return { changes: Number(r.changes), id: Number(r.lastInsertRowid) };
}

let depth = 0;
export function tx<T>(fn: () => T): T {
  if (depth > 0) return fn();
  depth++;
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  } finally {
    depth--;
  }
}

const MIGRATIONS: string[] = [
  `
  CREATE TABLE accounts (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'checking',
    institution TEXT,
    import_profile TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE buckets (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    monthly_cents INTEGER NOT NULL DEFAULT 0,
    target_cents INTEGER,
    target_date TEXT,
    start_month TEXT NOT NULL,
    color TEXT,
    notes TEXT,
    archived INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE bucket_adjustments (
    id INTEGER PRIMARY KEY,
    bucket_id INTEGER NOT NULL REFERENCES buckets(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    amount_cents INTEGER NOT NULL,
    note TEXT
  );
  CREATE TABLE categories (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    parent_id INTEGER REFERENCES categories(id) ON DELETE CASCADE,
    kind TEXT NOT NULL DEFAULT 'expense',
    color TEXT,
    bucket_id INTEGER REFERENCES buckets(id) ON DELETE SET NULL
  );
  CREATE TABLE imports (
    id INTEGER PRIMARY KEY,
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    filename TEXT,
    imported_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    row_count INTEGER NOT NULL DEFAULT 0,
    imported_count INTEGER NOT NULL DEFAULT 0,
    skipped_count INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE bills (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'bill',
    amount_cents INTEGER NOT NULL,
    frequency TEXT NOT NULL DEFAULT 'monthly',
    anchor_date TEXT NOT NULL,
    end_date TEXT,
    category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
    account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
    match_pattern TEXT,
    amount_tolerance_pct REAL DEFAULT 10,
    autopay INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    notes TEXT
  );
  CREATE TABLE transactions (
    id INTEGER PRIMARY KEY,
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    amount_cents INTEGER NOT NULL,
    description TEXT NOT NULL,
    payee TEXT,
    category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
    bill_id INTEGER REFERENCES bills(id) ON DELETE SET NULL,
    notes TEXT,
    import_id INTEGER REFERENCES imports(id) ON DELETE CASCADE,
    fingerprint TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE UNIQUE INDEX tx_fingerprint ON transactions(account_id, fingerprint);
  CREATE INDEX tx_date ON transactions(date);
  CREATE INDEX tx_category ON transactions(category_id);
  CREATE INDEX tx_bill ON transactions(bill_id);
  CREATE TABLE rules (
    id INTEGER PRIMARY KEY,
    match_type TEXT NOT NULL DEFAULT 'contains',
    pattern TEXT NOT NULL,
    payee TEXT,
    category_id INTEGER REFERENCES categories(id) ON DELETE CASCADE,
    priority INTEGER NOT NULL DEFAULT 10,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  -- month = 'YYYY-MM' for a one-month override, '*' for the default every month
  CREATE TABLE budgets (
    category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
    month TEXT NOT NULL,
    amount_cents INTEGER NOT NULL,
    PRIMARY KEY (category_id, month)
  );
  `,
  // v2: manual linking of transactions to planned payments
  `
  -- the due date a transaction was linked to by hand (NULL = auto-matched to the nearest due date)
  ALTER TABLE transactions ADD COLUMN bill_due_date TEXT;
  -- 1 when the user linked/unlinked by hand, so auto-matching leaves it alone
  ALTER TABLE transactions ADD COLUMN bill_locked INTEGER NOT NULL DEFAULT 0;
  `,
  // v3: "N times a month" schedules — days of the month, e.g. '1,15' (31 = last day)
  `
  ALTER TABLE bills ADD COLUMN month_days TEXT;
  `,
  // v4: app preferences (key/value)
  `
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `,
  // v5: linking individual transactions to buckets
  `
  -- the bucket chosen by hand (NULL = follow the category's bucket, if it has one)
  ALTER TABLE transactions ADD COLUMN bucket_id INTEGER REFERENCES buckets(id) ON DELETE SET NULL;
  -- 1 when the user said this transaction doesn't belong to any bucket, even if its category does
  ALTER TABLE transactions ADD COLUMN bucket_excluded INTEGER NOT NULL DEFAULT 0;
  CREATE INDEX tx_bucket ON transactions(bucket_id);
  `,
];

/** App preferences, with their defaults and allowed values. */
export const SETTINGS: Record<string, { default: string; values: string[] }> = {
  // which pay period a paycheck counts toward: 'next' = a paycheck due on a period's last day pays for the next
  // period (the 15th funds the 16th–end, the month's last day funds next month's 1st–15th), others count where
  // they fall; 'same' = always the period it falls in
  paycheck_period: { default: 'next', values: ['next', 'same'] },
};

export function getSettings(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, s] of Object.entries(SETTINGS)) out[k] = s.default;
  for (const r of all<{ key: string; value: string }>('SELECT key, value FROM settings')) if (r.key in SETTINGS) out[r.key] = r.value;
  return out;
}

function migrate() {
  const { user_version } = get<{ user_version: number }>('PRAGMA user_version')!;
  for (let v = user_version; v < MIGRATIONS.length; v++) {
    tx(() => {
      db.exec(MIGRATIONS[v]);
      if (v === 0) seed();
      db.exec(`PRAGMA user_version = ${v + 1}`);
    });
  }
}

function seed() {
  const ids = new Map<string, number>();
  for (const group of SEED_CATEGORIES) {
    const pid = run('INSERT INTO categories (name, kind, color) VALUES (?, ?, ?)', group.name, group.kind, group.color).id;
    ids.set(group.name, pid);
    for (const child of group.children) {
      ids.set(child, run('INSERT INTO categories (name, kind, parent_id) VALUES (?, ?, ?)', child, group.kind, pid).id);
    }
  }
  for (const [pattern, category, payee] of SEED_RULES) {
    const cid = ids.get(category);
    if (!cid) throw new Error(`Seed rule references unknown category ${category}`);
    run('INSERT INTO rules (match_type, pattern, payee, category_id, priority) VALUES (?, ?, ?, ?, 0)', 'contains', pattern, payee ?? null, cid);
  }
}

migrate();
