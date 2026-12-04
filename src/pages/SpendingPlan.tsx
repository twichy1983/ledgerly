import { ChevronDown, ChevronRight, Wand2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, type MonthSummary } from '../api';
import { centsToInput, fmt, fmtMonth, monthRange, thisMonth, toCents } from '../format';
import { MonthNav, Progress, useApi, useData } from '../components/ui';

interface Row {
  id: number;
  name: string;
  parent_id: number | null;
  color: string | null;
  bucket_id: number | null;
  budget_cents: number | null;
  budget_is_override: boolean;
  spent_cents: number;
  avg3_cents: number;
}
interface PlanData {
  month: string;
  categories: Row[];
  uncategorized_spent_cents: number;
  budgeted_cents: number;
  summary: MonthSummary;
}

export default function SpendingPlan() {
  const { toast, bills } = useData();
  const [month, setMonth] = useState(thisMonth());
  const [scope, setScope] = useState<'every' | 'month'>('every');
  const [onlyBudgeted, setOnlyBudgeted] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());
  const { data, reload } = useApi<PlanData>(`/budgets?month=${month}`);

  if (!data) return null;
  const s = data.summary;
  const income = Math.max(s.income_cents, s.income_expected_cents);
  const leftover = income - s.bills_expected_cents - s.bucket_contrib_cents - data.budgeted_cents;
  const totalBudgetSpent = data.categories.filter((c) => !c.parent_id).reduce((sum, c) => sum + c.spent_cents, 0);
  const range = monthRange(month);

  const saveBudget = async (row: Row, value: string) => {
    const cents = toCents(value);
    if (cents === row.budget_cents) return;
    await api('/budgets', { method: 'PUT', body: { category_id: row.id, month: scope === 'every' ? '*' : month, amount_cents: cents, view_month: month } });
    reload();
  };

  const fillFromAverages = async () => {
    // Skip categories already planned for by a bill or a bucket, so the plan doesn't count them twice.
    const billCats = new Set(bills.filter((b) => b.active && b.kind !== 'income').map((b) => b.category_id));
    const targets = data.categories.filter((c) => c.parent_id && c.budget_cents === null && c.avg3_cents > 0 && !c.bucket_id && !billCats.has(c.id));
    if (!targets.length) return toast('Nothing to fill — every category with recent spending already has a goal, bill or bucket');
    if (!confirm(`Set a monthly goal for ${targets.length} categories based on their 3-month average (rounded up to the nearest $5)? Categories covered by bills or buckets are skipped.`)) return;
    for (const c of targets) {
      await api('/budgets', { method: 'PUT', body: { category_id: c.id, month: '*', amount_cents: Math.ceil(c.avg3_cents / 500) * 500 } });
    }
    toast(`Set ${targets.length} spending goals`);
    reload();
  };

  const tops = data.categories.filter((c) => !c.parent_id);
  const childrenOf = (id: number) => data.categories.filter((c) => c.parent_id === id && (!onlyBudgeted || c.budget_cents !== null || c.spent_cents > 0));

  return (
    <div>
      <div className="page-head">
        <h1>Spending Plan</h1>
        <span className="spacer" />
        <MonthNav month={month} onChange={setMonth} />
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="grid cols-4" style={{ alignItems: 'end' }}>
          <PlanStat label="Income" cents={income} sub={s.income_expected_cents ? `${fmt(s.income_cents)} received of ${fmt(s.income_expected_cents)} expected` : 'received this month'} />
          <PlanStat label="− Bills & subscriptions" cents={s.bills_expected_cents} sub={`${fmt(s.bills_paid_cents)} paid so far`} />
          <PlanStat label="− Bucket savings" cents={s.bucket_contrib_cents} sub={<Link to="/buckets">Set in Buckets</Link>} />
          <PlanStat label="− Spending goals" cents={data.budgeted_cents} sub={`${fmt(totalBudgetSpent)} spent in all categories`} />
        </div>
        <div className="row" style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--border)' }}>
          <div>
            <div className="stat-label">{leftover >= 0 ? 'Unplanned money left' : 'Over-planned by'}</div>
            <div className={`stat-value ${leftover >= 0 ? 'pos' : 'neg'}`}>{fmt(Math.abs(leftover))}</div>
          </div>
          <span className="spacer" />
          <div className="muted small" style={{ maxWidth: 420, textAlign: 'right' }}>
            Income minus bills, bucket savings and spending goals. {leftover >= 0 ? 'Assign it to a goal or bucket, or keep it as a cushion.' : 'Trim a goal or bucket contribution to balance the plan.'}
          </div>
        </div>
      </div>

      <div className="row wrap" style={{ marginBottom: 10 }}>
        <span className="muted small">Goal edits apply to</span>
        <div className="segmented">
          <button className={scope === 'every' ? 'on' : ''} onClick={() => setScope('every')}>Every month</button>
          <button className={scope === 'month' ? 'on' : ''} onClick={() => setScope('month')}>Only {fmtMonth(month, { month: 'long' })}</button>
        </div>
        <label className="check" style={{ marginLeft: 8 }}><input type="checkbox" checked={onlyBudgeted} onChange={(e) => setOnlyBudgeted(e.target.checked)} /> Hide unused categories</label>
        <span className="spacer" />
        <button onClick={fillFromAverages}><Wand2 size={15} /> Suggest goals from history</button>
      </div>

      <div className="card flush">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Category</th>
                <th style={{ width: 140 }}>Monthly goal</th>
                <th className="right">Spent</th>
                <th style={{ width: '24%' }}>Progress</th>
                <th className="right">Left</th>
                <th className="right">3-mo avg</th>
              </tr>
            </thead>
            <tbody>
              {tops.map((top) => {
                const kids = childrenOf(top.id);
                if (onlyBudgeted && top.budget_cents === null && top.spent_cents === 0 && !kids.length) return null;
                const childBudget = data.categories.filter((c) => c.parent_id === top.id).reduce((s, c) => s + (c.budget_cents ?? 0), 0);
                const effBudget = top.budget_cents ?? (childBudget || null);
                const open = !collapsed.has(top.id);
                return [
                  <tr key={top.id} style={{ background: 'var(--surface-2)' }}>
                    <td>
                      <button className="ghost" style={{ padding: 0, fontWeight: 650 }} onClick={() => setCollapsed((s) => { const n = new Set(s); if (n.has(top.id)) n.delete(top.id); else n.add(top.id); return n; })}>
                        {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                        <span className="dot" style={{ background: top.color ?? '#999' }} /> {top.name}
                      </button>
                    </td>
                    <td>
                      <BudgetInput row={top} onSave={saveBudget} placeholder={childBudget ? centsToInput(childBudget) : 'Group goal'} />
                    </td>
                    <td className="right"><Link to={`/transactions?category_id=${top.id}&from=${range.from}&to=${range.to}`} className="num" style={{ color: "var(--text)" }}>{fmt(top.spent_cents)}</Link></td>
                    <td>{effBudget ? <Progress value={top.spent_cents} max={effBudget} /> : null}</td>
                    <td className={`right num ${effBudget && effBudget - top.spent_cents < 0 ? 'neg' : ''}`}>{effBudget ? fmt(effBudget - top.spent_cents) : ''}</td>
                    <td className="right num muted">{fmt(top.avg3_cents, { whole: true })}</td>
                  </tr>,
                  ...(open
                    ? kids.map((c) => (
                        <tr key={c.id}>
                          <td style={{ paddingLeft: 40 }}>{c.name}</td>
                          <td><BudgetInput row={c} onSave={saveBudget} /></td>
                          <td className="right"><Link to={`/transactions?category_id=${c.id}&from=${range.from}&to=${range.to}`} className="num" style={{ color: c.spent_cents ? "var(--text)" : "var(--faint)" }}>{fmt(c.spent_cents)}</Link></td>
                          <td>{c.budget_cents !== null ? <Progress value={c.spent_cents} max={c.budget_cents} /> : null}</td>
                          <td className={`right num ${c.budget_cents !== null && c.budget_cents - c.spent_cents < 0 ? 'neg' : ''}`}>{c.budget_cents !== null ? fmt(c.budget_cents - c.spent_cents) : ''}</td>
                          <td className="right num muted">{c.avg3_cents ? fmt(c.avg3_cents, { whole: true }) : ''}</td>
                        </tr>
                      ))
                    : []),
                ];
              })}
              {data.uncategorized_spent_cents > 0 && (
                <tr>
                  <td><span className="chip unset">Uncategorized</span></td>
                  <td />
                  <td className="right"><Link to={`/transactions?category_id=none&from=${range.from}&to=${range.to}`} className="num">{fmt(data.uncategorized_spent_cents)}</Link></td>
                  <td colSpan={3} className="muted small">Categorize these so they count toward the right goal.</td>
                </tr>
              )}
            </tbody>
          </table>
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

function BudgetInput({ row, onSave, placeholder = '—' }: { row: Row; onSave: (row: Row, v: string) => void; placeholder?: string }) {
  const [v, setV] = useState(centsToInput(row.budget_cents));
  useEffect(() => setV(centsToInput(row.budget_cents)), [row.budget_cents]);
  return (
    <div className="input-money" title={row.budget_is_override ? 'Set for this month only' : undefined}>
      <input
        className="compact num"
        value={v}
        placeholder={placeholder}
        onChange={(e) => setV(e.target.value)}
        onBlur={() => onSave(row, v)}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        style={{ width: '100%', fontStyle: row.budget_is_override ? 'italic' : undefined, borderColor: row.budget_is_override ? 'var(--warn)' : undefined }}
      />
    </div>
  );
}
