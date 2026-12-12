import { Router } from 'express';
import { all, get, getSettings, run, tx } from '../db.ts';
import {
  type Bill, EFFECTIVE_BUCKET, EFFECTIVE_KIND, FREQUENCIES, billSchedule, parseMonthDays, categoryTree, detectRecurring, matchBills, nextDue, txCount,
} from '../services.ts';
import {
  HttpError, addDays, addMonthsToMonth, daysBetween, intOrNull, isISODate, isMonth, monthEnd, monthOf, monthStart, monthsBetween, required, strOrNull, today,
} from '../util.ts';

export const planning = Router();

const MONTHLY_FACTOR: Record<string, number> = { once: 0, weekly: 52 / 12, biweekly: 26 / 12, monthly: 1, monthly_weekday: 1, bimonthly: 1 / 2, quarterly: 1 / 3, semiannual: 1 / 6, yearly: 1 / 12 };
const BILL_KINDS = ['bill', 'subscription', 'income'];
const monthlyFactor = (b: Pick<Bill, 'frequency' | 'month_days'>) =>
  b.frequency === 'monthly_days' ? parseMonthDays(b.month_days).length : (MONTHLY_FACTOR[b.frequency] ?? 1);

function monthParam(v: unknown): string {
  return isMonth(v) ? v : monthOf(today());
}

// ================================================================ bills & subscriptions
function decorateBill(b: Bill & Record<string, any>) {
  const stats = get<{ n: number; last_date: string | null; avg_cents: number | null }>(
    `SELECT COUNT(*) n, MAX(date) last_date, CAST(AVG(ABS(amount_cents)) AS INTEGER) avg_cents
       FROM (SELECT * FROM transactions WHERE bill_id = ? ORDER BY date DESC LIMIT 6)`,
    b.id,
  )!;
  const last = stats.last_date ? get('SELECT date, amount_cents FROM transactions WHERE bill_id = ? ORDER BY date DESC LIMIT 1', b.id) : null;
  return {
    ...b,
    next_due: b.active ? nextDue(b) : null,
    linked_count: txCount(`bill_id = ${Number(b.id)}`),
    last_paid_date: last?.date ?? null,
    last_paid_cents: last ? Math.abs(last.amount_cents) : null,
    avg_paid_cents: stats.avg_cents,
    monthly_cents: Math.round(b.amount_cents * monthlyFactor(b)),
  };
}

planning.get('/bills', (_req, res) => {
  const bills = all<Bill & { category_name: string | null; account_name: string | null }>(
    `SELECT b.*, c.name AS category_name, a.name AS account_name FROM bills b
       LEFT JOIN categories c ON c.id = b.category_id LEFT JOIN accounts a ON a.id = b.account_id
      ORDER BY b.active DESC, b.name`,
  );
  res.json(bills.map(decorateBill));
});

function billBody(b: any) {
  const kind = b.kind ?? 'bill';
  if (!BILL_KINDS.includes(kind)) throw new HttpError(400, 'Invalid kind');
  const frequency = b.frequency ?? 'monthly';
  if (!FREQUENCIES.includes(frequency)) throw new HttpError(400, 'Invalid frequency');
  if (!isISODate(b.anchor_date)) throw new HttpError(400, 'Due date is required');
  if (b.end_date && !isISODate(b.end_date)) throw new HttpError(400, 'Invalid end date');
  const amount = intOrNull(b.amount_cents);
  if (amount === null || amount < 0) throw new HttpError(400, 'Amount is required');
  let monthDays: string | null = null;
  if (frequency === 'monthly_days') {
    const days = parseMonthDays(Array.isArray(b.month_days) ? b.month_days.join(',') : String(b.month_days ?? ''));
    if (days.length < 2 || days.length > 6) throw new HttpError(400, 'Pick 2 to 6 different days of the month');
    monthDays = days.join(',');
  }
  const tol = b.amount_tolerance_pct === null || b.amount_tolerance_pct === '' || b.amount_tolerance_pct === undefined ? null : Number(b.amount_tolerance_pct);
  return [
    required(b.name, 'Name'), kind, amount, frequency, b.anchor_date, strOrNull(b.end_date), intOrNull(b.category_id), intOrNull(b.account_id),
    strOrNull(b.match_pattern), tol, b.autopay ? 1 : 0, b.active === false || b.active === 0 ? 0 : 1, strOrNull(b.notes), monthDays,
  ] as const;
}
const BILL_COLS = 'name, kind, amount_cents, frequency, anchor_date, end_date, category_id, account_id, match_pattern, amount_tolerance_pct, autopay, active, notes, month_days';

