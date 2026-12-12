import { all, get, run, tx } from './db.ts';
import { addDays, addMonths, addMonthsToMonth, daysBetween, median, monthEnd, monthOf, today } from './util.ts';

// =====================================================================
// Rules: auto-categorize + rename payees
// =====================================================================
export interface Rule {
  id: number;
  match_type: 'contains' | 'starts_with' | 'equals' | 'regex';
  pattern: string;
  payee: string | null;
  category_id: number | null;
  priority: number;
}

export function loadRules(): Rule[] {
  return all<Rule>('SELECT * FROM rules ORDER BY priority DESC, length(pattern) DESC, id DESC');
}

export function ruleMatches(rule: Rule, description: string, payee: string | null): boolean {
  const hay = [description, payee ?? ''].map((s) => s.toUpperCase());
  const p = rule.pattern.toUpperCase();
  switch (rule.match_type) {
    case 'equals':
      return hay.some((h) => h.trim() === p.trim());
    case 'starts_with':
      return hay.some((h) => h.startsWith(p));
    case 'regex':
      try {
        const re = new RegExp(rule.pattern, 'i');
        return re.test(description) || re.test(payee ?? '');
      } catch {
        return false;
      }
    default:
      return hay.some((h) => h.includes(p));
  }
}

export function findRule(rules: Rule[], description: string, payee: string | null): Rule | undefined {
  return rules.find((r) => ruleMatches(r, description, payee));
}

/** Apply rules to transactions. By default only touches uncategorized ones. Returns number changed. */
export function applyRules(opts: { ids?: number[]; overwrite?: boolean } = {}): number {
  const rules = loadRules();
  let where = opts.overwrite ? '1=1' : 'category_id IS NULL';
  if (opts.ids) {
    if (!opts.ids.length) return 0;
    where += ` AND id IN (${opts.ids.map(Number).join(',')})`;
  }
  const rows = all<{ id: number; description: string; payee: string | null; category_id: number | null }>(
    `SELECT id, description, payee, category_id FROM transactions WHERE ${where}`,
  );
  let changed = 0;
  tx(() => {
    for (const t of rows) {
      const r = findRule(rules, t.description, t.payee);
      if (!r) continue;
      const cat = r.category_id ?? t.category_id;
      const payee = r.payee ?? t.payee;
      if (cat !== t.category_id || payee !== t.payee) {
        run('UPDATE transactions SET category_id = ?, payee = ? WHERE id = ?', cat, payee, t.id);
        changed++;
      }
    }
  });
  return changed;
}

// =====================================================================
// Bills & subscriptions
// =====================================================================
export interface Bill {
  id: number;
  name: string;
  kind: 'bill' | 'subscription' | 'income';
  amount_cents: number;
  frequency: Frequency;
  anchor_date: string;
  end_date: string | null;
  category_id: number | null;
  account_id: number | null;
  match_pattern: string | null;
  amount_tolerance_pct: number | null;
  autopay: number;
  active: number;
  notes: string | null;
  /** for frequency 'monthly_days': comma-separated days of the month, e.g. "1,15" (31 = last day of the month) */
  month_days: string | null;
}
export type Frequency = 'once' | 'monthly_days' | 'monthly_weekday' | 'weekly' | 'biweekly' | 'monthly' | 'bimonthly' | 'quarterly' | 'semiannual' | 'yearly';
export const FREQUENCIES: Frequency[] = ['once', 'monthly_days', 'monthly_weekday', 'weekly', 'biweekly', 'monthly', 'bimonthly', 'quarterly', 'semiannual', 'yearly'];

export function periodDays(f: Frequency): number {
  return { once: 30, monthly_days: 15, monthly_weekday: 30, weekly: 7, biweekly: 14, monthly: 30, bimonthly: 61, quarterly: 91, semiannual: 182, yearly: 365 }[f];
}
function monthsStep(f: Frequency): number | null {
  return { monthly: 1, bimonthly: 2, quarterly: 3, semiannual: 6, yearly: 12 }[f as string] ?? null;
}

