import { Router } from 'express';
import { SETTINGS, all, get, getSettings, run, tx } from '../db.ts';
import { EFFECTIVE_BUCKET, EFFECTIVE_KIND, applyRules, findRule, loadRules, matchBills } from '../services.ts';
import { HttpError, cleanPayee, intOrNull, isISODate, required, strOrNull } from '../util.ts';

export const core = Router();

const ACCOUNT_TYPES = ['checking', 'savings', 'credit_card', 'cash', 'loan', 'other'];
const KINDS = ['expense', 'income', 'transfer'];
const MATCH_TYPES = ['contains', 'starts_with', 'equals', 'regex'];

// ---------------------------------------------------------------- settings
core.get('/settings', (_req, res) => {
  res.json(getSettings());
});

core.put('/settings', (req, res) => {
  const body = req.body ?? {};
  tx(() => {
    for (const [k, v] of Object.entries(body)) {
      const s = SETTINGS[k];
      if (!s) throw new HttpError(400, `Unknown setting ${k}`);
      if (!s.values.includes(String(v))) throw new HttpError(400, `Invalid value for ${k}`);
      run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', k, String(v));
    }
  });
  res.json(getSettings());
});

// ---------------------------------------------------------------- accounts
core.get('/accounts', (_req, res) => {
  res.json(
    all(`SELECT a.*, COALESCE(SUM(t.amount_cents), 0) AS balance_cents, COUNT(t.id) AS tx_count,
                MAX(t.date) AS last_tx_date
           FROM accounts a LEFT JOIN transactions t ON t.account_id = a.id
          GROUP BY a.id ORDER BY a.name`).map((a) => ({ ...a, import_profile: a.import_profile ? JSON.parse(a.import_profile) : null })),
  );
});
core.post('/accounts', (req, res) => {
  const { name, type, institution } = req.body;
  if (type && !ACCOUNT_TYPES.includes(type)) throw new HttpError(400, 'Invalid account type');
  const { id } = run('INSERT INTO accounts (name, type, institution) VALUES (?, ?, ?)', required(name, 'Name'), type ?? 'checking', strOrNull(institution));
  res.json(get('SELECT * FROM accounts WHERE id = ?', id));
});
core.put('/accounts/:id', (req, res) => {
  const { name, type, institution } = req.body;
  if (type && !ACCOUNT_TYPES.includes(type)) throw new HttpError(400, 'Invalid account type');
  run('UPDATE accounts SET name = ?, type = ?, institution = ? WHERE id = ?', required(name, 'Name'), type, strOrNull(institution), Number(req.params.id));
  res.json(get('SELECT * FROM accounts WHERE id = ?', Number(req.params.id)));
});
core.delete('/accounts/:id', (req, res) => {
  run('DELETE FROM accounts WHERE id = ?', Number(req.params.id));
  res.json({ ok: true });
});

// ---------------------------------------------------------------- categories
core.get('/categories', (_req, res) => {
  res.json(
    all(`SELECT c.*, (SELECT COUNT(*) FROM transactions t WHERE t.category_id = c.id) AS tx_count
           FROM categories c ORDER BY CASE c.kind WHEN 'income' THEN 0 WHEN 'expense' THEN 1 ELSE 2 END, c.name`),
  );
});
core.post('/categories', (req, res) => {
  const { name, parent_id, kind, color } = req.body;
  const parent = parent_id ? get('SELECT * FROM categories WHERE id = ?', Number(parent_id)) : null;
  if (parent_id && !parent) throw new HttpError(400, 'Parent not found');
  const k = parent ? parent.kind : (kind ?? 'expense');
  if (!KINDS.includes(k)) throw new HttpError(400, 'Invalid kind');
  const { id } = run('INSERT INTO categories (name, parent_id, kind, color) VALUES (?, ?, ?, ?)', required(name, 'Name'), parent?.id ?? null, k, strOrNull(color));
  res.json(get('SELECT * FROM categories WHERE id = ?', id));
});
core.put('/categories/:id', (req, res) => {
  const id = Number(req.params.id);
  const { name, parent_id, kind, color } = req.body;
  if (parent_id && Number(parent_id) === id) throw new HttpError(400, 'A category cannot be its own parent');
  const parent = parent_id ? get('SELECT * FROM categories WHERE id = ?', Number(parent_id)) : null;
  const k = parent ? parent.kind : kind;
  if (!KINDS.includes(k)) throw new HttpError(400, 'Invalid kind');
  tx(() => {
    run('UPDATE categories SET name = ?, parent_id = ?, kind = ?, color = ? WHERE id = ?', required(name, 'Name'), parent?.id ?? null, k, strOrNull(color), id);
    run('UPDATE categories SET kind = ? WHERE parent_id = ?', k, id);
  });
  res.json(get('SELECT * FROM categories WHERE id = ?', id));
});
core.delete('/categories/:id', (req, res) => {
  run('DELETE FROM categories WHERE id = ?', Number(req.params.id));
  res.json({ ok: true });
});

