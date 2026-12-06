import { CalendarClock, CheckCircle2, Link2, Plus, RefreshCw, Search, Sparkles, Unlink } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, qs, type Bill, type Frequency, type MonthSummary, type Occurrence, type Transaction } from '../api';
import { DEFAULT_MONTH_DAYS, FREQ_LABEL, centsToInput, dayOfMonth, freqLabel, parseMonthDays, weekdayOfMonthLabel, fmt, fmtDate, fmtMonth, fmtShortDate, relDay, thisMonth, toCents, todayISO } from '../format';
import { CategorySelect, Empty, Modal, Money, MoneyInput, MonthNav, useApi, useData } from '../components/ui';

const KIND_LABEL = { bill: 'Bill', subscription: 'Subscription', income: 'Income' } as const;
const STATUS: Record<Occurrence['status'], { label: string; cls: string }> = {
  paid: { label: 'Paid', cls: 'green' },
  overdue: { label: 'Not seen yet', cls: 'red' },
  due_soon: { label: 'Due soon', cls: 'amber' },
  upcoming: { label: 'Upcoming', cls: '' },
};

interface LinkedTx {
  id: number;
  date: string;
  amount_cents: number;
  description: string;
  payee: string | null;
  account_name: string;
  bill_id: number | null;
  bill_name: string | null;
  score?: number;
}
interface PlanItem extends Occurrence {
  frequency: Frequency;
  month_days: string | null;
  anchor_date: string;
  transaction: LinkedTx | null;
}
interface PlanData {
  month: string;
  summary: MonthSummary;
  budgeted_cents: number;
  items: PlanItem[];
  earlier_unpaid: PlanItem[];
  /** paychecks due the 16th–end of last month (they can fund this month's 1st–15th) */
  prev_income?: PlanItem[];
  settings?: { paycheck_period: 'next' | 'same' };
}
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
interface LinkTarget {
  bill_id: number;
  name: string;
  kind: Bill['kind'];
  amount_cents: number;
  due_date: string;
}

