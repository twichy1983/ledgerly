import { CalendarClock, CheckCircle2, Plus, RefreshCw, Sparkles, Unlink } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, qs, type Bill, type Frequency, type Occurrence, type Transaction } from '../api';
import { FREQ_LABEL, centsToInput, fmt, fmtDate, fmtShortDate, relDay, toCents, todayISO } from '../format';
import { CategorySelect, Empty, Modal, Money, MoneyInput, useApi, useData } from '../components/ui';

const KIND_LABEL = { bill: 'Bill', subscription: 'Subscription', income: 'Income' } as const;
const STATUS: Record<Occurrence['status'], { label: string; cls: string }> = {
  paid: { label: 'Paid', cls: 'green' },
  overdue: { label: 'Not seen yet', cls: 'red' },
  due_soon: { label: 'Due soon', cls: 'amber' },
  upcoming: { label: 'Upcoming', cls: '' },
};

interface Suggestion {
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
}

function addDays(d: string, n: number) {
  const x = new Date(`${d}T00:00:00`);
  x.setDate(x.getDate() + n);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
}

export default function Bills() {
  const { bills, reload, toast } = useData();
  const [tab, setTab] = useState<'upcoming' | 'all' | 'suggestions'>('upcoming');
  const t = todayISO();
  const schedule = useApi<Occurrence[]>(`/bills/schedule${qs({ from: addDays(t, -31), to: addDays(t, 45) })}`, [bills]);
  const suggestions = useApi<Suggestion[]>('/bills/suggestions', [bills]);
  const [editing, setEditing] = useState<Partial<Bill> | null>(null);
  const [detail, setDetail] = useState<number | null>(null);

  const active = bills.filter((b) => b.active);
  const monthly = (k: Bill['kind']) => active.filter((b) => b.kind === k).reduce((s, b) => s + b.monthly_cents, 0);
  const next7 = (schedule.data ?? []).filter((o) => o.status !== 'paid' && o.kind !== 'income' && o.due_date >= t && o.due_date <= addDays(t, 7));

  const rematch = async () => {
    const r = await api<{ matched: number }>('/bills/match', { body: {} });
    toast(r.matched ? `Linked ${r.matched} more transactions to bills` : 'No new matches found');
    reload();
  };

  const fromSuggestion = (s: Suggestion): Partial<Bill> => ({
    name: s.payee,
    kind: s.kind,
    amount_cents: s.amount_cents,
    frequency: s.frequency,
    anchor_date: s.next_date,
    category_id: s.category_id,
    match_pattern: s.match_pattern,
    amount_tolerance_pct: s.variable_amount ? null : 10,
    account_id: s.account_id,
  });

  return (
    <div>
      <div className="page-head">
        <h1>Bills & Subscriptions</h1>
        <span className="spacer" />
        <button onClick={rematch} title="Re-scan transactions for bill payments"><RefreshCw size={15} /> Re-match payments</button>
        <button className="primary" onClick={() => setEditing({})}><Plus size={16} /> Add bill</button>
      </div>

      <div className="grid cols-4" style={{ marginBottom: 16 }}>
        <div className="card"><div className="stat-label">Bills / month</div><div className="stat-value">{fmt(monthly('bill'))}</div><div className="stat-sub">{active.filter((b) => b.kind === 'bill').length} active</div></div>
        <div className="card"><div className="stat-label">Subscriptions / month</div><div className="stat-value">{fmt(monthly('subscription'))}</div><div className="stat-sub">{fmt(monthly('subscription') * 12, { whole: true })} a year</div></div>
        <div className="card"><div className="stat-label">Recurring income / month</div><div className="stat-value pos">{fmt(monthly('income'))}</div></div>
        <div className="card"><div className="stat-label">Due next 7 days</div><div className="stat-value">{fmt(next7.reduce((s, o) => s + o.amount_cents, 0))}</div><div className="stat-sub">{next7.length} payment{next7.length === 1 ? '' : 's'}</div></div>
      </div>

      <div className="tabs">
        <button className={tab === 'upcoming' ? 'on' : ''} onClick={() => setTab('upcoming')}>Schedule</button>
        <button className={tab === 'all' ? 'on' : ''} onClick={() => setTab('all')}>All bills ({bills.length})</button>
        <button className={tab === 'suggestions' ? 'on' : ''} onClick={() => setTab('suggestions')}>
          <Sparkles size={14} /> Detected recurring {suggestions.data?.length ? <span className="badge amber">{suggestions.data.length}</span> : null}
        </button>
      </div>

      {tab === 'upcoming' && (
        <div className="card">
          {!bills.length ? (
            <Empty title="No bills yet" action={<button className="primary" onClick={() => setTab('suggestions')}>See detected recurring payments</button>}>
              Add bills and subscriptions to see when they're due and whether they've been paid. Imported transactions are matched to them automatically.
            </Empty>
          ) : (
            <Schedule items={schedule.data ?? []} onOpen={setDetail} />
          )}
        </div>
      )}

      {tab === 'all' && (
        <div className="stack">
          {(['bill', 'subscription', 'income'] as const).map((k) => {
            const list = bills.filter((b) => b.kind === k);
            if (!list.length) return null;
            return (
              <div className="card flush" key={k}>
                <div className="card-head"><h2>{KIND_LABEL[k]}s</h2><span className="muted">{fmt(monthly(k))}/mo</span></div>
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>Name</th><th>Schedule</th><th>Next due</th><th>Last paid</th><th>Category</th><th className="right">Amount</th></tr></thead>
                    <tbody>
                      {list.map((b) => (
                        <tr key={b.id} className="clickable" onClick={() => setDetail(b.id)} style={{ opacity: b.active ? 1 : 0.5 }}>
                          <td>
                            <div style={{ fontWeight: 600 }}>{b.name} {b.autopay ? <span className="badge">Autopay</span> : null} {!b.active && <span className="badge">Inactive</span>}</div>
                            <div className="faint small">{b.match_pattern ? `Matches "${b.match_pattern}" · ${b.linked_count} linked` : 'No auto-match pattern'}</div>
                          </td>
                          <td className="muted">{FREQ_LABEL[b.frequency]}</td>
                          <td className="nowrap">{b.next_due ? <>{fmtShortDate(b.next_due)} <span className="faint small">{relDay(b.next_due)}</span></> : '—'}</td>
                          <td className="nowrap">{b.last_paid_date ? <>{fmtShortDate(b.last_paid_date)} · <Money cents={b.last_paid_cents} /></> : <span className="faint">—</span>}</td>
                          <td className="muted">{b.category_name ?? '—'}</td>
                          <td className="right"><Money cents={b.amount_cents} />{b.amount_tolerance_pct === null && <div className="faint small">varies</div>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}
          {!bills.length && <div className="card"><Empty title="No bills yet">Use "Add bill" or check the detected recurring payments tab.</Empty></div>}
        </div>
      )}

      {tab === 'suggestions' && (
        <div className="card flush">
          <div className="card-head"><h2>Recurring payments found in your transactions</h2></div>
          <p className="muted" style={{ padding: '0 18px', margin: '4px 0 8px' }}>These payees show up on a regular schedule but aren't tracked as bills yet. Add one and its past and future payments link automatically.</p>
          {suggestions.data?.length ? (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Payee</th><th>Looks like</th><th>Seen</th><th>Last</th><th className="right">Typical amount</th><th /></tr></thead>
                <tbody>
                  {suggestions.data.map((s, i) => (
                    <tr key={i}>
                      <td style={{ fontWeight: 600 }}>{s.payee}</td>
                      <td><span className={`badge ${s.kind === 'income' ? 'green' : s.kind === 'subscription' ? 'blue' : ''}`}>{KIND_LABEL[s.kind]}</span> <span className="muted">{FREQ_LABEL[s.frequency]}</span></td>
                      <td className="muted">{s.occurrences}×</td>
                      <td className="muted nowrap">{fmtDate(s.last_date)}</td>
                      <td className="right"><Money cents={s.amount_cents} />{s.variable_amount && <div className="faint small">varies</div>}</td>
                      <td className="right"><button className="small primary" onClick={() => setEditing(fromSuggestion(s))}><Plus size={14} /> Track</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title="Nothing new detected">Import a few months of transactions and recurring charges will appear here.</Empty>
          )}
        </div>
      )}

      {editing && (
        <BillEditor
          bill={editing}
          onClose={() => setEditing(null)}
          onSaved={(b) => {
            setEditing(null);
            toast(b.matched ? `Saved — linked ${b.matched} past payments` : 'Saved');
            reload();
          }}
        />
      )}
      {detail && (
        <BillDetail
          id={detail}
          onClose={() => setDetail(null)}
          onEdit={(b) => (setDetail(null), setEditing(b))}
          onChanged={reload}
        />
      )}
    </div>
  );
}

function Schedule({ items, onOpen }: { items: Occurrence[]; onOpen: (id: number) => void }) {
  const t = todayISO();
  const groups = useMemo(() => {
    const overdue = items.filter((o) => o.status === 'overdue');
    const upcoming = items.filter((o) => o.status !== 'paid' && o.status !== 'overdue');
    const paid = items.filter((o) => o.status === 'paid').reverse();
    return [
      { title: 'Expected but not seen yet', hint: 'Due date passed with no matching payment imported', list: overdue },
      { title: 'Coming up', hint: 'Next 45 days', list: upcoming },
      { title: 'Recently paid', hint: 'Last 31 days', list: paid },
    ];
  }, [items]);
  return (
    <div className="stack" style={{ gap: 20 }}>
      {groups.map((g) =>
        g.list.length ? (
          <div key={g.title}>
            <div className="row" style={{ marginBottom: 4 }}><h3>{g.title}</h3><span className="faint small">{g.hint}</span></div>
            {g.list.map((o) => (
              <div className="cal-row clickable" key={`${o.bill_id}-${o.due_date}`} onClick={() => onOpen(o.bill_id)} style={{ cursor: 'pointer' }}>
                <div className="cal-date">
                  <div className="m">{fmtDate(o.due_date, { month: 'short' })}</div>
                  <div className="d">{Number(o.due_date.slice(8))}</div>
                </div>
                <div>
                  <div style={{ fontWeight: 600 }}>{o.name} {o.autopay ? <span className="badge">Autopay</span> : null}</div>
                  <div className="faint small">
                    {o.status === 'paid' ? `Paid ${fmtShortDate(o.paid_date)}${o.paid_cents !== o.amount_cents ? ` · ${fmt(o.paid_cents)}` : ''}` : o.due_date >= t ? relDay(o.due_date) : `${relDay(o.due_date)}`}
                    {o.category_name ? ` · ${o.category_name}` : ''}
                  </div>
                </div>
                <span className={`badge ${STATUS[o.status].cls}`}>{o.kind === 'income' && o.status === 'paid' ? 'Received' : STATUS[o.status].label}</span>
                <div className="right" style={{ minWidth: 90 }}>
                  <Money cents={o.kind === 'income' ? o.amount_cents : -o.amount_cents} className={o.kind === 'income' ? 'pos' : ''} />
                  {o.variable && <div className="faint small">estimate</div>}
                </div>
              </div>
            ))}
          </div>
        ) : null,
      )}
      {!items.length && <Empty title="Nothing due in this window" />}
    </div>
  );
}

export function BillEditor({ bill, onClose, onSaved }: { bill: Partial<Bill>; onClose: () => void; onSaved: (b: Bill & { matched: number }) => void }) {
  const { accounts } = useData();
  const [f, setF] = useState({
    name: bill.name ?? '',
    kind: bill.kind ?? 'bill',
    amount: centsToInput(bill.amount_cents ?? null),
    frequency: bill.frequency ?? 'monthly',
    anchor_date: bill.anchor_date ?? todayISO(),
    end_date: bill.end_date ?? '',
    category_id: bill.category_id ?? null,
    account_id: bill.account_id ?? null,
    match_pattern: bill.match_pattern ?? '',
    variable: bill.amount_tolerance_pct === null,
    tolerance: String(bill.amount_tolerance_pct ?? 10),
    autopay: !!bill.autopay,
    active: bill.active === undefined ? true : !!bill.active,
    notes: bill.notes ?? '',
  });
  const [err, setErr] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ rows: Transaction[]; total: number } | null>(null);
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));

  useEffect(() => {
    if (!f.match_pattern.trim()) return setPreview(null);
    const h = setTimeout(() => api(`/transactions${qs({ q: f.match_pattern.trim(), limit: 5 })}`).then(setPreview), 300);
    return () => clearTimeout(h);
  }, [f.match_pattern]);

  const save = async () => {
    const cents = toCents(f.amount);
    if (cents === null) return setErr('Enter the expected amount');
    const body = {
      name: f.name, kind: f.kind, amount_cents: Math.abs(cents), frequency: f.frequency, anchor_date: f.anchor_date, end_date: f.end_date || null,
      category_id: f.category_id, account_id: f.account_id, match_pattern: f.match_pattern, amount_tolerance_pct: f.variable ? null : Number(f.tolerance) || 0,
      autopay: f.autopay, active: f.active, notes: f.notes,
    };
    try {
      const r = await api<Bill & { matched: number }>(bill.id ? `/bills/${bill.id}` : '/bills', { method: bill.id ? 'PUT' : 'POST', body });
      onSaved(r);
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  return (
    <Modal title={bill.id ? `Edit ${bill.name}` : 'Add bill or subscription'} onClose={onClose} wide footer={<><button onClick={onClose}>Cancel</button><button className="primary" onClick={save}>Save</button></>}>
      {err && <div className="banner err" style={{ marginBottom: 12 }}>{err}</div>}
      <div className="form-grid">
        <label className="field">
          Name
          <input value={f.name} onChange={(e) => set({ name: e.target.value, match_pattern: !bill.match_pattern && f.match_pattern === f.name ? e.target.value : f.match_pattern })} autoFocus placeholder="e.g. Netflix, Rent, Electric" />
        </label>
        <label className="field">
          Type
          <div className="segmented">
            {(['bill', 'subscription', 'income'] as const).map((k) => (
              <button key={k} className={f.kind === k ? 'on' : ''} onClick={() => set({ kind: k })}>{KIND_LABEL[k]}</button>
            ))}
          </div>
        </label>
        <label className="field">
          Expected amount
          <MoneyInput value={f.amount} onChange={(v) => set({ amount: v })} />
        </label>
        <label className="field">
          How often
          <select value={f.frequency} onChange={(e) => set({ frequency: e.target.value as Frequency })}>
            {Object.entries(FREQ_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label className="field">
          Next due date <span className="hint">— sets the schedule</span>
          <input type="date" value={f.anchor_date} onChange={(e) => set({ anchor_date: e.target.value })} />
        </label>
        <label className="field">
          Category
          <CategorySelect value={f.category_id} onChange={(id) => set({ category_id: id })} emptyLabel="— none —" />
        </label>
        <div className="full" style={{ background: 'var(--surface-2)', borderRadius: 10, padding: 12 }}>
          <div className="form-grid">
            <label className="field">
              Match transactions containing
              <input value={f.match_pattern} onChange={(e) => set({ match_pattern: e.target.value })} placeholder="e.g. NETFLIX" />
              <span className="hint">Text from the bank description or payee. Matching payments link to this bill automatically.</span>
            </label>
            <div className="stack" style={{ gap: 8 }}>
              <label className="field">
                Paid from
                <select value={f.account_id ?? ''} onChange={(e) => set({ account_id: e.target.value ? Number(e.target.value) : null })}>
                  <option value="">Any account</option>
                  {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </label>
              <label className="check"><input type="checkbox" checked={f.variable} onChange={(e) => set({ variable: e.target.checked })} /> Amount varies (utilities, card payments)</label>
              {!f.variable && (
                <label className="check">Match amounts within <input className="compact" style={{ width: 56 }} value={f.tolerance} onChange={(e) => set({ tolerance: e.target.value })} />% of expected</label>
              )}
            </div>
            {preview && (
              <div className="full small">
                <span className="muted">{preview.total} existing transaction{preview.total === 1 ? '' : 's'} contain this text{preview.total ? ', e.g.' : '.'}</span>
                {preview.rows.map((r) => (
                  <div key={r.id} className="row" style={{ gap: 12 }}>
                    <span className="faint nowrap">{fmtShortDate(r.date)}</span>
                    <span className="ellipsis">{r.description}</span>
                    <span className="spacer" />
                    <Money cents={r.amount_cents} />
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
        <label className="check"><input type="checkbox" checked={f.autopay} onChange={(e) => set({ autopay: e.target.checked })} /> On autopay</label>
        <label className="check"><input type="checkbox" checked={f.active} onChange={(e) => set({ active: e.target.checked })} /> Active</label>
        <label className="field">
          Ends on <span className="hint">(optional)</span>
          <input type="date" value={f.end_date} onChange={(e) => set({ end_date: e.target.value })} />
        </label>
        <label className="field">
          Notes
          <input value={f.notes} onChange={(e) => set({ notes: e.target.value })} />
        </label>
      </div>
    </Modal>
  );
}

function BillDetail({ id, onClose, onEdit, onChanged }: { id: number; onClose: () => void; onEdit: (b: Bill) => void; onChanged: () => void }) {
  const { toast } = useData();
  const d = useApi<Bill & { schedule: Occurrence[]; payments: (Transaction & { account_name: string })[] }>(`/bills/${id}`);
  if (!d.data) return null;
  const b = d.data;
  const unlink = async (txId: number) => {
    await api(`/transactions/${txId}`, { method: 'PUT', body: { bill_id: null } });
    d.reload();
    onChanged();
  };
  const del = async () => {
    if (!confirm(`Delete "${b.name}"? Linked transactions are kept, just unlinked.`)) return;
    await api(`/bills/${id}`, { method: 'DELETE' });
    toast('Bill deleted');
    onChanged();
    onClose();
  };
  return (
    <Modal
      title={<span className="row"><CalendarClock size={18} /> {b.name}</span>}
      onClose={onClose}
      wide
      footer={<><button className="danger ghost left" onClick={del}>Delete</button><Link to={`/transactions?bill_id=${id}`} className="btn">All payments</Link><button className="primary" onClick={() => onEdit(b)}>Edit</button></>}
    >
      <div className="grid cols-4" style={{ marginBottom: 16 }}>
        <div><div className="stat-label">Expected</div><div className="stat-value" style={{ fontSize: 20 }}>{fmt(b.amount_cents)}</div><div className="stat-sub">{FREQ_LABEL[b.frequency]}</div></div>
        <div><div className="stat-label">Next due</div><div className="stat-value" style={{ fontSize: 20 }}>{b.next_due ? fmtShortDate(b.next_due) : '—'}</div><div className="stat-sub">{b.next_due ? relDay(b.next_due) : ''}</div></div>
        <div><div className="stat-label">Avg. recent payment</div><div className="stat-value" style={{ fontSize: 20 }}>{fmt(b.avg_paid_cents)}</div></div>
        <div><div className="stat-label">Per year</div><div className="stat-value" style={{ fontSize: 20 }}>{fmt(b.monthly_cents * 12, { whole: true })}</div></div>
      </div>
      <div className="grid cols-2">
        <div>
          <h3 style={{ marginBottom: 6 }}>Schedule</h3>
          {b.schedule.slice(0, 14).map((o) => (
            <div className="list-item" key={o.due_date}>
              {o.status === 'paid' ? <CheckCircle2 size={16} className="pos" /> : <span className="dot" style={{ background: o.status === 'overdue' ? 'var(--neg)' : 'var(--border)', margin: '0 3px' }} />}
              <span>{fmtDate(o.due_date)}</span>
              <span className="spacer" />
              <span className={`badge ${STATUS[o.status].cls}`}>{STATUS[o.status].label}</span>
            </div>
          ))}
          {!b.schedule.length && <div className="muted">No due dates yet.</div>}
        </div>
        <div>
          <h3 style={{ marginBottom: 6 }}>Linked payments ({b.payments.length})</h3>
          {b.payments.slice(0, 14).map((p) => (
            <div className="list-item" key={p.id}>
              <span className="nowrap">{fmtDate(p.date)}</span>
              <span className="faint small ellipsis">{p.account_name}</span>
              <span className="spacer" />
              <Money cents={p.amount_cents} />
              <button className="ghost icon" title="Unlink from this bill" onClick={() => unlink(p.id)}><Unlink size={14} /></button>
            </div>
          ))}
          {!b.payments.length && <div className="muted">No payments linked yet. {b.match_pattern ? `Looking for "${b.match_pattern}".` : 'Add a match pattern to link payments automatically.'}</div>}
        </div>
      </div>
    </Modal>
  );
}