// ---------------------------------------------------------------- rules
core.get('/rules', (_req, res) => {
  res.json(all(`SELECT r.*, c.name AS category_name FROM rules r LEFT JOIN categories c ON c.id = r.category_id
                ORDER BY r.priority DESC, length(r.pattern) DESC, r.id DESC`));
});
function ruleBody(b: any) {
  const match_type = b.match_type ?? 'contains';
  if (!MATCH_TYPES.includes(match_type)) throw new HttpError(400, 'Invalid match type');
  const pattern = required(b.pattern, 'Pattern');
  if (match_type === 'regex') {
    try {
      new RegExp(pattern);
    } catch {
      throw new HttpError(400, 'Invalid regular expression');
    }
  }
  const category_id = intOrNull(b.category_id);
  const payee = strOrNull(b.payee);
  if (!category_id && !payee) throw new HttpError(400, 'A rule must set a category or rename the payee');
  return [match_type, pattern, payee, category_id, intOrNull(b.priority) ?? 10] as const;
}
core.post('/rules', (req, res) => {
  const { id } = run('INSERT INTO rules (match_type, pattern, payee, category_id, priority) VALUES (?, ?, ?, ?, ?)', ...ruleBody(req.body));
  const applied = req.body.apply ? applyRules({ overwrite: !!req.body.overwrite }) : 0;
  res.json({ ...get('SELECT * FROM rules WHERE id = ?', id), applied });
});
core.put('/rules/:id', (req, res) => {
  run('UPDATE rules SET match_type = ?, pattern = ?, payee = ?, category_id = ?, priority = ? WHERE id = ?', ...ruleBody(req.body), Number(req.params.id));
  res.json(get('SELECT * FROM rules WHERE id = ?', Number(req.params.id)));
});
core.delete('/rules/:id', (req, res) => {
  run('DELETE FROM rules WHERE id = ?', Number(req.params.id));
  res.json({ ok: true });
});
core.post('/rules/apply', (req, res) => {
  res.json({ changed: applyRules({ overwrite: !!req.body?.overwrite }) });
});