planning.post('/bills', (req, res) => {
  const { id } = run(`INSERT INTO bills (${BILL_COLS}) VALUES (${BILL_COLS.split(',').map(() => '?').join(',')})`, ...billBody(req.body));
  const matched = matchBills({ billId: id });
  res.json({ ...decorateBill(get('SELECT * FROM bills WHERE id = ?', id)!), matched });
});
planning.put('/bills/:id', (req, res) => {
  const id = Number(req.params.id);
  run(`UPDATE bills SET ${BILL_COLS.split(',').map((c) => `${c.trim()} = ?`).join(', ')} WHERE id = ?`, ...billBody(req.body), id);
  const matched = matchBills({ billId: id });
  res.json({ ...decorateBill(get('SELECT * FROM bills WHERE id = ?', id)!), matched });
});
planning.delete('/bills/:id', (req, res) => {
  run('DELETE FROM bills WHERE id = ?', Number(req.params.id));
  res.json({ ok: true });
});
planning.post('/bills/match', (_req, res) => {
  res.json({ matched: matchBills() });
});
planning.get('/bills/suggestions', (_req, res) => {
  res.json(detectRecurring());
});

/** All due occurrences across active bills in a window, with paid/overdue status. */
planning.get('/bills/schedule', (req, res) => {
  const t = today();
  const from = isISODate(req.query.from) ? req.query.from : addDays(t, -30);
  const to = isISODate(req.query.to) ? req.query.to : addDays(t, 30);
  const bills = all<Bill & { category_name: string | null }>(
    'SELECT b.*, c.name AS category_name FROM bills b LEFT JOIN categories c ON c.id = b.category_id WHERE b.active = 1',
  );
  const out = bills.flatMap((b) =>
    billSchedule(b, from, to).map((o) => ({ ...o, name: b.name, kind: b.kind, amount_cents: b.amount_cents, autopay: b.autopay, category_name: b.category_name, variable: b.amount_tolerance_pct === null })),
  );
  out.sort((a, b) => a.due_date.localeCompare(b.due_date) || a.name.localeCompare(b.name));
  res.json(out);
});

// ---------------------------------------------------------------- manual linking
const LINK_TX_SELECT = `SELECT t.id, t.date, t.amount_cents, t.description, t.payee, t.bill_id, t.bill_due_date, t.bill_locked,
                               a.name AS account_name, b.name AS bill_name
                          FROM transactions t JOIN accounts a ON a.id = t.account_id LEFT JOIN bills b ON b.id = t.bill_id`;

/** Transactions that could be the payment for one due date of a planned payment, best guesses first. */
planning.get('/bills/:id/candidates', (req, res) => {
  const bill = get<Bill>('SELECT * FROM bills WHERE id = ?', Number(req.params.id));
  if (!bill) throw new HttpError(404, 'Planned payment not found');
  const due = isISODate(req.query.due) ? req.query.due : bill.anchor_date;
  const income = bill.kind === 'income';
  const rows = all<any>(
    `${LINK_TX_SELECT} WHERE t.date BETWEEN ? AND ? AND t.amount_cents ${income ? '>' : '<'} 0 ORDER BY t.date`,
    addDays(due, -45), addDays(due, 45),
  );
  const words = [bill.match_pattern, bill.name].filter(Boolean).join(' ').toUpperCase().split(/\W+/).filter((w) => w.length >= 3);
  const scored = rows.map((t) => {
    const text = `${t.description} ${t.payee ?? ''}`.toUpperCase();
    const textHit = bill.match_pattern && text.includes(bill.match_pattern.toUpperCase()) ? 1 : words.some((w) => text.includes(w)) ? 0.6 : 0;
    const amtDiff = Math.abs(Math.abs(t.amount_cents) - bill.amount_cents) / Math.max(bill.amount_cents, 100);
    const dayDiff = Math.abs(daysBetween(due, t.date));
    const score = textHit * 3 + Math.max(0, 1 - amtDiff) * 2 + Math.max(0, 1 - dayDiff / 45) - (t.bill_id ? 1.5 : 0);
    return { ...t, score: Math.round(score * 100) / 100 };
  });
  scored.sort((a, b) => b.score - a.score);
  res.json(scored.slice(0, 30));
});