export default function SpendingPlan() {
  const { bills, reload: reloadRef, toast } = useData();
  const [month, setMonth] = useState(thisMonth());
  const [tab, setTab] = useState<'month' | 'all' | 'suggestions'>('month');
  const plan = useApi<PlanData>(`/plan?month=${month}`, [bills]);
  const suggestions = useApi<Suggestion[]>('/bills/suggestions', [bills]);
  const [editing, setEditing] = useState<Partial<Bill> | null>(null);
  const [detail, setDetail] = useState<number | null>(null);
  const [linking, setLinking] = useState<LinkTarget | null>(null);

  const refresh = () => {
    reloadRef();
    plan.reload();
  };
  const rematch = async () => {
    const r = await api<{ matched: number }>('/bills/match', { body: {} });
    toast(r.matched ? `Auto-linked ${r.matched} more transactions` : 'No new matches found');
    refresh();
  };
  const unlink = async (txId: number) => {
    await api('/bills/unlink', { body: { transaction_id: txId } });
    toast('Unlinked — it will stay unlinked');
    refresh();
  };
  const fromSuggestion = (s: Suggestion): Partial<Bill> => ({
    name: s.payee, kind: s.kind, amount_cents: s.amount_cents, frequency: s.frequency, anchor_date: s.next_date, category_id: s.category_id,
    match_pattern: s.match_pattern, amount_tolerance_pct: s.variable_amount ? null : 10, account_id: s.account_id,
  });

  return (
    <div>
      <div className="page-head">
        <h1>Spending Plan</h1>
        <span className="spacer" />
        <button onClick={rematch} title="Scan transactions again for payments that match your plan"><RefreshCw size={15} /> Auto-link payments</button>
        <button className="primary" onClick={() => setEditing({})}><Plus size={16} /> Add payment</button>
      </div>

      {plan.data && <PlanSummary data={plan.data} />}

      <div className="tabs">
        <button className={tab === 'month' ? 'on' : ''} onClick={() => setTab('month')}>Month</button>
        <button className={tab === 'all' ? 'on' : ''} onClick={() => setTab('all')}>All planned payments ({bills.length})</button>
        <button className={tab === 'suggestions' ? 'on' : ''} onClick={() => setTab('suggestions')}>
          <Sparkles size={14} /> Detected recurring {suggestions.data?.length ? <span className="badge amber">{suggestions.data.length}</span> : null}
        </button>
        <span className="spacer" />
        {tab === 'month' && <MonthNav month={month} onChange={setMonth} />}
      </div>

      {tab === 'month' && plan.data && (
        <MonthView data={plan.data} onOpen={setDetail} onLink={setLinking} onUnlink={unlink} onAdd={() => setEditing({})} onDetect={() => setTab('suggestions')} />
      )}
      {tab === 'all' && <AllPayments bills={bills} onOpen={setDetail} />}
      {tab === 'suggestions' && (
        <div className="card flush">
          <div className="card-head"><h2>Recurring payments found in your transactions</h2></div>
          <p className="muted" style={{ padding: '0 18px', margin: '4px 0 8px' }}>These payees show up on a regular schedule but aren't in your plan yet. Add one and its past payments link automatically.</p>
          {suggestions.data?.length ? (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Payee</th><th>Looks like</th><th>Seen</th><th>Last</th><th className="right">Typical amount</th><th /></tr></thead>
                <tbody>
                  {suggestions.data.map((s, i) => (
                    <tr key={i}>
                      <td style={{ fontWeight: 600 }}>{s.payee}</td>
                      <td><span className={`badge ${s.kind === 'income' ? 'green' : s.kind === 'subscription' ? 'blue' : ''}`}>{KIND_LABEL[s.kind]}</span> <span className="muted">{freqLabel(s.frequency)}</span></td>
                      <td className="muted">{s.occurrences}×</td>
                      <td className="muted nowrap">{fmtDate(s.last_date)}</td>
                      <td className="right"><Money cents={s.amount_cents} />{s.variable_amount && <div className="faint small">varies</div>}</td>
                      <td className="right"><button className="small primary" onClick={() => setEditing(fromSuggestion(s))}><Plus size={14} /> Add to plan</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title="Nothing new detected">Import a few months of transactions and recurring charges will show up here.</Empty>
          )}
        </div>
      )}

      {editing && (
        <PaymentEditor
          bill={editing}
          onClose={() => setEditing(null)}
          onSaved={(b) => {
            setEditing(null);
            toast(b.matched ? `Saved — auto-linked ${b.matched} transactions` : 'Saved');
            refresh();
          }}
        />
      )}
      {detail && <PaymentDetail id={detail} onClose={() => setDetail(null)} onEdit={(b) => (setDetail(null), setEditing(b))} onLink={setLinking} onChanged={refresh} />}
      {linking && (
        <LinkPicker
          target={linking}
          onClose={() => setLinking(null)}
          onLinked={() => {
            setLinking(null);
            toast('Transaction linked');
            refresh();
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- summary
function PlanSummary({ data }: { data: PlanData }) {
  const s = data.summary;
  const income = Math.max(s.income_cents, s.income_expected_cents);
  const leftover = income - s.bills_expected_cents - s.bucket_contrib_cents - data.budgeted_cents;
  const unpaid = data.items.filter((i) => i.kind !== 'income' && i.status !== 'paid').reduce((sum, i) => sum + i.amount_cents, 0);
  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div className="row" style={{ marginBottom: 12 }}>
        <h2>{fmtMonth(data.month)}</h2>
      </div>
      <div className="grid cols-4" style={{ alignItems: 'end' }}>
        <PlanStat label="Expected income" cents={income} sub={s.income_expected_cents ? `${fmt(s.income_cents)} received so far` : 'received this month'} />
        <PlanStat label="− Bills & subscriptions" cents={s.bills_expected_cents} sub={`${fmt(s.bills_paid_cents)} paid · ${fmt(unpaid)} still to come`} />
        <PlanStat label="− Bucket savings" cents={s.bucket_contrib_cents} sub={<Link to="/buckets">Set in Buckets</Link>} />
        <PlanStat label="− Category goals" cents={data.budgeted_cents} sub={<Link to="/categories">Set in Spending Categories</Link>} />
      </div>
      <div className="row" style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--border)' }}>
        <div>
          <div className="stat-label">{leftover >= 0 ? 'Left over' : 'Over-planned by'}</div>
          <div className={`stat-value ${leftover >= 0 ? 'pos' : 'neg'}`}>{fmt(Math.abs(leftover))}</div>
        </div>
        <span className="spacer" />
        <div className="muted small" style={{ maxWidth: 440, textAlign: 'right' }}>
          Expected income minus planned payments, bucket savings and category goals.
        </div>
      </div>
    </div>
  );
}

function PlanStat({ label, cents, sub }: { label: string; cents: number; sub?: React.ReactNode }) {
  return (
    <div>
      <div className="stat-label">{label}</div>
      <div className="stat-value">{fmt(cents)}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  );
}

// ---------------------------------------------------------------- month view
function MonthView({ data, onOpen, onLink, onUnlink, onAdd, onDetect }: {
  data: PlanData; onOpen: (id: number) => void; onLink: (t: LinkTarget) => void; onUnlink: (txId: number) => void; onAdd: () => void; onDetect: () => void;
}) {
  if (!data.items.length && !data.earlier_unpaid.length) {
    return (
      <div className="card">
        <Empty title="Nothing planned this month" action={<div className="row" style={{ justifyContent: 'center' }}><button className="primary" onClick={onAdd}><Plus size={15} /> Add payment</button><button onClick={onDetect}>See detected recurring</button></div>}>
          Add the bills, subscriptions and one-time payments you expect, plus recurring income. Each one gets linked to the matching transaction from your bank CSV.
        </Empty>
      </div>
    );
  }
  const groups = [
    { title: 'Earlier — still not seen', hint: 'Due in the last 60 days with no payment linked', list: data.earlier_unpaid },
    { title: 'Income', hint: '', list: data.items.filter((i) => i.kind === 'income') },
  ];
  const bills = data.items.filter((i) => i.kind !== 'income');
  const day = (i: PlanItem) => Number(i.due_date.slice(8));
  const lastDay = new Date(Number(data.month.slice(0, 4)), Number(data.month.slice(5, 7)), 0).getDate();
  // monthly bucket savings and category goals are split evenly between the two pay periods
  const half = (cents: number) => [Math.floor(cents / 2), cents - Math.floor(cents / 2)] as const;
  const [bucket1, bucket2] = half(data.summary.bucket_contrib_cents);
  const [goals1, goals2] = half(data.budgeted_cents);
  // Which paychecks count toward each pay period (Settings → Pay periods). 'next': a paycheck due on the last day of a
  // period pays for the period after it — the 15th funds the 16th–end, the month's last day funds next month's
  // 1st–15th — and any other paycheck counts in the period it falls in (e.g. a check on the 16th–30th funds the
  // 16th–end). 'same': every paycheck counts in the period its due date falls in.
  const fundedNext = (data.settings?.paycheck_period ?? 'next') === 'next';
  const income = data.items.filter((i) => i.kind === 'income');
  const isLastDayOfMonth = (i: PlanItem) => i.due_date.slice(0, 7) !== addDaysISO(i.due_date, 1).slice(0, 7);
  const income1 = fundedNext
    ? [...(data.prev_income ?? []).filter(isLastDayOfMonth), ...income.filter((i) => day(i) <= 14)]
    : income.filter((i) => day(i) <= 15);
  const income2 = fundedNext
    ? income.filter((i) => day(i) >= 15 && !isLastDayOfMonth(i))
    : income.filter((i) => day(i) > 15);
  const row = (o: PlanItem) => <PlanRow key={`${o.bill_id}-${o.due_date}`} o={o} onOpen={onOpen} onLink={onLink} onUnlink={onUnlink} />;
  return (
    <div className="stack" style={{ gap: 16 }}>
      {groups.map((g) =>
        g.list.length ? (
          <div className="card" key={g.title}>
            <div className="row" style={{ marginBottom: 4 }}>
              <h3>{g.title}</h3>
              <span className="faint small">{g.hint}</span>
              <span className="spacer" />
              <span className="muted small">{g.list.filter((i) => i.status === 'paid').length} of {g.list.length} linked</span>
            </div>
            {g.list.map(row)}
          </div>
        ) : null,
      )}
      <div className="card">
        <div className="row" style={{ marginBottom: 4 }}>
          <h3>Bills & subscriptions</h3>
          <span className="spacer" />
          <span className="muted small">{bills.filter((i) => i.status === 'paid').length} of {bills.length} linked</span>
        </div>
        {bills.filter((i) => day(i) <= 15).map(row)}
        <PeriodSummary month={data.month} from={1} to={15} income={income1} bills={bills.filter((i) => day(i) <= 15)} bucketCents={bucket1} goalCents={goals1} fundedNext={fundedNext} />
        {bills.filter((i) => day(i) > 15).map(row)}
        <PeriodSummary month={data.month} from={16} to={lastDay} income={income2} bills={bills.filter((i) => day(i) > 15)} bucketCents={bucket2} goalCents={goals2} fundedNext={fundedNext} />
      </div>
    </div>
  );
}

function addDaysISO(date: string, n: number): string {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Totals for one pay period (1st–15th or 16th–end): the paychecks assigned to it minus bills due in it and half the month's savings and goals. */
function PeriodSummary({ month, from, to, income, bills, bucketCents, goalCents, fundedNext }: {
  month: string; from: number; to: number; income: PlanItem[]; bills: PlanItem[]; bucketCents: number; goalCents: number; fundedNext: boolean;
}) {
  const paycheckDates = income.map((i) => fmtShortDate(i.due_date)).join(', ');
  const received = income.reduce((s, i) => s + (i.transaction ? i.transaction.amount_cents : 0), 0);
  // a paycheck that already arrived counts at what was actually deposited
  const incomeTotal = income.reduce((s, i) => s + (i.transaction ? i.transaction.amount_cents : i.amount_cents), 0);
  const billsTotal = bills.reduce((s, i) => s + i.amount_cents, 0);
  const paid = bills.reduce((s, i) => s + (i.transaction ? Math.abs(i.transaction.amount_cents) : 0), 0);
  const toCome = bills.filter((i) => i.status !== 'paid').reduce((s, i) => s + i.amount_cents, 0);
  const leftover = incomeTotal - billsTotal - bucketCents - goalCents;
  const label = `${fmtMonth(month).split(' ')[0]} ${from}–${to}`;
  return (
    <div style={{ background: 'var(--surface-2)', borderRadius: 10, padding: 14, margin: '10px 0 14px' }}>
      <div className="row" style={{ marginBottom: 10 }}>
        <h3 style={{ fontSize: 14 }}>{label} · pay period</h3>
        <span className="spacer" />
        <span className="muted small">
          {bills.length} bill{bills.length === 1 ? '' : 's'} · {income.length ? `paid from ${income.length === 1 ? 'paycheck' : 'paychecks'} due ${paycheckDates}` : 'no paychecks'}
        </span>
      </div>
      <div className="grid cols-4" style={{ alignItems: 'end' }}>
        <PlanStat label="Income" cents={incomeTotal} sub={income.length ? `${fmt(received)} received so far` : fundedNext ? 'no paycheck funds this period' : 'none due this period'} />
        <PlanStat label="− Bills & subscriptions" cents={billsTotal} sub={`${fmt(paid)} paid · ${fmt(toCome)} still to come`} />
        <PlanStat label="− Bucket savings" cents={bucketCents} sub="half of the month" />
        <PlanStat label="− Category goals" cents={goalCents} sub="half of the month" />
      </div>
      <div className="row" style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--border)' }}>
        <div>
          <div className="stat-label">{leftover >= 0 ? 'Left over this period' : 'Short this period by'}</div>
          <div className={`stat-value ${leftover >= 0 ? 'pos' : 'neg'}`}>{fmt(Math.abs(leftover))}</div>
        </div>
      </div>
    </div>
  );
}

function PlanRow({ o, onOpen, onLink, onUnlink }: { o: PlanItem; onOpen: (id: number) => void; onLink: (t: LinkTarget) => void; onUnlink: (txId: number) => void }) {
  const income = o.kind === 'income';
  const t = o.transaction;
  const target = { bill_id: o.bill_id, name: o.name, kind: o.kind, amount_cents: o.amount_cents, due_date: o.due_date };
  return (
    <div className="plan-row">
      <div className="cal-date">
        <div className="m">{fmtDate(o.due_date, { month: 'short' })}</div>
        <div className="d">{Number(o.due_date.slice(8))}</div>
      </div>
      <div style={{ minWidth: 0 }}>
        <button className="ghost" style={{ padding: 0, fontWeight: 650 }} onClick={() => onOpen(o.bill_id)}>{o.name}</button>
        <div className="faint small">
          {freqLabel(o.frequency, o.month_days, o.anchor_date)}
          {o.autopay ? ' · Autopay' : ''}
          {o.category_name ? ` · ${o.category_name}` : ''}
          {o.status !== 'paid' && ` · ${relDay(o.due_date)}`}
        </div>
      </div>
      <div className="right">
        <Money cents={income ? o.amount_cents : -o.amount_cents} className={income ? 'pos' : ''} />
        <div className="faint small">{o.variable ? 'estimate' : 'expected'}</div>
      </div>
      <div className="plan-link">
        {t ? (
          <>
            <CheckCircle2 size={16} className="pos" style={{ flex: 'none' }} />
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="ellipsis small" style={{ fontWeight: 550 }}>{t.payee ?? t.description}</div>
              <div className="faint small ellipsis">
                {fmtShortDate(t.date)} · {t.account_name} · {o.manual ? 'linked by you' : 'auto-linked'}
              </div>
            </div>
            <Money cents={t.amount_cents} className={t.amount_cents > 0 ? 'pos' : ''} />
            <button className="ghost icon" title="Link a different transaction" onClick={() => onLink(target)}><Link2 size={14} /></button>
            <button className="ghost icon" title="Unlink" onClick={() => onUnlink(t.id)}><Unlink size={14} /></button>
          </>
        ) : (
          <>
            <span className={`badge ${STATUS[o.status].cls}`}>{STATUS[o.status].label}</span>
            <span className="spacer" />
            <button className="small" onClick={() => onLink(target)}><Link2 size={14} /> Link transaction</button>
          </>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- all payments
function AllPayments({ bills, onOpen }: { bills: Bill[]; onOpen: (id: number) => void }) {
  const sections = [
    { title: 'Recurring bills', list: bills.filter((b) => b.kind === 'bill' && b.frequency !== 'once') },
    { title: 'Subscriptions', list: bills.filter((b) => b.kind === 'subscription' && b.frequency !== 'once') },
    { title: 'Recurring income', list: bills.filter((b) => b.kind === 'income' && b.frequency !== 'once') },
    { title: 'One-time payments', list: bills.filter((b) => b.frequency === 'once') },
  ];
  if (!bills.length) return <div className="card"><Empty title="No planned payments yet">Use "Add payment", or check the detected recurring tab.</Empty></div>;
  return (
    <div className="stack">
      {sections.map((s) =>
        s.list.length ? (
          <div className="card flush" key={s.title}>
            <div className="card-head">
              <h2>{s.title}</h2>
              {s.title !== 'One-time payments' && <span className="muted">{fmt(s.list.filter((b) => b.active).reduce((t, b) => t + b.monthly_cents, 0))}/mo</span>}
            </div>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Name</th><th>{s.title === 'One-time payments' ? 'Due' : 'Repeats'}</th><th>Next due</th><th>Last paid</th><th>Category</th><th className="right">Amount</th></tr></thead>
                <tbody>
                  {s.list.map((b) => (
                    <tr key={b.id} className="clickable" onClick={() => onOpen(b.id)} style={{ opacity: b.active ? 1 : 0.5 }}>
                      <td>
                        <div style={{ fontWeight: 600 }}>{b.name} {b.autopay ? <span className="badge">Autopay</span> : null} {!b.active && <span className="badge">Inactive</span>}</div>
                        <div className="faint small">{b.match_pattern ? `Auto-links "${b.match_pattern}" · ${b.linked_count} linked` : `Manual linking only · ${b.linked_count} linked`}</div>
                      </td>
                      <td className="muted nowrap">{b.frequency === 'once' ? fmtDate(b.anchor_date) : freqLabel(b.frequency, b.month_days, b.anchor_date)}</td>
                      <td className="nowrap">{b.next_due ? <>{fmtShortDate(b.next_due)} <span className="faint small">{relDay(b.next_due)}</span></> : b.frequency === 'once' ? <span className="badge green">Paid</span> : '—'}</td>
                      <td className="nowrap">{b.last_paid_date ? <>{fmtShortDate(b.last_paid_date)} · <Money cents={b.last_paid_cents} /></> : <span className="faint">—</span>}</td>
                      <td className="muted">{b.category_name ?? '—'}</td>
                      <td className="right"><Money cents={b.amount_cents} />{b.amount_tolerance_pct === null && <div className="faint small">varies</div>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null,
      )}
    </div>
  );
}

// ---------------------------------------------------------------- link picker
function LinkPicker({ target, onClose, onLinked }: { target: LinkTarget; onClose: () => void; onLinked: () => void }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<LinkedTx[] | null>(null);
  const candidates = useApi<LinkedTx[]>(`/bills/${target.bill_id}/candidates?due=${target.due_date}`);
  useEffect(() => {
    if (!q.trim()) return setResults(null);
    const h = setTimeout(async () => {
      const r = await api<{ rows: (Transaction & { bill_name: string | null })[] }>(`/transactions${qs({ q: q.trim(), limit: 40 })}`);
      setResults(r.rows.map((t) => ({ ...t, account_name: t.account_name })));
    }, 250);
    return () => clearTimeout(h);
  }, [q]);
  const link = async (txId: number) => {
    await api(`/bills/${target.bill_id}/link`, { body: { transaction_id: txId, due_date: target.due_date } });
    onLinked();
  };
  const list = results ?? candidates.data ?? [];
  return (
    <Modal title={`Link a transaction to ${target.name}`} onClose={onClose} wide>
      <div className="row" style={{ marginBottom: 12 }}>
        <span className="muted">Due {fmtDate(target.due_date)} · expected <b className="num" style={{ color: 'var(--text)' }}>{fmt(target.amount_cents)}</b></span>
      </div>
      <div className="row" style={{ position: 'relative', marginBottom: 10 }}>
        <Search size={15} style={{ position: 'absolute', left: 10, color: 'var(--faint)' }} />
        <input autoFocus placeholder="Search all transactions by payee, description or amount…" value={q} onChange={(e) => setQ(e.target.value)} style={{ paddingLeft: 30, width: '100%' }} />
      </div>
      <div className="faint small" style={{ marginBottom: 6 }}>{results ? `${results.length} search results` : 'Best matches within 45 days of the due date'}</div>
      <div style={{ border: '1px solid var(--border)', borderRadius: 10, maxHeight: 420, overflowY: 'auto' }}>
        <table>
          <tbody>
            {list.map((t) => (
              <tr key={t.id}>
                <td className="nowrap muted" style={{ width: 90 }}>{fmtShortDate(t.date)}</td>
                <td style={{ maxWidth: 320 }}>
                  <div className="ellipsis" style={{ fontWeight: 550 }}>{t.payee ?? t.description}</div>
                  <div className="faint small ellipsis">{t.description} · {t.account_name}</div>
                </td>
                <td>{t.bill_name && <span className="badge blue" title="Currently linked to this planned payment">{t.bill_name}</span>}</td>
                <td className="right"><Money cents={t.amount_cents} className={t.amount_cents > 0 ? 'pos' : ''} /></td>
                <td className="right"><button className="small primary" onClick={() => link(t.id)}>Link</button></td>
              </tr>
            ))}
            {!list.length && <tr><td className="muted" style={{ textAlign: 'center', padding: 24 }}>{candidates.loading && !results ? 'Loading…' : 'No transactions found. Try searching.'}</td></tr>}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- editor
function PaymentEditor({ bill, onClose, onSaved }: { bill: Partial<Bill>; onClose: () => void; onSaved: (b: Bill & { matched: number }) => void }) {
  const { accounts } = useData();
  const [f, setF] = useState({
    name: bill.name ?? '',
    kind: bill.kind ?? 'bill',
    amount: centsToInput(bill.amount_cents ?? null),
    once: bill.frequency === 'once',
    frequency: (bill.frequency && bill.frequency !== 'once' ? bill.frequency : 'monthly') as Frequency,
    month_days: parseMonthDays(bill.month_days).length >= 2 ? parseMonthDays(bill.month_days) : DEFAULT_MONTH_DAYS[2],
    anchor_date: bill.anchor_date ?? todayISO(),
    end_date: bill.end_date ?? '',
    category_id: bill.category_id ?? null,
    account_id: bill.account_id ?? null,
    autolink: bill.id ? !!bill.match_pattern : true,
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
    if (!f.autolink || !f.match_pattern.trim()) return setPreview(null);
    const h = setTimeout(() => api(`/transactions${qs({ q: f.match_pattern.trim(), limit: 5 })}`).then(setPreview), 300);
    return () => clearTimeout(h);
  }, [f.match_pattern, f.autolink]);

  const save = async () => {
    const cents = toCents(f.amount);
    if (cents === null) return setErr('Enter the expected amount');
    const body = {
      name: f.name, kind: f.kind, amount_cents: Math.abs(cents), frequency: f.once ? 'once' : f.frequency, month_days: !f.once && f.frequency === 'monthly_days' ? f.month_days.join(',') : null, anchor_date: f.anchor_date,
      end_date: f.once ? null : f.end_date || null, category_id: f.category_id, account_id: f.account_id,
      match_pattern: f.autolink ? f.match_pattern : null, amount_tolerance_pct: f.variable ? null : Number(f.tolerance) || 0,
      autopay: f.autopay, active: f.active, notes: f.notes,
    };
    try {
      onSaved(await api<Bill & { matched: number }>(bill.id ? `/bills/${bill.id}` : '/bills', { method: bill.id ? 'PUT' : 'POST', body }));
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  return (
    <Modal title={bill.id ? `Edit ${bill.name}` : 'Add planned payment'} onClose={onClose} wide footer={<><button onClick={onClose}>Cancel</button><button className="primary" onClick={save}>Save</button></>}>
      {err && <div className="banner err" style={{ marginBottom: 12 }}>{err}</div>}
      <div className="form-grid">
        <label className="field">
          Name
          <input value={f.name} autoFocus placeholder="e.g. Netflix, Rent, Property tax"
            onChange={(e) => set({ name: e.target.value, match_pattern: !bill.match_pattern && f.match_pattern === f.name ? e.target.value : f.match_pattern })} />
        </label>
        <label className="field">
          Type
          <div className="segmented">
            {(['bill', 'subscription', 'income'] as const).map((k) => <button key={k} className={f.kind === k ? 'on' : ''} onClick={() => set({ kind: k })}>{KIND_LABEL[k]}</button>)}
          </div>
        </label>
        <label className="field">
          Repeats
          <div className="segmented">
            <button className={!f.once ? 'on' : ''} onClick={() => set({ once: false })}>Recurring series</button>
            <button className={f.once ? 'on' : ''} onClick={() => set({ once: true })}>One time</button>
          </div>
        </label>
        <label className="field">
          Expected amount
          <MoneyInput value={f.amount} onChange={(v) => set({ amount: v })} />
        </label>
        {!f.once && (
          <label className="field">
            How often
            <select value={f.frequency} onChange={(e) => set({ frequency: e.target.value as Frequency })}>
              {Object.entries(FREQ_LABEL).filter(([k]) => k !== 'once').map(([k, v]) => <option key={k} value={k}>{k === 'monthly_days' ? '[X] times a month…' : k === 'monthly_weekday' ? `Monthly on the ${weekdayOfMonthLabel(f.anchor_date)}` : v}</option>)}
            </select>
          </label>
        )}
        {!f.once && f.frequency === 'monthly_days' && (
          <div className="field full">
            <span>Times a month, on these days</span>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <select value={f.month_days.length} style={{ width: 'auto' }}
                onChange={(e) => set({ month_days: DEFAULT_MONTH_DAYS[Number(e.target.value)] })}>
                {[2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n === 2 ? 'Twice' : `${n} times`}</option>)}
              </select>
              <span className="muted">a month, on the</span>
              {f.month_days.map((d, i) => (
                <select key={i} value={d} style={{ width: 'auto' }} aria-label={`Payment ${i + 1} day of month`}
                  onChange={(e) => set({ month_days: f.month_days.map((x, j) => (j === i ? Number(e.target.value) : x)) })}>
                  {Array.from({ length: 31 }, (_, k) => k + 1).map((n) => <option key={n} value={n}>{n === 31 ? 'Last day' : dayOfMonth(n)}</option>)}
                </select>
              ))}
            </div>
            {new Set(f.month_days).size !== f.month_days.length && <span className="hint" style={{ color: 'var(--neg)' }}>Pick a different day for each payment.</span>}
            <span className="hint">A day past the end of a short month (e.g. the 30th in February) falls on its last day.</span>
          </div>
        )}
        <label className="field">
          {f.once ? 'Due date' : f.frequency === 'monthly_days' ? 'Starting from' : 'Next due date'} {!f.once && <span className="hint">{f.frequency === 'monthly_days' ? '— first payment on or after this date' : f.frequency === 'monthly_weekday' ? `— repeats on the ${weekdayOfMonthLabel(f.anchor_date)} of each month` : '— sets the schedule'}</span>}
          <input type="date" value={f.anchor_date} onChange={(e) => set({ anchor_date: e.target.value })} />
        </label>
        {!f.once && (
          <label className="field">
            Ends on <span className="hint">(optional)</span>
            <input type="date" value={f.end_date} onChange={(e) => set({ end_date: e.target.value })} />
          </label>
        )}
        <label className="field">
          Category
          <CategorySelect value={f.category_id} onChange={(id) => set({ category_id: id })} emptyLabel="— none —" />
        </label>

        <div className="full" style={{ background: 'var(--surface-2)', borderRadius: 10, padding: 12 }}>
          <label className="check" style={{ fontWeight: 600, marginBottom: 10 }}>
            <input type="checkbox" checked={f.autolink} onChange={(e) => set({ autolink: e.target.checked })} />
            Auto-link matching transactions from imports
          </label>
          {f.autolink ? (
            <div className="form-grid">
              <label className="field">
                Bank description contains
                <input value={f.match_pattern} onChange={(e) => set({ match_pattern: e.target.value })} placeholder="e.g. NETFLIX" />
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
          ) : (
            <div className="muted small">You'll link payments yourself with "Link transaction" on the Month tab.</div>
          )}
        </div>
        <label className="check"><input type="checkbox" checked={f.autopay} onChange={(e) => set({ autopay: e.target.checked })} /> On autopay</label>
        <label className="check"><input type="checkbox" checked={f.active} onChange={(e) => set({ active: e.target.checked })} /> Active</label>
        <label className="field full">
          Notes
          <input value={f.notes} onChange={(e) => set({ notes: e.target.value })} />
        </label>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- detail
function PaymentDetail({ id, onClose, onEdit, onLink, onChanged }: {
  id: number; onClose: () => void; onEdit: (b: Bill) => void; onLink: (t: LinkTarget) => void; onChanged: () => void;
}) {
  const { toast } = useData();
  const d = useApi<Bill & { schedule: (Occurrence & { manual: boolean })[]; payments: (Transaction & { account_name: string })[] }>(`/bills/${id}`);
  const paymentsById = useMemo(() => new Map((d.data?.payments ?? []).map((p) => [p.id, p])), [d.data]);
  if (!d.data) return null;
  const b = d.data;
  const unlink = async (txId: number) => {
    await api('/bills/unlink', { body: { transaction_id: txId } });
    d.reload();
    onChanged();
  };
  const del = async () => {
    if (!confirm(`Delete "${b.name}" from your plan? Linked transactions are kept, just unlinked.`)) return;
    await api(`/bills/${id}`, { method: 'DELETE' });
    toast('Deleted');
    onChanged();
    onClose();
  };
  const unassigned = b.payments.filter((p) => !b.schedule.some((o) => o.transaction_id === p.id));
  return (
    <Modal
      title={<span className="row"><CalendarClock size={18} /> {b.name}</span>}
      onClose={onClose}
      wide
      footer={<><button className="danger ghost left" onClick={del}>Delete</button><Link to={`/transactions?bill_id=${id}`} className="btn">All linked transactions</Link><button className="primary" onClick={() => onEdit(b)}>Edit</button></>}
    >
      <div className="grid cols-4" style={{ marginBottom: 16 }}>
        <div><div className="stat-label">Expected</div><div className="stat-value" style={{ fontSize: 20 }}>{fmt(b.amount_cents)}</div><div className="stat-sub">{freqLabel(b.frequency, b.month_days, b.anchor_date)}</div></div>
        <div><div className="stat-label">{b.frequency === 'once' ? 'Due' : 'Next due'}</div><div className="stat-value" style={{ fontSize: 20 }}>{b.next_due ? fmtShortDate(b.next_due) : b.frequency === 'once' ? 'Paid' : '—'}</div><div className="stat-sub">{b.next_due ? relDay(b.next_due) : ''}</div></div>
        <div><div className="stat-label">Avg. recent payment</div><div className="stat-value" style={{ fontSize: 20 }}>{fmt(b.avg_paid_cents)}</div></div>
        <div><div className="stat-label">{b.frequency === 'once' ? 'Linked' : 'Per year'}</div><div className="stat-value" style={{ fontSize: 20 }}>{b.frequency === 'once' ? b.linked_count : fmt(b.monthly_cents * 12, { whole: true })}</div></div>
      </div>
      <h3 style={{ marginBottom: 6 }}>Due dates and payments</h3>
      {b.schedule.slice(0, 18).map((o) => {
        const p = o.transaction_id ? paymentsById.get(o.transaction_id) : null;
        return (
          <div className="list-item" key={o.due_date}>
            {o.status === 'paid' ? <CheckCircle2 size={16} className="pos" /> : <span className="dot" style={{ background: o.status === 'overdue' ? 'var(--neg)' : 'var(--border)', margin: '0 3px' }} />}
            <span className="nowrap" style={{ width: 110 }}>{fmtDate(o.due_date)}</span>
            {p ? (
              <>
                <span className="ellipsis small" style={{ flex: 1 }}>{fmtShortDate(p.date)} · {p.payee ?? p.description} · {p.account_name} <span className="faint">{o.manual ? '(linked by you)' : '(auto)'}</span></span>
                <Money cents={p.amount_cents} />
                <button className="ghost icon" title="Unlink" onClick={() => unlink(p.id)}><Unlink size={14} /></button>
              </>
            ) : (
              <>
                <span className={`badge ${STATUS[o.status].cls}`}>{STATUS[o.status].label}</span>
                <span className="spacer" />
                <button className="small" onClick={() => onLink({ bill_id: b.id, name: b.name, kind: b.kind, amount_cents: b.amount_cents, due_date: o.due_date })}><Link2 size={13} /> Link</button>
              </>
            )}
          </div>
        );
      })}
      {!b.schedule.length && <div className="muted">No due dates in the last year or next 60 days.</div>}
      {unassigned.length > 0 && (
        <>
          <h3 style={{ margin: '16px 0 6px' }}>Other linked transactions</h3>
          <p className="faint small" style={{ margin: '0 0 4px' }}>Linked to this payment but not near a due date shown above.</p>
          {unassigned.slice(0, 10).map((p) => (
            <div className="list-item" key={p.id}>
              <span className="nowrap">{fmtDate(p.date)}</span>
              <span className="faint small ellipsis" style={{ flex: 1 }}>{p.account_name}</span>
              <Money cents={p.amount_cents} />
              <button className="ghost icon" title="Unlink" onClick={() => unlink(p.id)}><Unlink size={14} /></button>
            </div>
          ))}
        </>
      )}
    </Modal>
  );
}
