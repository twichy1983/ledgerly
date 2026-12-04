import { AlertTriangle, Upload } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { Bucket, MonthSummary, Occurrence, Transaction } from '../api';
import { fmt, fmtMonth, fmtShortDate, monthRange, relDay, thisMonth } from '../format';
import { CategoryBars, TrendChart, type CatAmount } from '../components/charts';
import { CategoryChip, Empty, Money, MonthNav, Progress, Stat, useApi, useData } from '../components/ui';

interface DashData {
  month: string;
  summary: MonthSummary;
  trend: { month: string; income_cents: number; expense_cents: number; net_cents: number }[];
  spending_by_category: CatAmount[];
  upcoming_bills: Occurrence[];
  budgets: { id: number; name: string; budget_cents: number; spent_cents: number }[];
  buckets: Bucket[];
  uncategorized_count: number;
  transaction_count: number;
  recent: Transaction[];
}

export default function Dashboard() {
  const { accounts } = useData();
  const [month, setMonth] = useState(thisMonth());
  const { data } = useApi<DashData>(`/dashboard?month=${month}`);
  if (!data) return null;

  if (!data.transaction_count) {
    return (
      <div>
        <div className="page-head"><h1>Welcome to Ledgerly</h1></div>
        <div className="card">
          <Empty title="Start by importing your transactions" action={<Link to="/import" className="btn primary" style={{ display: 'inline-flex' }}><Upload size={16} /> Import a CSV</Link>}>
            Download a CSV of recent activity from your bank or credit card website and drop it in. Ledgerly will clean up payee names, categorize what it recognizes, and find your recurring bills.
          </Empty>
        </div>
      </div>
    );
  }

  const s = data.summary;
  const range = monthRange(month);
  const debts = accounts.filter((a) => a.type === 'credit_card' || a.type === 'loan');
  const cash = accounts.filter((a) => a.type !== 'credit_card' && a.type !== 'loan');

  return (
    <div>
      <div className="page-head">
        <h1>Dashboard</h1>
        <span className="spacer" />
        <MonthNav month={month} onChange={setMonth} />
      </div>

      {data.uncategorized_count > 0 && (
        <Link to="/transactions?category_id=none" className="banner" style={{ marginBottom: 16, textDecoration: 'none' }}>
          <AlertTriangle size={17} /> {data.uncategorized_count} transaction{data.uncategorized_count > 1 ? 's need' : ' needs'} a category — review them →
        </Link>
      )}

      <div className="grid cols-4" style={{ marginBottom: 16 }}>
        <Stat label="Income" cents={s.income_cents} sub={s.income_expected_cents ? `${fmt(s.income_expected_cents)} expected` : fmtMonth(month)} />
        <Stat label="Spending" cents={s.expense_cents} sub="excludes transfers & card payments" />
        <Stat label="Net" cents={s.net_cents} colored sub={s.net_cents >= 0 ? 'saved this month' : 'spent more than earned'} />
        <Stat label="Bills this month" cents={s.bills_expected_cents} sub={`${fmt(s.bills_paid_cents)} paid so far`} />
      </div>

      <div className="grid cols-3" style={{ marginBottom: 16 }}>
        <div className="card span-2">
          <div className="card-head"><h2>Income vs. spending</h2><span className="faint small">last 6 months</span></div>
          <TrendChart data={data.trend} />
        </div>
        <div className="card">
          <div className="card-head"><h2>Upcoming payments</h2><Link to="/plan" className="small">Spending Plan</Link></div>
          {data.upcoming_bills.length ? (
            data.upcoming_bills.slice(0, 7).map((o) => (
              <div className="list-item" key={`${o.bill_id}-${o.due_date}`}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="ellipsis" style={{ fontWeight: 550 }}>{o.name}</div>
                  <div className={`small ${o.status === 'overdue' ? 'neg' : o.status === 'due_soon' ? '' : 'faint'}`} style={o.status === 'due_soon' ? { color: 'var(--warn)' } : undefined}>
                    {fmtShortDate(o.due_date)} · {o.status === 'overdue' ? `not seen yet (${relDay(o.due_date).toLowerCase()})` : relDay(o.due_date)}
                  </div>
                </div>
                <Money cents={o.kind === 'income' ? o.amount_cents : -o.amount_cents} className={o.kind === 'income' ? 'pos' : ''} />
              </div>
            ))
          ) : (
            <div className="muted small">Nothing due in the next 3 weeks. <Link to="/plan">Add planned payments</Link> to track bills and subscriptions.</div>
          )}
        </div>
      </div>

      <div className="grid cols-3" style={{ marginBottom: 16 }}>
        <div className="card">
          <div className="card-head"><h2>Where it went</h2><span className="faint small">{fmtMonth(month, { month: 'long' })}</span></div>
          <CategoryBars rows={data.spending_by_category} linkRange={range} limit={7} />
        </div>
        <div className="card">
          <div className="card-head"><h2>Category goals</h2><Link to="/categories" className="small">Categories</Link></div>
          {data.budgets.length ? (
            data.budgets.slice(0, 6).map((b) => (
              <div key={b.id} style={{ marginBottom: 10 }}>
                <div className="row small" style={{ marginBottom: 4 }}>
                  <span style={{ fontWeight: 550 }}>{b.name}</span>
                  <span className="spacer" />
                  <span className={`num ${b.spent_cents > b.budget_cents ? 'neg' : 'muted'}`}>{fmt(b.spent_cents, { whole: true })} of {fmt(b.budget_cents, { whole: true })}</span>
                </div>
                <Progress value={b.spent_cents} max={b.budget_cents} />
              </div>
            ))
          ) : (
            <div className="muted small">No goals yet. <Link to="/categories">Set monthly goals</Link> for categories like dining out or groceries.</div>
          )}
        </div>
        <div className="card">
          <div className="card-head"><h2>Buckets</h2><Link to="/buckets" className="small">Manage</Link></div>
          {data.buckets.length ? (
            data.buckets.slice(0, 6).map((b) => (
              <div className="list-item" key={b.id}>
                <span className="dot" style={{ background: b.color ?? 'var(--accent)' }} />
                <span className="ellipsis" style={{ flex: 1 }}>{b.name}</span>
                <Money cents={b.balance_cents} className={b.balance_cents < 0 ? 'neg' : ''} />
              </div>
            ))
          ) : (
            <div className="muted small">Create buckets to save up for car repairs, vacations, gifts and other irregular costs. <Link to="/buckets">Get started</Link></div>
          )}
        </div>
      </div>

      <div className="grid cols-3">
        <div className="card span-2 flush">
          <div className="card-head"><h2>Recent transactions</h2><Link to="/transactions" className="small">See all</Link></div>
          <table>
            <tbody>
              {data.recent.map((t) => (
                <tr key={t.id}>
                  <td className="muted nowrap" style={{ width: 70 }}>{fmtShortDate(t.date)}</td>
                  <td className="ellipsis" style={{ maxWidth: 260, fontWeight: 550 }}>{t.payee ?? t.description}</td>
                  <td style={{ maxWidth: 180 }}><CategoryChip id={t.category_id} name={t.category_name} /></td>
                  <td className="right"><Money cents={t.amount_cents} className={t.amount_cents > 0 ? 'pos' : ''} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="card">
          <div className="card-head"><h2>Accounts</h2><Link to="/settings" className="small">Manage</Link></div>
          {[...cash, ...debts].map((a) => (
            <div className="list-item" key={a.id}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="ellipsis" style={{ fontWeight: 550 }}>{a.name}</div>
                <div className="faint small">{a.last_tx_date ? `Updated through ${fmtShortDate(a.last_tx_date)}` : 'No transactions'}</div>
              </div>
              <div className="right">
                <Money cents={a.balance_cents} />
                <div className="faint small">net of imports</div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
