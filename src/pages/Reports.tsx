import { useState } from 'react';
import { Link } from 'react-router-dom';
import { fmt, fmtDate, fmtMonth, monthRange, shiftMonth, thisMonth, todayISO } from '../format';
import { CategoryBars, TrendChart, type CatAmount } from '../components/charts';
import { useApi } from '../components/ui';

interface ReportData {
  from: string;
  to: string;
  monthly: { month: string; income_cents: number; expense_cents: number; net_cents: number }[];
  expense_by_category: (CatAmount & { color: string | null; count: number })[];
  income_by_category: (CatAmount & { count: number })[];
  top_payees: { payee: string; amount_cents: number; count: number }[];
}

const PRESETS: Record<string, () => { from: string; to: string }> = {
  'This month': () => monthRange(thisMonth()),
  'Last month': () => monthRange(shiftMonth(thisMonth(), -1)),
  'Last 3 months': () => ({ from: monthRange(shiftMonth(thisMonth(), -2)).from, to: todayISO() }),
  'Last 6 months': () => ({ from: monthRange(shiftMonth(thisMonth(), -5)).from, to: todayISO() }),
  'Last 12 months': () => ({ from: monthRange(shiftMonth(thisMonth(), -11)).from, to: todayISO() }),
  'This year': () => ({ from: `${todayISO().slice(0, 4)}-01-01`, to: todayISO() }),
};

export default function Reports() {
  const [preset, setPreset] = useState('Last 6 months');
  const [range, setRange] = useState(PRESETS['Last 6 months']());
  const { data } = useApi<ReportData>(`/reports?from=${range.from}&to=${range.to}`);

  const choose = (p: string) => {
    setPreset(p);
    if (PRESETS[p]) setRange(PRESETS[p]());
  };

  const months = data?.monthly.length || 1;
  const totalIn = data?.monthly.reduce((s, m) => s + m.income_cents, 0) ?? 0;
  const totalOut = data?.monthly.reduce((s, m) => s + m.expense_cents, 0) ?? 0;

  // category table: parents with children
  const parents = new Map<string, { id: number | null; name: string; cents: number; kids: (CatAmount & { count: number })[] }>();
  for (const r of data?.expense_by_category ?? []) {
    const key = String(r.parent_id ?? r.category_id ?? 'none');
    const p = parents.get(key) ?? { id: r.parent_id ?? r.category_id, name: r.parent_name ?? r.name ?? 'Uncategorized', cents: 0, kids: [] };
    p.cents += r.amount_cents;
    if (r.parent_id) p.kids.push(r);
    parents.set(key, p);
  }
  const catRows = [...parents.values()].sort((a, b) => b.cents - a.cents);

  return (
    <div>
      <div className="page-head">
        <h1>Reports</h1>
        <span className="spacer" />
        <div className="row wrap">
          <select value={preset} onChange={(e) => choose(e.target.value)}>
            {Object.keys(PRESETS).map((p) => <option key={p}>{p}</option>)}
            <option>Custom</option>
          </select>
          <input type="date" value={range.from} onChange={(e) => (setPreset('Custom'), setRange({ ...range, from: e.target.value }))} />
          <span className="muted">to</span>
          <input type="date" value={range.to} onChange={(e) => (setPreset('Custom'), setRange({ ...range, to: e.target.value }))} />
        </div>
      </div>

      {data && (
        <>
          <div className="grid cols-4" style={{ marginBottom: 16 }}>
            <div className="card"><div className="stat-label">Income</div><div className="stat-value">{fmt(totalIn)}</div><div className="stat-sub">{fmt(totalIn / months)}/mo avg</div></div>
            <div className="card"><div className="stat-label">Spending</div><div className="stat-value">{fmt(totalOut)}</div><div className="stat-sub">{fmt(totalOut / months)}/mo avg</div></div>
            <div className="card"><div className="stat-label">Net</div><div className={`stat-value ${totalIn - totalOut >= 0 ? 'pos' : 'neg'}`}>{fmt(totalIn - totalOut)}</div></div>
            <div className="card"><div className="stat-label">Savings rate</div><div className="stat-value">{totalIn > 0 ? `${Math.round(((totalIn - totalOut) / totalIn) * 100)}%` : '—'}</div><div className="stat-sub">of income kept</div></div>
          </div>

          <div className="grid cols-3" style={{ marginBottom: 16 }}>
            <div className="card span-2">
              <div className="card-head"><h2>Monthly income vs. spending</h2></div>
              <TrendChart data={data.monthly} height={280} />
            </div>
            <div className="card">
              <div className="card-head"><h2>By category</h2></div>
              <CategoryBars rows={data.expense_by_category} linkRange={range} limit={9} />
            </div>
          </div>

          <div className="grid cols-2" style={{ marginBottom: 16 }}>
            <div className="card flush">
              <div className="card-head"><h2>Spending by category</h2><span className="faint small">{fmtDate(range.from)} – {fmtDate(range.to)}</span></div>
              <table>
                <thead><tr><th>Category</th><th className="right">Total</th><th className="right">Per month</th><th className="right">Share</th></tr></thead>
                <tbody>
                  {catRows.map((p) => [
                    <tr key={`p${p.id}`} style={{ background: 'var(--surface-2)' }}>
                      <td style={{ fontWeight: 650 }}><Link to={`/transactions?category_id=${p.id ?? 'none'}&from=${range.from}&to=${range.to}`} style={{ color: 'var(--text)' }}>{p.name}</Link></td>
                      <td className="right num">{fmt(p.cents)}</td>
                      <td className="right num muted">{fmt(p.cents / months)}</td>
                      <td className="right num muted">{totalOut ? `${Math.round((p.cents / totalOut) * 100)}%` : ''}</td>
                    </tr>,
                    ...p.kids.map((k) => (
                      <tr key={k.category_id}>
                        <td style={{ paddingLeft: 28 }}><Link to={`/transactions?category_id=${k.category_id}&from=${range.from}&to=${range.to}`} style={{ color: 'var(--text)' }}>{k.name}</Link> <span className="faint small">{k.count}×</span></td>
                        <td className="right num">{fmt(k.amount_cents)}</td>
                        <td className="right num muted">{fmt(k.amount_cents / months)}</td>
                        <td />
                      </tr>
                    )),
                  ])}
                </tbody>
              </table>
            </div>
            <div className="stack" style={{ gap: 16 }}>
              <div className="card flush">
                <div className="card-head"><h2>Top payees</h2></div>
                <table>
                  <tbody>
                    {data.top_payees.map((p) => (
                      <tr key={p.payee}>
                        <td className="ellipsis" style={{ maxWidth: 260 }}><Link to={`/transactions?q=${encodeURIComponent(p.payee)}&from=${range.from}&to=${range.to}`} style={{ color: 'var(--text)' }}>{p.payee}</Link></td>
                        <td className="muted small">{p.count}×</td>
                        <td className="right num">{fmt(p.amount_cents)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="card flush">
                <div className="card-head"><h2>Month by month</h2></div>
                <table>
                  <thead><tr><th>Month</th><th className="right">Income</th><th className="right">Spending</th><th className="right">Net</th></tr></thead>
                  <tbody>
                    {[...data.monthly].reverse().map((m) => (
                      <tr key={m.month}>
                        <td>{fmtMonth(m.month, { month: 'short', year: 'numeric' })}</td>
                        <td className="right num">{fmt(m.income_cents)}</td>
                        <td className="right num">{fmt(m.expense_cents)}</td>
                        <td className={`right num ${m.net_cents < 0 ? 'neg' : 'pos'}`}>{fmt(m.net_cents, { sign: true })}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