/**
 * Due dates for a planned payment within [from, to], inclusive. A one-time payment has a single date. A recurring
 * series runs forward from the anchor date, and backward from it no further than `floor` (e.g. the first linked
 * payment), so history shows as paid.
 */
export function occurrences(bill: Pick<Bill, 'frequency' | 'anchor_date' | 'end_date'> & { month_days?: string | null }, from: string, to: string, floor?: string): string[] {
  if (bill.frequency === 'once') return bill.anchor_date >= from && bill.anchor_date <= to ? [bill.anchor_date] : [];
  const out: string[] = [];
  const end = bill.end_date && bill.end_date < to ? bill.end_date : to;
  const start = floor && floor < bill.anchor_date ? floor : bill.anchor_date;
  const lo = from > start ? from : start;
  if (bill.frequency === 'monthly_weekday') {
    // the same weekday every month, e.g. the 3rd Wednesday — taken from the anchor date (a 5th weekday means "last")
    if (lo > end) return out;
    for (let m = monthOf(lo); m <= monthOf(end); m = addMonthsToMonth(m, 1)) {
      const date = nthWeekdayOf(m, bill.anchor_date);
      if (date >= lo && date <= end) out.push(date);
    }
    return out;
  }
  if (bill.frequency === 'monthly_days') {
    // fixed days every month, e.g. the 1st and 15th; days past the month's end fall on its last day
    const days = parseMonthDays(bill.month_days);
    if (!days.length || lo > end) return out;
    for (let m = monthOf(lo); m <= monthOf(end); m = addMonthsToMonth(m, 1)) {
      const last = Number(monthEnd(m).slice(8));
      for (const d of [...new Set(days.map((x) => Math.min(x, last)))]) {
        const date = `${m}-${String(d).padStart(2, '0')}`;
        if (date >= lo && date <= end) out.push(date);
      }
    }
    return out;
  }
  const step = monthsStep(bill.frequency);
  const anchorDay = Number(bill.anchor_date.slice(8, 10));
  // jump close to `lo` instead of iterating from the anchor (n may be negative)
  let n = Math.floor(daysBetween(bill.anchor_date, lo) / periodDays(bill.frequency)) - 1;
  for (let guard = 0; guard < 1000; guard++, n++) {
    const d = step ? addMonths(bill.anchor_date, n * step, anchorDay) : addDays(bill.anchor_date, n * periodDays(bill.frequency));
    if (d > end) break;
    if (d >= lo) out.push(d);
  }
  return out;
}

/** Which weekday of the month a date is: weekday 0 (Sun)–6 (Sat), nth 1–4, or 5 meaning the last one. */
export function weekdayOfMonth(date: string): { weekday: number; nth: number } {
  return { weekday: new Date(date + 'T00:00:00Z').getUTCDay(), nth: Math.min(5, Math.ceil(Number(date.slice(8)) / 7)) };
}

/** The date in month 'YYYY-MM' that falls on the same weekday-of-month as `anchor` (e.g. the 3rd Wednesday). */
export function nthWeekdayOf(month: string, anchor: string): string {
  const { weekday, nth } = weekdayOfMonth(anchor);
  const first = new Date(month + '-01T00:00:00Z').getUTCDay();
  const firstDay = 1 + ((weekday - first + 7) % 7);
  const last = Number(monthEnd(month).slice(8));
  let day = firstDay + (nth - 1) * 7;
  while (day > last) day -= 7;
  if (nth === 5) while (day + 7 <= last) day += 7;
  return `${month}-${String(day).padStart(2, '0')}`;
}

export function parseMonthDays(s: string | null | undefined): number[] {
  return [...new Set((s ?? '').split(',').map((x) => Number(x.trim())).filter((n) => Number.isInteger(n) && n >= 1 && n <= 31))].sort((a, b) => a - b);
}