/** Link a transaction to a planned payment by hand, optionally to a specific due date. */
planning.post('/bills/:id/link', (req, res) => {
  const bill = get<Bill>('SELECT * FROM bills WHERE id = ?', Number(req.params.id));
  if (!bill) throw new HttpError(404, 'Planned payment not found');
  const txId = Number(req.body.transaction_id);
  if (!get('SELECT 1 FROM transactions WHERE id = ?', txId)) throw new HttpError(404, 'Transaction not found');
  const due = isISODate(req.body.due_date) ? req.body.due_date : null;
  tx(() => {
    // a due date holds one payment: release whatever was hand-linked to it before
    if (due) run('UPDATE transactions SET bill_due_date = NULL WHERE bill_id = ? AND bill_due_date = ? AND id <> ?', bill.id, due, txId);
    run('UPDATE transactions SET bill_id = ?, bill_due_date = ?, bill_locked = 1, category_id = COALESCE(category_id, ?) WHERE id = ?', bill.id, due, bill.category_id, txId);
  });
  res.json({ ok: true });
});

/** Unlink a transaction from its planned payment; it stays unlinked even when auto-matching runs again. */
planning.post('/bills/unlink', (req, res) => {
  run('UPDATE transactions SET bill_id = NULL, bill_due_date = NULL, bill_locked = 1 WHERE id = ?', Number(req.body.transaction_id));
  res.json({ ok: true });
});

planning.get('/bills/:id', (req, res) => {
  const b = get<Bill>('SELECT * FROM bills WHERE id = ?', Number(req.params.id));
  if (!b) throw new HttpError(404, 'Bill not found');
  const t = today();
  res.json({
    ...decorateBill(b),
    schedule: billSchedule(b, b.anchor_date < addDays(t, -365) ? b.anchor_date : addDays(t, -365), b.anchor_date > addDays(t, 60) ? b.anchor_date : addDays(t, 60)).reverse(),
    payments: all(`SELECT t.*, a.name AS account_name FROM transactions t JOIN accounts a ON a.id = t.account_id WHERE t.bill_id = ? ORDER BY t.date DESC LIMIT 60`, b.id),
  });
});

// ================================================================ spending plan (budgets)
function spentByCategory(from: string, to: string): Map<number | null, number> {
  const rows = all<{ category_id: number | null; spent: number }>(
    `SELECT t.category_id, -SUM(t.amount_cents) AS spent FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
      WHERE t.date BETWEEN ? AND ? AND ${EFFECTIVE_KIND} = 'expense' GROUP BY t.category_id`,
    from, to,
  );
  return new Map(rows.map((r) => [r.category_id, r.spent]));
}

function budgetFor(month: string): Map<number, { amount: number; override: boolean }> {
  const rows = all<{ category_id: number; month: string; amount_cents: number }>("SELECT * FROM budgets WHERE month IN ('*', ?)", month);
  const m = new Map<number, { amount: number; override: boolean }>();
  for (const r of rows.filter((r) => r.month === '*')) m.set(r.category_id, { amount: r.amount_cents, override: false });
  for (const r of rows.filter((r) => r.month !== '*')) m.set(r.category_id, { amount: r.amount_cents, override: true });
  return m;
}

