import { Link2, PiggyBank, Plus, Search, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, qs, type FlowTotals, type MonthFlow, type Transaction } from '../api';
import { centsToInput, fmt, fmtDate, fmtMonth, monthRange, shiftMonth, thisMonth, toCents, todayISO } from '../format';
import { CategoryChip, CategorySelect, Empty, Modal, Money, MoneyInput, useData } from '../components/ui';

const PAGE = 200;

function presetRange(p: string): { from?: string; to?: string } {
  const t = todayISO();
  switch (p) {
    case 'this_month': return monthRange(thisMonth());
    case 'last_month': return monthRange(shiftMonth(thisMonth(), -1));
    case '90d': {
      const d = new Date();
      d.setDate(d.getDate() - 90);
      return { from: d.toISOString().slice(0, 10), to: t };
    }
    case 'ytd': return { from: `${t.slice(0, 4)}-01-01`, to: t };
    default: return {};
  }
}

export default function Transactions() {
  const { accounts, bills, buckets, toast, reload: reloadRef } = useData();
  const [params, setParams] = useSearchParams();
  const filters = Object.fromEntries(params.entries());
  const [rows, setRows] = useState<Transaction[]>([]);
  const [totals, setTotals] = useState<FlowTotals>({ total: 0, inflow_cents: 0, outflow_cents: 0, transfer_count: 0 });
  const [months, setMonths] = useState<MonthFlow[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [editing, setEditing] = useState<Transaction | 'new' | null>(null);
  const [inlineCat, setInlineCat] = useState<number | null>(null);
  const [search, setSearch] = useState(filters.q ?? '');

  const setFilter = (k: string, v: string | null | undefined) => {
    const p = new URLSearchParams(params);
    if (v) p.set(k, v);
    else p.delete(k);
    setParams(p, { replace: true });
  };
  const setRange = (preset: string) => {
    const p = new URLSearchParams(params);
    const r = presetRange(preset);
    p.delete('from');
    p.delete('to');
    if (r.from) p.set('from', r.from);
    if (r.to) p.set('to', r.to);
    if (preset !== 'all') p.set('range', preset);
    else p.delete('range');
    setParams(p, { replace: true });
  };

  // a month picked in the side panel is just a date range covering that month; picking it again clears it
  const pickedMonth = filters.from && monthRange(filters.from.slice(0, 7)).from === filters.from && monthRange(filters.from.slice(0, 7)).to === filters.to ? filters.from.slice(0, 7) : null;
  const pickMonth = (m: string) => {
    const p = new URLSearchParams(params);
    for (const k of ['from', 'to', 'range']) p.delete(k);
    if (m !== pickedMonth) {
      const r = monthRange(m);
      p.set('from', r.from);
      p.set('to', r.to);
    }
    setParams(p, { replace: true });
  };

  const query = params.toString();
  const apiFilters = () => {
    const f = Object.fromEntries(new URLSearchParams(query).entries());
    delete f.range;
    return f;
  };
  const loadMonths = async () => setMonths(await api<MonthFlow[]>(`/transactions/months${qs(apiFilters())}`));
  const load = async (offset = 0) => {
    setLoading(true);
    const [{ rows: page, ...t }] = await Promise.all([
      api<FlowTotals & { rows: Transaction[] }>(`/transactions${qs({ ...apiFilters(), limit: PAGE, offset })}`),
      offset ? undefined : loadMonths(),
    ]);
    setRows((prev) => (offset ? [...prev, ...page] : page));
    setTotals(t);
    setLoading(false);
  };
  useEffect(() => {
    load();
    setSelected(new Set());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  // debounce search box into the URL
  useEffect(() => {
    const t = setTimeout(() => (search !== (filters.q ?? '') ? setFilter('q', search) : undefined), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const updateRow = (t: Transaction) => setRows((rs) => rs.map((r) => (r.id === t.id ? t : r)));

  const quickCategorize = async (t: Transaction, categoryId: number | null) => {
    setInlineCat(null);
    const updated = await api<Transaction>(`/transactions/${t.id}`, { method: 'PUT', body: { category_id: categoryId } });
    updateRow(updated);
    // moving something in or out of a transfer category changes the totals
    const [{ rows: _, ...totalsNow }] = await Promise.all([api<FlowTotals & { rows: Transaction[] }>(`/transactions${qs({ ...apiFilters(), limit: 1 })}`), loadMonths()]);
    setTotals(totalsNow);
  };

  const bulk = async (body: Record<string, unknown>, msg: string) => {
    const r = await api<{ changed: number }>('/transactions/bulk', { body: { ids: [...selected], ...body } });
    toast(`${msg} ${r.changed} transactions`);
    setSelected(new Set());
    load();
    reloadRef();
  };

  const allSelected = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const toggle = (id: number) => setSelected((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  });

  const activeChips = useMemo(() => {
    const chips: { key: string; label: string }[] = [];
    if (filters.import_id) chips.push({ key: 'import_id', label: `From import #${filters.import_id}` });
    if (filters.bill_id) chips.push({ key: 'bill_id', label: filters.bill_id === 'any' ? 'Linked to any planned payment' : `Planned payment: ${bills.find((b) => b.id === Number(filters.bill_id))?.name ?? filters.bill_id}` });
    if (filters.bucket_id) chips.push({ key: 'bucket_id', label: `Bucket: ${buckets.find((b) => b.id === Number(filters.bucket_id))?.name ?? filters.bucket_id}` });
    if (filters.kind) chips.push({ key: 'kind', label: `Type: ${filters.kind}` });
    if (filters.from && !filters.range) chips.push({ key: 'from', label: `From ${fmtDate(filters.from)}` });
    if (filters.to && !filters.range) chips.push({ key: 'to', label: `To ${fmtDate(filters.to)}` });
    return chips;
  }, [filters, bills, buckets]);

  return (
    <div>
      <div className="page-head">
        <h1>Transactions</h1>
        <span className="spacer" />
        <button onClick={() => setEditing('new')}><Plus size={16} /> Add transaction</button>
      </div>

      <div className="card" style={{ marginBottom: 12, padding: 12 }}>
        <div className="row wrap">
          <div className="row" style={{ position: 'relative', flex: '1 1 220px' }}>
            <Search size={15} style={{ position: 'absolute', left: 10, color: 'var(--faint)' }} />
            <input placeholder="Search payee, description, notes, amount…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ paddingLeft: 30, width: '100%' }} />
          </div>
          <select value={filters.account_id ?? ''} onChange={(e) => setFilter('account_id', e.target.value)}>
            <option value="">All accounts</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
          <CategoryFilter value={filters.category_id ?? ''} onChange={(v) => setFilter('category_id', v)} />
          <select value={filters.range ?? (filters.from || filters.to ? 'custom' : 'all')} onChange={(e) => setRange(e.target.value)}>
            <option value="all">All dates</option>
            <option value="this_month">This month</option>
            <option value="last_month">Last month</option>
            <option value="90d">Last 90 days</option>
            <option value="ytd">Year to date</option>
            {(filters.from || filters.to) && !filters.range && <option value="custom">Custom range</option>}
          </select>
        </div>
        {activeChips.length > 0 && (
          <div className="row wrap" style={{ marginTop: 10 }}>
            {activeChips.map((c) => (
              <span key={c.key} className="badge blue">
                {c.label}
                <button className="ghost icon" style={{ padding: 0 }} onClick={() => setFilter(c.key, null)} aria-label="Remove filter"><X size={12} /></button>
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="row wrap" style={{ marginBottom: 10, minHeight: 34 }}>
        {selected.size > 0 ? (
          <>
            <strong>{selected.size} selected</strong>
            <CategorySelect className="compact" value={null} emptyLabel="Set category…" onChange={(id) => id && bulk({ category_id: id }, 'Categorized')} />
            <select className="compact" value="" onChange={(e) => e.target.value && bulk({ bill_id: e.target.value === 'none' ? null : Number(e.target.value) }, e.target.value === 'none' ? 'Unlinked' : 'Linked')}>
              <option value="">Link to planned payment…</option>
              <option value="none">— Remove link —</option>
              {bills.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
            <select className="compact" value="" aria-label="Link to bucket" onChange={(e) => e.target.value && bulk({ bucket: e.target.value }, 'Updated the bucket for')}>
              <option value="">Link to bucket…</option>
              {buckets.filter((b) => !b.archived).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              <option value="none">— Not in any bucket —</option>
              <option value="auto">— Follow category —</option>
            </select>
            <button className="small" onClick={() => bulk({ category_id: null }, 'Uncategorized')}>Clear category</button>
            <button className="small danger" onClick={() => confirm(`Delete ${selected.size} transactions?`) && bulk({ action: 'delete' }, 'Deleted')}><Trash2 size={14} /> Delete</button>
            <button className="small ghost" onClick={() => setSelected(new Set())}>Cancel</button>
          </>
        ) : (
          <span className="muted">
            {totals.total.toLocaleString()} transactions · <span className="pos">{fmt(totals.inflow_cents)} in</span> · <span className="neg">{fmt(totals.outflow_cents)} out</span>
            {totals.transfer_count > 0 && <> · {totals.transfer_count.toLocaleString()} transfer{totals.transfer_count === 1 ? '' : 's'} not counted</>}
          </span>
        )}
      </div>

      <div className="tx-layout">
      <div className="card flush">
        {rows.length === 0 && !loading ? (
          <Empty title="No transactions found" action={<a href="/import">Import a CSV</a>}>
            Try clearing filters, or import a CSV export from your bank.
          </Empty>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th style={{ width: 32 }}><input type="checkbox" checked={allSelected} onChange={() => setSelected(allSelected ? new Set() : new Set(rows.map((r) => r.id)))} aria-label="Select all" /></th>
                  <th>Date</th>
                  <th>Payee</th>
                  <th>Category</th>
                  <th>Account</th>
                  <th className="right">Amount</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((t) => (
                  <tr key={t.id} className={`clickable ${selected.has(t.id) ? 'selected' : ''}`} onClick={() => setEditing(t)}>
                    <td onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={selected.has(t.id)} onChange={() => toggle(t.id)} /></td>
                    <td className="nowrap muted">{fmtDate(t.date, { month: 'short', day: 'numeric', year: '2-digit' })}</td>
                    <td style={{ maxWidth: 360 }}>
                      <div className="row" style={{ gap: 6 }}>
                        <span className="ellipsis" style={{ fontWeight: 550 }}>{t.payee ?? t.description}</span>
                        {t.bill_name && <span className="badge blue" title="Linked planned payment"><Link2 size={11} />{t.bill_name}</span>}
                        {t.bucket_name && (
                          <span className="badge" title={t.bucket_id ? 'Bucket (linked by you)' : 'Bucket (from its category)'}>
                            <PiggyBank size={11} color={t.bucket_color ?? undefined} />{t.bucket_name}
                          </span>
                        )}
                      </div>
                      <div className="faint small ellipsis">{t.description}{t.notes ? ` · ${t.notes}` : ''}</div>
                    </td>
                    <td onClick={(e) => e.stopPropagation()} style={{ maxWidth: 220 }}>
                      {inlineCat === t.id ? (
                        <CategorySelect className="compact" autoFocus value={t.category_id} onChange={(id) => quickCategorize(t, id)} />
                      ) : (
                        <button className="ghost" style={{ padding: 0, maxWidth: '100%' }} onClick={() => setInlineCat(t.id)} title="Change category">
                          <CategoryChip id={t.category_id} name={t.category_name} color={t.category_color} />
                        </button>
                      )}
                    </td>
                    <td className="muted nowrap">{t.account_name}</td>
                    <td className="right"><Money cents={t.amount_cents} className={t.amount_cents > 0 ? 'pos' : ''} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {rows.length < totals.total && (
          <div style={{ padding: 12, textAlign: 'center' }}>
            <button onClick={() => load(rows.length)} disabled={loading}>Load more ({totals.total - rows.length} remaining)</button>
          </div>
        )}
      </div>
      {months.length > 0 && <MonthTotals months={months} picked={pickedMonth} onPick={pickMonth} />}
      </div>

      {editing && (
        <TransactionEditor
          tx={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(msg) => {
            setEditing(null);
            if (msg) toast(msg);
            load();
          }}
        />
      )}
    </div>
  );
}

/** Money in / out for every month, beside the list. Clicking a month shows just its transactions. */
function MonthTotals({ months, picked, onPick }: { months: MonthFlow[]; picked: string | null; onPick: (month: string) => void }) {
  const now = thisMonth();
  return (
    <aside className="card flush month-totals" aria-label="Monthly totals">
      <div className="month-totals-head"><h2>By month</h2></div>
      <div className="month-totals-list">
        {months.map((m) => {
          const net = m.inflow_cents + m.outflow_cents;
          return (
            <button key={m.month} className={`month-total ${m.month === picked ? 'on' : ''}`} aria-pressed={m.month === picked} onClick={() => onPick(m.month)} title={m.month === picked ? 'Show all dates' : `Show only ${fmtMonth(m.month)}`}>
              <strong>{fmtMonth(m.month, { month: 'short', year: 'numeric' })}{m.month === now && <span className="faint small" style={{ fontWeight: 400 }}> so far</span>}</strong>
              <span className="muted">In</span><span className="num pos">{fmt(m.inflow_cents)}</span>
              <span className="muted">Out</span><span className="num neg">{fmt(m.outflow_cents)}</span>
              <span className="muted">Net</span><span className="num" style={{ fontWeight: 650 }}>{fmt(net, { sign: true })}</span>
            </button>
          );
        })}
      </div>
    </aside>
  );
}

function CategoryFilter({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { categories } = useData();
  const tops = categories.filter((c) => !c.parent_id);
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">All categories</option>
      <option value="none">⚠ Uncategorized</option>
      {tops.map((t) => (
        <optgroup key={t.id} label={t.name}>
          <option value={t.id}>All {t.name}</option>
          {categories.filter((c) => c.parent_id === t.id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </optgroup>
      ))}
    </select>
  );
}

export function TransactionEditor({ tx, onClose, onSaved }: { tx: Transaction | null; onClose: () => void; onSaved: (msg?: string) => void }) {
  const { accounts, bills, buckets, catById } = useData();
  const isNew = !tx;
  const [f, setF] = useState({
    account_id: tx?.account_id ?? accounts[0]?.id ?? 0,
    date: tx?.date ?? todayISO(),
    payee: tx?.payee ?? '',
    description: tx?.description ?? '',
    amount: tx ? centsToInput(Math.abs(tx.amount_cents)) : '',
    direction: tx && tx.amount_cents > 0 ? 'in' : 'out',
    category_id: tx?.category_id ?? null,
    bill_id: tx?.bill_id ?? null,
    bucket: tx?.bucket_excluded ? 'none' : tx?.bucket_id ? String(tx.bucket_id) : 'auto',
    notes: tx?.notes ?? '',
  });
  const [applySimilar, setApplySimilar] = useState(false);
  const [createRule, setCreateRule] = useState(false);
  const [similarCount, setSimilarCount] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  // the bucket this would count toward if left to follow its category
  const cat = f.category_id ? catById.get(f.category_id) : undefined;
  const autoBucketId = cat?.bucket_id ?? (cat?.parent_id ? catById.get(cat.parent_id)?.bucket_id : null);
  const autoBucket = buckets.find((b) => b.id === autoBucketId);
  const categoryChanged = !isNew && f.category_id !== tx!.category_id;

  useEffect(() => {
    if (!tx?.payee) return;
    api<{ total: number }>(`/transactions${qs({ q: tx.payee, limit: 1 })}`).then((r) => setSimilarCount(Math.max(0, r.total - 1)));
  }, [tx]);

  const save = async () => {
    const cents = toCents(f.amount);
    if (cents === null) return setErr('Enter an amount');
    const amount_cents = f.direction === 'in' ? Math.abs(cents) : -Math.abs(cents);
    try {
      if (isNew) {
        if (!f.description.trim() && !f.payee.trim()) return setErr('Enter a payee');
        await api('/transactions', { body: { ...f, description: f.description || f.payee, amount_cents } });
        onSaved('Transaction added');
      } else {
        const r = await api<{ similar_updated: number }>(`/transactions/${tx!.id}`, {
          method: 'PUT',
          body: { date: f.date, payee: f.payee, amount_cents, category_id: f.category_id, bill_id: f.bill_id, bucket: f.bucket, notes: f.notes, apply_to_similar: categoryChanged && applySimilar, create_rule: createRule },
        });
        onSaved(r.similar_updated ? `Updated this and ${r.similar_updated} other transactions` : createRule ? 'Saved and created a rule' : undefined);
      }
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const remove = async () => {
    if (!confirm('Delete this transaction?')) return;
    await api(`/transactions/${tx!.id}`, { method: 'DELETE' });
    onSaved('Transaction deleted');
  };

  return (
    <Modal
      title={isNew ? 'Add transaction' : 'Edit transaction'}
      onClose={onClose}
      footer={
        <>
          {!isNew && <button className="danger ghost left" onClick={remove}><Trash2 size={15} /> Delete</button>}
          <button onClick={onClose}>Cancel</button>
          <button className="primary" onClick={save}>Save</button>
        </>
      }
    >
      {err && <div className="banner err" style={{ marginBottom: 12 }}>{err}</div>}
      <div className="form-grid">
        {isNew ? (
          <label className="field">
            Account
            <select value={f.account_id} onChange={(e) => set({ account_id: Number(e.target.value) })}>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
        ) : (
          <div className="field">
            <span className="field" style={{ display: 'block' }}>Bank description</span>
            <span className="small" style={{ color: 'var(--text)' }}>{tx!.description}</span>
            <span className="faint small">{tx!.account_name}</span>
          </div>
        )}
        <label className="field">
          Date
          <input type="date" value={f.date} onChange={(e) => set({ date: e.target.value })} />
        </label>
        <label className="field">
          Payee
          <input value={f.payee} onChange={(e) => set({ payee: e.target.value })} placeholder="Who was paid" autoFocus={isNew} />
        </label>
        <label className="field">
          Amount
          <div className="row">
            <select value={f.direction} onChange={(e) => set({ direction: e.target.value })} style={{ width: 120 }}>
              <option value="out">Money out</option>
              <option value="in">Money in</option>
            </select>
            <MoneyInput value={f.amount} onChange={(v) => set({ amount: v })} />
          </div>
        </label>
        <label className="field">
          Category
          <CategorySelect value={f.category_id} onChange={(id) => set({ category_id: id })} />
        </label>
        <label className="field">
          Planned payment
          <select value={f.bill_id ?? ''} onChange={(e) => set({ bill_id: e.target.value ? Number(e.target.value) : null })}>
            <option value="">— Not linked —</option>
            {bills.map((b) => <option key={b.id} value={b.id}>{b.name} ({fmt(b.amount_cents)})</option>)}
          </select>
        </label>
        <label className="field full">
          Bucket
          <select value={f.bucket} onChange={(e) => set({ bucket: e.target.value })}>
            <option value="auto">{autoBucket ? `Follow category: ${autoBucket.name}` : 'Follow category (no bucket)'}</option>
            {buckets.filter((b) => !b.archived || String(b.id) === f.bucket).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            <option value="none">Not in any bucket</option>
          </select>
          <span className="hint">Money out draws the bucket down; money in, like a refund, adds to it.</span>
        </label>
        <label className="field full">
          Notes
          <textarea rows={2} value={f.notes} onChange={(e) => set({ notes: e.target.value })} />
        </label>
        {!isNew && f.payee && f.category_id && (
          <div className="full stack" style={{ gap: 8, background: 'var(--surface-2)', padding: 12, borderRadius: 10 }}>
            {categoryChanged && similarCount > 0 && (
              <label className="check">
                <input type="checkbox" checked={applySimilar} onChange={(e) => setApplySimilar(e.target.checked)} />
                Also recategorize other transactions from "{f.payee}" (about {similarCount})
              </label>
            )}
            <label className="check">
              <input type="checkbox" checked={createRule} onChange={(e) => setCreateRule(e.target.checked)} />
              Always categorize "{f.payee}" this way in future imports
            </label>
          </div>
        )}
      </div>
    </Modal>
  );
}