/** Window (days either side of a due date) in which a payment counts for that occurrence when auto-matching. */
export function graceDays(f: Frequency, monthDays?: string | null): number {
  if (f === 'once') return 30;
  if (f === 'monthly_days') return Math.min(12, Math.floor((30 / Math.max(1, parseMonthDays(monthDays).length)) * 0.4));
  return Math.min(12, Math.floor(periodDays(f) * 0.4));
}

function amountMatches(bill: Bill, amountCents: number): boolean {
  const expectsIncome = bill.kind === 'income';
  if (expectsIncome ? amountCents <= 0 : amountCents >= 0) return false;
  if (bill.amount_tolerance_pct === null || bill.amount_tolerance_pct === undefined) return true; // variable amount
  const diff = Math.abs(Math.abs(amountCents) - bill.amount_cents);
  return diff <= Math.max(100, (bill.amount_cents * bill.amount_tolerance_pct) / 100) || diff === 0;
}

export function billMatchesTx(bill: Bill, t: { description: string; payee: string | null; amount_cents: number; account_id: number; date?: string }): boolean {
  if (!bill.match_pattern) return false;
  if (bill.account_id && bill.account_id !== t.account_id) return false;
  // a one-time payment only matches near its due date
  if (bill.frequency === 'once' && t.date && Math.abs(daysBetween(bill.anchor_date, t.date)) > graceDays('once')) return false;
  const p = bill.match_pattern.toUpperCase();
  const hit = t.description.toUpperCase().includes(p) || (t.payee ?? '').toUpperCase().includes(p);
  return hit && amountMatches(bill, t.amount_cents);
}

/**
 * Auto-link transactions to active planned payments whose text + amount match. Transactions the user linked or
 * unlinked by hand (bill_locked) are never touched. Returns number linked.
 */
export function matchBills(opts: { ids?: number[]; billId?: number } = {}): number {
  const bills = all<Bill>(`SELECT * FROM bills WHERE active = 1 AND match_pattern IS NOT NULL AND match_pattern <> ''${opts.billId ? ` AND id = ${Number(opts.billId)}` : ''}`);
  if (!bills.length) return 0;
  let where = 'bill_id IS NULL AND bill_locked = 0';
  if (opts.ids) {
    if (!opts.ids.length) return 0;
    where += ` AND id IN (${opts.ids.map(Number).join(',')})`;
  }
  const rows = all<{ id: number; description: string; payee: string | null; amount_cents: number; account_id: number; category_id: number | null; date: string }>(
    `SELECT id, description, payee, amount_cents, account_id, category_id, date FROM transactions WHERE ${where} ORDER BY date`,
  );
  // one-time payments take a single transaction
  const onceTaken = new Set(all<{ bill_id: number }>("SELECT DISTINCT t.bill_id FROM transactions t JOIN bills b ON b.id = t.bill_id WHERE b.frequency = 'once'").map((r) => r.bill_id));
  let linked = 0;
  tx(() => {
    for (const t of rows) {
      const candidates = bills.filter((b) => !(b.frequency === 'once' && onceTaken.has(b.id)) && billMatchesTx(b, t));
      if (!candidates.length) continue;
      candidates.sort((a, b) => Math.abs(Math.abs(t.amount_cents) - a.amount_cents) - Math.abs(Math.abs(t.amount_cents) - b.amount_cents));
      const bill = candidates[0];
      run('UPDATE transactions SET bill_id = ?, category_id = COALESCE(category_id, ?) WHERE id = ?', bill.id, bill.category_id, t.id);
      if (bill.frequency === 'once') onceTaken.add(bill.id);
      linked++;
    }
  });
  return linked;
}

export interface Occurrence {
  bill_id: number;
  due_date: string;
  status: 'paid' | 'upcoming' | 'due_soon' | 'overdue';
  transaction_id: number | null;
  paid_cents: number | null;
  paid_date: string | null;
  manual: boolean;
}

/**
 * Due occurrences for a planned payment in [from, to], each matched to at most one linked transaction.
 * Transactions linked by hand to a specific due date are assigned to it first; the rest go to the nearest
 * due date within the grace window.
 */