function monthSummary(month: string) {
  const from = monthStart(month);
  const to = monthEnd(month);
  const totals = get<{ income: number; expense: number }>(
    `SELECT COALESCE(SUM(CASE WHEN ${EFFECTIVE_KIND} = 'income' THEN t.amount_cents END), 0) AS income,
            COALESCE(-SUM(CASE WHEN ${EFFECTIVE_KIND} = 'expense' THEN t.amount_cents END), 0) AS expense
       FROM transactions t LEFT JOIN categories c ON c.id = t.category_id WHERE t.date BETWEEN ? AND ?`,
    from, to,
  )!;
  const bills = all<Bill>('SELECT * FROM bills WHERE active = 1');
  let billsExpected = 0;
  let billsPaid = 0;
  let incomeExpected = 0;
  for (const b of bills) {
    for (const o of billSchedule(b, from, to)) {
      if (b.kind === 'income') incomeExpected += b.amount_cents;
      else {
        billsExpected += b.amount_cents;
        if (o.status === 'paid') billsPaid += o.paid_cents ?? 0;
      }
    }
  }
  const bucketContrib = get<{ s: number }>('SELECT COALESCE(SUM(monthly_cents), 0) s FROM buckets WHERE archived = 0 AND start_month <= ?', month)!.s;
  return { month, income_cents: totals.income, expense_cents: totals.expense, net_cents: totals.income - totals.expense, income_expected_cents: incomeExpected, bills_expected_cents: billsExpected, bills_paid_cents: billsPaid, bucket_contrib_cents: bucketContrib };
}

planning.get('/budgets', (req, res) => {
  const month = monthParam(req.query.month);
  const { cats, descendants } = categoryTree();
  const spent = spentByCategory(monthStart(month), monthEnd(month));
  const avgFrom = monthStart(addMonthsToMonth(month, -3));
  const avgTo = addDays(monthStart(month), -1);
  const prior = spentByCategory(avgFrom, avgTo);
  const budgets = budgetFor(month);
  const sumOver = (m: Map<number | null, number>, ids: number[]) => ids.reduce((s, id) => s + (m.get(id) ?? 0), 0);
  const rows = cats
    .filter((c) => c.kind === 'expense')
    .map((c) => {
      const ids = descendants.get(c.id)!;
      const bud = budgets.get(c.id);
      return {
        ...c,
        budget_cents: bud?.amount ?? null,
        budget_is_override: bud?.override ?? false,
        spent_cents: sumOver(spent, ids),
        avg3_cents: Math.round(sumOver(prior, ids) / 3),
      };
    });
  // total budgeted: per top-level group, the larger of the group's own budget and the sum of its children's
  let budgeted = 0;
  for (const top of rows.filter((r) => !r.parent_id)) {
    const childSum = rows.filter((r) => r.parent_id === top.id).reduce((s, r) => s + (r.budget_cents ?? 0), 0);
    budgeted += Math.max(top.budget_cents ?? 0, childSum);
  }
  res.json({
    month,
    categories: rows,
    uncategorized_spent_cents: spent.get(null) ?? 0,
    budgeted_cents: budgeted,
    summary: monthSummary(month),
  });
});

planning.put('/budgets', (req, res) => {
  const categoryId = Number(req.body.category_id);
  const month = req.body.month === '*' ? '*' : isMonth(req.body.month) ? req.body.month : null;
  if (!month) throw new HttpError(400, "month must be 'YYYY-MM' or '*'");
  const amount = intOrNull(req.body.amount_cents);
  tx(() => {
    if (amount === null) run('DELETE FROM budgets WHERE category_id = ? AND month = ?', categoryId, month);
    else run('INSERT INTO budgets (category_id, month, amount_cents) VALUES (?, ?, ?) ON CONFLICT (category_id, month) DO UPDATE SET amount_cents = excluded.amount_cents', categoryId, month, amount);
    // setting the default clears any one-month override for the month being viewed
    if (month === '*' && isMonth(req.body.view_month)) run('DELETE FROM budgets WHERE category_id = ? AND month = ?', categoryId, req.body.view_month);
  });
  res.json({ ok: true });
});

/** Sum of category goals for a month: per top-level group, the larger of the group goal and its children's goals. */
function budgetedTotal(month: string): number {
  const budgets = budgetFor(month);
  const { cats } = categoryTree();
  let total = 0;
  for (const top of cats.filter((c) => !c.parent_id && c.kind === 'expense')) {
    const childSum = cats.filter((c) => c.parent_id === top.id).reduce((s, c) => s + (budgets.get(c.id)?.amount ?? 0), 0);
    total += Math.max(budgets.get(top.id)?.amount ?? 0, childSum);
  }
  return total;
}