// ---------------------------------------------------------------- transactions
function txFilters(q: any) {
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (q.account_id) (where.push('t.account_id = ?'), params.push(Number(q.account_id)));
  if (q.category_id === 'none') where.push('t.category_id IS NULL');
  else if (q.category_id) {
    // include subcategories
    where.push('(t.category_id = ? OR t.category_id IN (SELECT id FROM categories WHERE parent_id = ?))');
    params.push(Number(q.category_id), Number(q.category_id));
  }
  if (q.bill_id === 'any') where.push('t.bill_id IS NOT NULL');
  else if (q.bill_id) (where.push('t.bill_id = ?'), params.push(Number(q.bill_id)));
  if (q.kind) (where.push(`COALESCE(c.kind, CASE WHEN t.amount_cents < 0 THEN 'expense' ELSE 'income' END) = ?`), params.push(String(q.kind)));
  if (isISODate(q.from)) (where.push('t.date >= ?'), params.push(q.from));
  if (isISODate(q.to)) (where.push('t.date <= ?'), params.push(q.to));
  if (q.import_id) (where.push('t.import_id = ?'), params.push(Number(q.import_id)));
  if (q.bucket_id) {
    // like the bucket's balance: category spending counts from its start month, hand-linked transactions always do
    where.push(`${EFFECTIVE_BUCKET} = ? AND (t.bucket_id IS NOT NULL OR t.date >= (SELECT start_month || '-01' FROM buckets WHERE id = ?))`);
    params.push(Number(q.bucket_id), Number(q.bucket_id));
  }
  if (q.q) {
    const s = `%${String(q.q).trim()}%`;
    where.push('(t.description LIKE ? OR t.payee LIKE ? OR t.notes LIKE ? OR c.name LIKE ? OR CAST(ABS(t.amount_cents) / 100.0 AS TEXT) LIKE ?)');
    params.push(s, s, s, s, s);
  }
  return { sql: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
}

const TX_SELECT = `SELECT t.*, a.name AS account_name, c.name AS category_name, c.kind AS category_kind,
                          COALESCE(c.color, pc.color) AS category_color, pc.name AS parent_category_name, b.name AS bill_name,
                          bk.name AS bucket_name, bk.color AS bucket_color
                     FROM transactions t
                     JOIN accounts a ON a.id = t.account_id
                     LEFT JOIN categories c ON c.id = t.category_id
                     LEFT JOIN categories pc ON pc.id = c.parent_id
                     LEFT JOIN bills b ON b.id = t.bill_id
                     LEFT JOIN buckets bk ON bk.id = ${EFFECTIVE_BUCKET} AND (t.bucket_id IS NOT NULL OR t.date >= bk.start_month || '-01')`;

/** Reads a bucket choice from the client: 'auto' (follow the category), 'none' (no bucket), or a bucket id. */
function bucketLink(v: unknown): { id: number | null; excluded: 0 | 1 } {
  if (v === 'auto') return { id: null, excluded: 0 };
  if (v === 'none') return { id: null, excluded: 1 };
  const id = intOrNull(v);
  if (!id || !get('SELECT 1 FROM buckets WHERE id = ?', id)) throw new HttpError(400, 'Choose a bucket');
  return { id, excluded: 0 };
}

/**
 * Money in / money out columns. Transfers (card payments, moves between your own accounts) are neither, so they are left
 * out, unless the filter picks something specific that may itself be a transfer.
 */
function flowColumns(q: any): string {
  const counted = q.category_id || q.kind || q.bill_id || q.bucket_id ? '1' : `${EFFECTIVE_KIND} <> 'transfer'`;
  return `COALESCE(SUM(CASE WHEN t.amount_cents > 0 AND ${counted} THEN t.amount_cents END), 0) AS inflow_cents,
          COALESCE(SUM(CASE WHEN t.amount_cents < 0 AND ${counted} THEN t.amount_cents END), 0) AS outflow_cents,
          COALESCE(SUM(NOT (${counted})), 0) AS transfer_count`;
}
const TX_TOTALS_FROM = 'FROM transactions t LEFT JOIN categories c ON c.id = t.category_id LEFT JOIN categories pc ON pc.id = c.parent_id';

/** Money in and out per calendar month, newest first. Follows every filter except the date range. */
core.get('/transactions/months', (req, res) => {
  const { sql, params } = txFilters({ ...req.query, from: undefined, to: undefined });
  res.json(all(`SELECT substr(t.date, 1, 7) AS month, COUNT(*) AS total, ${flowColumns(req.query)} ${TX_TOTALS_FROM} ${sql} GROUP BY 1 ORDER BY 1 DESC`, ...params));
});

core.get('/transactions', (req, res) => {
  const { sql, params } = txFilters(req.query);
  const limit = Math.min(Number(req.query.limit) || 100, 1000);
  const offset = Number(req.query.offset) || 0;
  const sort = req.query.sort === 'amount' ? 't.amount_cents' : req.query.sort === 'payee' ? 'COALESCE(t.payee, t.description)' : 't.date';
  const dir = req.query.dir === 'asc' ? 'ASC' : 'DESC';
  const rows = all(`${TX_SELECT} ${sql} ORDER BY ${sort} ${dir}, t.id DESC LIMIT ? OFFSET ?`, ...params, limit, offset);
  const totals = get(`SELECT COUNT(*) AS total, ${flowColumns(req.query)} ${TX_TOTALS_FROM} ${sql}`, ...params);
  res.json({ rows, ...totals });
});

core.post('/transactions', (req, res) => {
  const b = req.body;
  if (!isISODate(b.date)) throw new HttpError(400, 'Date must be YYYY-MM-DD');
  const amount = intOrNull(b.amount_cents);
  if (amount === null) throw new HttpError(400, 'Amount is required');
  const description = required(b.description, 'Description');
  const bucket = bucketLink(b.bucket ?? 'auto');
  const { id } = run(
    'INSERT INTO transactions (account_id, date, amount_cents, description, payee, category_id, notes, fingerprint, bucket_id, bucket_excluded) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    Number(b.account_id), b.date, amount, description, strOrNull(b.payee) ?? cleanPayee(description), intOrNull(b.category_id), strOrNull(b.notes),
    `manual:${Date.now()}:${Math.random()}`, bucket.id, bucket.excluded,
  );
  if (!b.category_id) applyRules({ ids: [id] });
  matchBills({ ids: [id] });
  res.json(get(`${TX_SELECT} WHERE t.id = ?`, id));
});

core.put('/transactions/:id', (req, res) => {
  const id = Number(req.params.id);
  const cur = get('SELECT * FROM transactions WHERE id = ?', id);
  if (!cur) throw new HttpError(404, 'Transaction not found');
  const b = req.body;
  const next = {
    date: b.date !== undefined ? b.date : cur.date,
    amount_cents: b.amount_cents !== undefined ? intOrNull(b.amount_cents) : cur.amount_cents,
    payee: b.payee !== undefined ? strOrNull(b.payee) : cur.payee,
    category_id: b.category_id !== undefined ? intOrNull(b.category_id) : cur.category_id,
    bill_id: b.bill_id !== undefined ? intOrNull(b.bill_id) : cur.bill_id,
    notes: b.notes !== undefined ? strOrNull(b.notes) : cur.notes,
  };
  if (!isISODate(next.date)) throw new HttpError(400, 'Date must be YYYY-MM-DD');
  const bucket = b.bucket !== undefined ? bucketLink(b.bucket) : null;
  let similar = 0;
  tx(() => {
    run('UPDATE transactions SET date = ?, amount_cents = ?, payee = ?, category_id = ?, bill_id = ?, notes = ? WHERE id = ?',
      next.date, next.amount_cents, next.payee, next.category_id, next.bill_id, next.notes, id);
    if (bucket) run('UPDATE transactions SET bucket_id = ?, bucket_excluded = ? WHERE id = ?', bucket.id, bucket.excluded, id);
    // a hand-made link change sticks: auto-matching won't override it
    if (next.bill_id !== cur.bill_id) run('UPDATE transactions SET bill_locked = 1, bill_due_date = NULL WHERE id = ?', id);
    // "apply to all from this payee"
    if (b.apply_to_similar && next.payee && b.category_id !== undefined) {
      similar = run('UPDATE transactions SET category_id = ? WHERE payee = ? COLLATE NOCASE AND id <> ?', next.category_id, next.payee, id).changes;
    }
    if (b.create_rule && next.payee && next.category_id) {
      const exists = get("SELECT id FROM rules WHERE match_type = 'equals' AND pattern = ? COLLATE NOCASE", next.payee);
      if (exists) run('UPDATE rules SET category_id = ? WHERE id = ?', next.category_id, exists.id);
      else run("INSERT INTO rules (match_type, pattern, category_id, priority) VALUES ('equals', ?, ?, 20)", next.payee, next.category_id);
    }
  });
  res.json({ ...get(`${TX_SELECT} WHERE t.id = ?`, id), similar_updated: similar });
});

core.post('/transactions/bulk', (req, res) => {
  const ids: number[] = (req.body.ids ?? []).map(Number).filter(Number.isFinite);
  if (!ids.length) throw new HttpError(400, 'No transactions selected');
  const inList = ids.join(',');
  let changed = 0;
  tx(() => {
    if (req.body.action === 'delete') changed = run(`DELETE FROM transactions WHERE id IN (${inList})`).changes;
    if ('category_id' in req.body) changed = run(`UPDATE transactions SET category_id = ? WHERE id IN (${inList})`, intOrNull(req.body.category_id)).changes;
    if ('bill_id' in req.body) changed = run(`UPDATE transactions SET bill_id = ?, bill_due_date = NULL, bill_locked = 1 WHERE id IN (${inList})`, intOrNull(req.body.bill_id)).changes;
    if ('bucket' in req.body) {
      const bucket = bucketLink(req.body.bucket);
      changed = run(`UPDATE transactions SET bucket_id = ?, bucket_excluded = ? WHERE id IN (${inList})`, bucket.id, bucket.excluded).changes;
    }
  });
  res.json({ changed });
});

core.delete('/transactions/:id', (req, res) => {
  run('DELETE FROM transactions WHERE id = ?', Number(req.params.id));
  res.json({ ok: true });
});

// ---------------------------------------------------------------- CSV import
// The browser parses the CSV and maps columns; the server receives normalized rows.
interface ImportRow {
  date: string;
  amount_cents: number;
  description: string;
}

core.post('/import', (req, res) => {
  const accountId = Number(req.body.account_id);
  const account = get('SELECT * FROM accounts WHERE id = ?', accountId);
  if (!account) throw new HttpError(400, 'Choose an account to import into');
  const rows: ImportRow[] = req.body.rows ?? [];
  if (!Array.isArray(rows) || !rows.length) throw new HttpError(400, 'No rows to import');
  for (const [i, r] of rows.entries()) {
    if (!isISODate(r.date) || !Number.isInteger(r.amount_cents) || typeof r.description !== 'string')
      throw new HttpError(400, `Row ${i + 1} is malformed`);
  }
  const rules = loadRules();
  const result = tx(() => {
    if (req.body.profile) run('UPDATE accounts SET import_profile = ? WHERE id = ?', JSON.stringify(req.body.profile), accountId);
    const imp = run('INSERT INTO imports (account_id, filename, row_count) VALUES (?, ?, ?)', accountId, strOrNull(req.body.filename), rows.length);
    // Fingerprint = date|amount|description + occurrence index, so two identical coffees on the same day both import,
    // but re-importing an overlapping statement skips what is already there.
    const seen = new Map<string, number>();
    const newIds: number[] = [];
    let skipped = 0;
    let categorized = 0;
    for (const r of rows) {
      const desc = r.description.replace(/\s+/g, ' ').trim();
      const base = `${r.date}|${r.amount_cents}|${desc.toUpperCase()}`;
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      const fp = `${base}#${n}`;
      if (get('SELECT 1 FROM transactions WHERE account_id = ? AND fingerprint = ?', accountId, fp)) {
        skipped++;
        continue;
      }
      let payee = cleanPayee(desc);
      let category: number | null = null;
      const rule = findRule(rules, desc, payee);
      if (rule) {
        payee = rule.payee ?? payee;
        category = rule.category_id;
        if (category) categorized++;
      }
      newIds.push(
        run('INSERT INTO transactions (account_id, date, amount_cents, description, payee, category_id, import_id, fingerprint) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          accountId, r.date, r.amount_cents, desc, payee, category, imp.id, fp).id,
      );
    }
    run('UPDATE imports SET imported_count = ?, skipped_count = ? WHERE id = ?', newIds.length, skipped, imp.id);
    const matched = matchBills({ ids: newIds });
    return { import_id: imp.id, imported: newIds.length, skipped, categorized, matched_to_bills: matched };
  });
  res.json(result);
});

core.get('/imports', (_req, res) => {
  res.json(all(`SELECT i.*, a.name AS account_name,
                       (SELECT MIN(date) FROM transactions WHERE import_id = i.id) AS first_date,
                       (SELECT MAX(date) FROM transactions WHERE import_id = i.id) AS last_date
                  FROM imports i JOIN accounts a ON a.id = i.account_id ORDER BY i.id DESC LIMIT 50`));
});
core.delete('/imports/:id', (req, res) => {
  // undo an import: cascades to its transactions
  const n = run('DELETE FROM transactions WHERE import_id = ?', Number(req.params.id)).changes;
  run('DELETE FROM imports WHERE id = ?', Number(req.params.id));
  res.json({ deleted: n });
});