export function billSchedule(bill: Bill, from: string, to: string): Occurrence[] {
  const grace = graceDays(bill.frequency, bill.month_days);
  const first = get<{ d: string | null }>('SELECT MIN(COALESCE(bill_due_date, date)) d FROM transactions WHERE bill_id = ?', bill.id)?.d;
  const dues = occurrences(bill, from, to, first ? addDays(first, -grace) : undefined);
  const pays = all<{ id: number; date: string; amount_cents: number; bill_due_date: string | null }>(
    'SELECT id, date, amount_cents, bill_due_date FROM transactions WHERE bill_id = ? AND (date BETWEEN ? AND ? OR bill_due_date BETWEEN ? AND ?) ORDER BY date',
    bill.id, addDays(from, -grace), addDays(to, grace), from, to,
  );
  const used = new Set<number>();
  const assigned = new Map<string, (typeof pays)[number]>();
  for (const due of dues) {
    const p = pays.find((x) => x.bill_due_date === due && !used.has(x.id));
    if (p) (assigned.set(due, p), used.add(p.id));
  }
  for (const due of dues) {
    if (assigned.has(due)) continue;
    let best: (typeof pays)[number] | undefined;
    for (const p of pays) {
      if (used.has(p.id) || p.bill_due_date) continue;
      const dist = Math.abs(daysBetween(due, p.date));
      if (dist <= grace && (!best || dist < Math.abs(daysBetween(due, best.date)))) best = p;
    }
    if (best) (assigned.set(due, best), used.add(best.id));
  }
  const t = today();
  return dues.map((due) => {
    const p = assigned.get(due);
    const status: Occurrence['status'] = p ? 'paid' : due < t ? 'overdue' : daysBetween(t, due) <= 3 ? 'due_soon' : 'upcoming';
    return { bill_id: bill.id, due_date: due, status, transaction_id: p?.id ?? null, paid_cents: p ? Math.abs(p.amount_cents) : null, paid_date: p?.date ?? null, manual: !!p?.bill_due_date };
  });
}

export function nextDue(bill: Bill): string | null {
  const t = today();
  if (bill.frequency === 'once') {
    const paid = get('SELECT 1 FROM transactions WHERE bill_id = ? LIMIT 1', bill.id);
    return paid ? null : bill.anchor_date;
  }
  const sched = billSchedule(bill, addDays(t, -periodDays(bill.frequency)), addDays(t, periodDays(bill.frequency) * 2 + 31));
  const unpaid = sched.find((o) => o.status !== 'paid');
  return unpaid?.due_date ?? null;
}


// ---------- recurring detection: suggest bills/subscriptions from history ----------
export interface Suggestion {
  payee: string;
  kind: Bill['kind'];
  frequency: Frequency;
  amount_cents: number;
  variable_amount: boolean;
  occurrences: number;
  last_date: string;
  next_date: string;
  category_id: number | null;
  match_pattern: string;
  account_id: number;
  sample_description: string;
}

const FREQ_WINDOWS: [Frequency, number, number][] = [
  ['weekly', 6, 8],
  ['biweekly', 13, 16],
  ['monthly', 26, 35],
  ['bimonthly', 56, 66],
  ['quarterly', 84, 98],
  ['semiannual', 170, 195],
  ['yearly', 350, 380],
];