// ================================================================ spending plan (expected payments for a month)
planning.get('/plan', (req, res) => {
  const month = monthParam(req.query.month);
  const from = monthStart(month);
  const to = monthEnd(month);
  const t = today();
  const bills = all<Bill & { category_name: string | null }>(
    'SELECT b.*, c.name AS category_name FROM bills b LEFT JOIN categories c ON c.id = b.category_id WHERE b.active = 1',
  );
  const txInfo = (id: number | null) => (id ? get(`${LINK_TX_SELECT} WHERE t.id = ?`, id) : null);
  const decorate = (b: (typeof bills)[number]) => (o: ReturnType<typeof billSchedule>[number]) => ({
    ...o,
    name: b.name, kind: b.kind, frequency: b.frequency, month_days: b.month_days, anchor_date: b.anchor_date, amount_cents: b.amount_cents, autopay: b.autopay,
    category_name: b.category_name, variable: b.amount_tolerance_pct === null, transaction: txInfo(o.transaction_id),
  });
  const items = bills.flatMap((b) => billSchedule(b, from, to).map(decorate(b)));
  items.sort((a, b) => a.due_date.localeCompare(b.due_date) || a.name.localeCompare(b.name));
  // when viewing the current month, also surface anything from the previous 60 days that never showed up
  const earlier = month === monthOf(t)
    ? bills.flatMap((b) => billSchedule(b, addDays(from, -60), addDays(from, -1)).filter((o) => o.status === 'overdue').map(decorate(b)))
    : [];
  // paychecks due the 16th–end of last month, which can fund this month's 1st–15th pay period
  const prevMonth = addMonthsToMonth(month, -1);
  const prevIncome = bills.filter((b) => b.kind === 'income')
    .flatMap((b) => billSchedule(b, `${prevMonth}-16`, monthEnd(prevMonth)).map(decorate(b)));
  res.json({
    month, summary: monthSummary(month), budgeted_cents: budgetedTotal(month), items, earlier_unpaid: earlier,
    prev_income: prevIncome, settings: getSettings(),
  });
});

// ================================================================ buckets (sinking funds)
interface Bucket {
  id: number;
  name: string;
  monthly_cents: number;
  target_cents: number | null;
  target_date: string | null;
  start_month: string;
  color: string | null;
  notes: string | null;
  archived: number;
}

function bucketState(b: Bucket, month: string) {
  const end = monthEnd(month);
  const months = month >= b.start_month ? monthsBetween(b.start_month, month) + 1 : 0;
  const adjustments = all('SELECT * FROM bucket_adjustments WHERE bucket_id = ? ORDER BY date DESC, id DESC', b.id);
  const adjTotal = adjustments.filter((a) => a.date <= end).reduce((s, a) => s + a.amount_cents, 0);
  // Spending that follows a category only counts from the bucket's start month; a transaction linked by hand always counts.
  const spent = (from: string) => get<{ s: number }>(
    `SELECT COALESCE(-SUM(t.amount_cents), 0) s FROM transactions t
       LEFT JOIN categories c ON c.id = t.category_id LEFT JOIN categories pc ON pc.id = c.parent_id
      WHERE ${EFFECTIVE_BUCKET} = ? AND t.date BETWEEN ? AND ? AND (t.bucket_id IS NOT NULL OR t.date >= ?)`,
    b.id, from, end, monthStart(b.start_month),
  )!.s;
  const spentTotal = spent('0000-01-01');
  const spentMonth = spent(monthStart(month));
  const contributed = b.monthly_cents * months + adjTotal;
  const balance = contributed - spentTotal;
  let monthlyNeeded: number | null = null;
  if (b.target_cents && b.target_date) {
    const left = Math.max(1, monthsBetween(month, monthOf(b.target_date)));
    monthlyNeeded = Math.max(0, Math.ceil((b.target_cents - balance) / left));
  }
  return {
    ...b,
    categories: all('SELECT id, name, parent_id FROM categories WHERE bucket_id = ? ORDER BY name', b.id),
    months_funded: months,
    contributed_cents: contributed,
    spent_total_cents: spentTotal,
    spent_month_cents: spentMonth,
    balance_cents: balance,
    monthly_needed_cents: monthlyNeeded,
    adjustments,
  };
}