export function detectRecurring(): Suggestion[] {
  const since = addDays(today(), -400);
  const rows = all<{ payee: string; date: string; amount_cents: number; category_id: number | null; account_id: number; description: string; kind: string | null }>(
    `SELECT t.payee, t.date, t.amount_cents, t.category_id, t.account_id, t.description, c.kind
       FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
      WHERE t.bill_id IS NULL AND t.date >= ? AND t.payee IS NOT NULL
        AND COALESCE(c.kind, '') <> 'transfer'
      ORDER BY t.date`,
    since,
  );
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    const key = `${r.account_id}|${r.payee.toUpperCase()}|${r.amount_cents < 0 ? 'out' : 'in'}`;
    const g = groups.get(key) ?? [];
    g.push(r);
    groups.set(key, g);
  }
  const bills = all<Bill>("SELECT * FROM bills WHERE match_pattern IS NOT NULL AND match_pattern <> ''");
  const out: Suggestion[] = [];
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    // collapse same-day duplicates
    const dates = [...new Set(g.map((r) => r.date))];
    if (dates.length < 2) continue;
    const gaps = dates.slice(1).map((d, i) => daysBetween(dates[i], d));
    const med = median(gaps);
    const win = FREQ_WINDOWS.find(([, lo, hi]) => med >= lo && med <= hi);
    if (!win) continue;
    const [frequency, lo, hi] = win;
    const minCount = frequency === 'yearly' || frequency === 'semiannual' ? 2 : 3;
    if (dates.length < minCount) continue;
    const consistent = gaps.filter((x) => x >= lo - 3 && x <= hi + 3).length / gaps.length;
    if (consistent < 0.75) continue;
    const amounts = g.map((r) => Math.abs(r.amount_cents));
    const medAmt = Math.round(median(amounts));
    const spread = Math.max(...amounts) - Math.min(...amounts);
    const variable = spread > Math.max(100, medAmt * 0.05);
    if (dates.length < 3 && variable) continue; // two sightings of a varying amount is too weak a signal
    const last = g[g.length - 1];
    const isIncome = last.amount_cents > 0;
    if (bills.some((b) => billMatchesTx(b, last))) continue;
    const step = monthsStep(frequency);
    const next = step ? addMonths(last.date, step) : addDays(last.date, periodDays(frequency));
    out.push({
      payee: last.payee,
      kind: isIncome ? 'income' : !variable && medAmt < 10000 ? 'subscription' : 'bill',
      frequency,
      amount_cents: medAmt,
      variable_amount: variable,
      occurrences: dates.length,
      last_date: last.date,
      next_date: next,
      category_id: last.category_id,
      match_pattern: last.payee,
      account_id: last.account_id,
      sample_description: last.description,
    });
  }
  return out.sort((a, b) => b.occurrences - a.occurrences || b.amount_cents - a.amount_cents);
}

// =====================================================================
// Categories helpers
// =====================================================================
export interface Category {
  id: number;
  name: string;
  parent_id: number | null;
  kind: 'expense' | 'income' | 'transfer';
  color: string | null;
  bucket_id: number | null;
}
/** Map category id -> ids of itself + all descendants. */
export function categoryTree(): { cats: Category[]; descendants: Map<number, number[]> } {
  const cats = all<Category>('SELECT * FROM categories ORDER BY name');
  const children = new Map<number, number[]>();
  for (const c of cats) if (c.parent_id) children.set(c.parent_id, [...(children.get(c.parent_id) ?? []), c.id]);
  const descendants = new Map<number, number[]>();
  const walk = (id: number): number[] => {
    if (descendants.has(id)) return descendants.get(id)!;
    const ids = [id, ...(children.get(id) ?? []).flatMap(walk)];
    descendants.set(id, ids);
    return ids;
  };
  cats.forEach((c) => walk(c.id));
  return { cats, descendants };
}

/** SQL expression giving the effective kind of a transaction (uncategorized: sign decides). Needs `t` and `c` aliases. */
export const EFFECTIVE_KIND = `COALESCE(c.kind, CASE WHEN t.amount_cents < 0 THEN 'expense' ELSE 'income' END)`;

/**
 * SQL expression giving the bucket a transaction counts toward: the one linked by hand, else its category's, else its
 * category group's; NULL when kept out of buckets by hand. Needs `t`, `c` (category) and `pc` (parent category) aliases.
 */
export const EFFECTIVE_BUCKET = `CASE WHEN t.bucket_excluded = 1 THEN NULL ELSE COALESCE(t.bucket_id, c.bucket_id, pc.bucket_id) END`;

export function txCount(where = '1=1'): number {
  return get<{ n: number }>(`SELECT COUNT(*) n FROM transactions WHERE ${where}`)!.n;
}