planning.get('/buckets', (req, res) => {
  const month = monthParam(req.query.month);
  res.json(all<Bucket>('SELECT * FROM buckets ORDER BY archived, name').map((b) => bucketState(b, month)));
});

function bucketBody(b: any) {
  const start = isMonth(b.start_month) ? b.start_month : monthOf(today());
  if (b.target_date && !isISODate(b.target_date)) throw new HttpError(400, 'Invalid target date');
  return [required(b.name, 'Name'), intOrNull(b.monthly_cents) ?? 0, intOrNull(b.target_cents), strOrNull(b.target_date), start, strOrNull(b.color), strOrNull(b.notes), b.archived ? 1 : 0] as const;
}
function setBucketCategories(bucketId: number, ids: unknown) {
  if (!Array.isArray(ids)) return;
  run('UPDATE categories SET bucket_id = NULL WHERE bucket_id = ?', bucketId);
  for (const cid of ids) run('UPDATE categories SET bucket_id = ? WHERE id = ?', bucketId, Number(cid));
}
const BUCKET_COLS = 'name, monthly_cents, target_cents, target_date, start_month, color, notes, archived';

planning.post('/buckets', (req, res) => {
  const id = tx(() => {
    const { id } = run(`INSERT INTO buckets (${BUCKET_COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, ...bucketBody(req.body));
    setBucketCategories(id, req.body.category_ids);
    if (intOrNull(req.body.opening_cents)) run('INSERT INTO bucket_adjustments (bucket_id, date, amount_cents, note) VALUES (?, ?, ?, ?)', id, today(), intOrNull(req.body.opening_cents), 'Starting balance');
    return id;
  });
  res.json(bucketState(get('SELECT * FROM buckets WHERE id = ?', id)!, monthOf(today())));
});
planning.put('/buckets/:id', (req, res) => {
  const id = Number(req.params.id);
  tx(() => {
    run(`UPDATE buckets SET ${BUCKET_COLS.split(', ').map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, ...bucketBody(req.body), id);
    setBucketCategories(id, req.body.category_ids);
  });
  res.json(bucketState(get('SELECT * FROM buckets WHERE id = ?', id)!, monthOf(today())));
});
planning.delete('/buckets/:id', (req, res) => {
  run('DELETE FROM buckets WHERE id = ?', Number(req.params.id));
  res.json({ ok: true });
});
planning.post('/buckets/:id/adjustments', (req, res) => {
  const amount = intOrNull(req.body.amount_cents);
  if (!amount) throw new HttpError(400, 'Amount is required');
  const date = isISODate(req.body.date) ? req.body.date : today();
  run('INSERT INTO bucket_adjustments (bucket_id, date, amount_cents, note) VALUES (?, ?, ?, ?)', Number(req.params.id), date, amount, strOrNull(req.body.note));
  res.json({ ok: true });
});
planning.delete('/buckets/:id/adjustments/:aid', (req, res) => {
  run('DELETE FROM bucket_adjustments WHERE id = ? AND bucket_id = ?', Number(req.params.aid), Number(req.params.id));
  res.json({ ok: true });
});

// ================================================================ reports
function monthlyTrend(fromMonth: string, toMonth: string) {
  const rows = all<{ month: string; income: number; expense: number }>(
    `SELECT substr(t.date, 1, 7) AS month,
            COALESCE(SUM(CASE WHEN ${EFFECTIVE_KIND} = 'income' THEN t.amount_cents END), 0) AS income,
            COALESCE(-SUM(CASE WHEN ${EFFECTIVE_KIND} = 'expense' THEN t.amount_cents END), 0) AS expense
       FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
      WHERE t.date BETWEEN ? AND ? GROUP BY month`,
    monthStart(fromMonth), monthEnd(toMonth),
  );
  const byMonth = new Map(rows.map((r) => [r.month, r]));
  const out = [];
  for (let m = fromMonth; m <= toMonth; m = addMonthsToMonth(m, 1)) {
    const r = byMonth.get(m);
    out.push({ month: m, income_cents: r?.income ?? 0, expense_cents: r?.expense ?? 0, net_cents: (r?.income ?? 0) - (r?.expense ?? 0) });
  }
  return out;
}

function byCategory(from: string, to: string, kind: 'expense' | 'income') {
  return all(
    `SELECT t.category_id, c.name, c.parent_id, pc.name AS parent_name, COALESCE(pc.color, c.color) AS color,
            ${kind === 'expense' ? '-' : ''}SUM(t.amount_cents) AS amount_cents, COUNT(*) AS count
       FROM transactions t LEFT JOIN categories c ON c.id = t.category_id LEFT JOIN categories pc ON pc.id = c.parent_id
      WHERE t.date BETWEEN ? AND ? AND ${EFFECTIVE_KIND} = ?
      GROUP BY t.category_id ORDER BY amount_cents DESC`,
    from, to, kind,
  );
}

planning.get('/reports', (req, res) => {
  const t = today();
  const from = isISODate(req.query.from) ? req.query.from : monthStart(addMonthsToMonth(monthOf(t), -5));
  const to = isISODate(req.query.to) ? req.query.to : t;
  res.json({
    from,
    to,
    monthly: monthlyTrend(monthOf(from), monthOf(to)),
    expense_by_category: byCategory(from, to, 'expense'),
    income_by_category: byCategory(from, to, 'income'),
    top_payees: all(
      `SELECT COALESCE(t.payee, t.description) AS payee, -SUM(t.amount_cents) AS amount_cents, COUNT(*) AS count
         FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
        WHERE t.date BETWEEN ? AND ? AND ${EFFECTIVE_KIND} = 'expense'
        GROUP BY COALESCE(t.payee, t.description) ORDER BY amount_cents DESC LIMIT 15`,
      from, to,
    ),
  });
});

// ================================================================ dashboard
planning.get('/dashboard', (req, res) => {
  const t = today();
  const month = monthParam(req.query.month);
  const from = monthStart(month);
  const to = monthEnd(month);
  const bills = all<Bill>('SELECT * FROM bills WHERE active = 1');
  const upcoming = bills
    .flatMap((b) => billSchedule(b, addDays(t, -14), addDays(t, 21)).map((o) => ({ ...o, name: b.name, kind: b.kind, amount_cents: b.amount_cents, autopay: b.autopay })))
    .filter((o) => o.status !== 'paid')
    .sort((a, b) => a.due_date.localeCompare(b.due_date));
  const budgets = budgetFor(month);
  const { cats, descendants } = categoryTree();
  const spent = spentByCategory(from, to);
  const budgetRows = cats
    .filter((c) => budgets.has(c.id))
    .map((c) => ({ id: c.id, name: c.name, budget_cents: budgets.get(c.id)!.amount, spent_cents: descendants.get(c.id)!.reduce((s, id) => s + (spent.get(id) ?? 0), 0) }))
    .sort((a, b) => b.spent_cents / (b.budget_cents || 1) - a.spent_cents / (a.budget_cents || 1));
  res.json({
    month,
    summary: monthSummary(month),
    trend: monthlyTrend(addMonthsToMonth(month, -5), month),
    spending_by_category: byCategory(from, to, 'expense'),
    upcoming_bills: upcoming,
    budgets: budgetRows,
    buckets: all<Bucket>('SELECT * FROM buckets WHERE archived = 0 ORDER BY name').map((b) => bucketState(b, month)),
    uncategorized_count: txCount('category_id IS NULL'),
    transaction_count: txCount(),
    recent: all(`SELECT t.*, c.name AS category_name, a.name AS account_name FROM transactions t
                   JOIN accounts a ON a.id = t.account_id LEFT JOIN categories c ON c.id = t.category_id
                  ORDER BY t.date DESC, t.id DESC LIMIT 8`),
  });
});
