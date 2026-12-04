import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Link } from 'react-router-dom';
import { fmt, fmtMonth } from '../format';

interface TrendPoint { month: string; income_cents: number; expense_cents: number; net_cents: number }

/** Income vs spending per month: two series, one axis, legend + hover tooltip. */
export function TrendChart({ data, height = 240 }: { data: TrendPoint[]; height?: number }) {
  const rows = data.map((d) => ({ ...d, label: fmtMonth(d.month, { month: 'short' }), income: d.income_cents / 100, spending: d.expense_cents / 100 }));
  return (
    <div>
      <div className="legend" style={{ marginBottom: 6 }}>
        <span><i style={{ background: 'var(--series-1)' }} />Income</span>
        <span><i style={{ background: 'var(--series-2)' }} />Spending</span>
      </div>
      <ResponsiveContainer width="100%" height={height}>
        <BarChart data={rows} barGap={2} barCategoryGap="28%" margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--grid)" />
          <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: 'var(--border)' }} tick={{ fill: 'var(--muted)', fontSize: 12 }} />
          <YAxis tickLine={false} axisLine={false} width={56} tick={{ fill: 'var(--muted)', fontSize: 12 }} tickFormatter={(v: number) => (Math.abs(v) >= 1000 ? `$${(v / 1000).toFixed(v % 1000 ? 1 : 0)}k` : `$${v}`)} />
          <Tooltip
            cursor={{ fill: 'var(--surface-2)' }}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const p = payload[0].payload as (typeof rows)[number];
              return (
                <div className="chart-tip">
                  <div className="t">{fmtMonth(p.month)}</div>
                  <div className="legend" style={{ flexDirection: 'column', gap: 2, color: 'var(--text)' }}>
                    <span><i style={{ background: 'var(--series-1)' }} />Income <b className="num" style={{ marginLeft: 'auto', paddingLeft: 12 }}>{fmt(p.income_cents)}</b></span>
                    <span><i style={{ background: 'var(--series-2)' }} />Spending <b className="num" style={{ marginLeft: 'auto', paddingLeft: 12 }}>{fmt(p.expense_cents)}</b></span>
                    <span style={{ borderTop: '1px solid var(--border)', paddingTop: 3, marginTop: 2 }}>Net <b className={`num ${p.net_cents < 0 ? 'neg' : 'pos'}`} style={{ marginLeft: 'auto' }}>{fmt(p.net_cents, { sign: true })}</b></span>
                  </div>
                </div>
              );
            }}
          />
          <Bar dataKey="income" fill="var(--series-1)" radius={[4, 4, 0, 0]} maxBarSize={28} />
          <Bar dataKey="spending" fill="var(--series-2)" radius={[4, 4, 0, 0]} maxBarSize={28} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export interface CatAmount { category_id: number | null; name: string | null; parent_id: number | null; parent_name: string | null; amount_cents: number }

/** Ranked horizontal bars rolled up to top-level categories. Single hue: the text label carries identity. */
export function CategoryBars({ rows, limit = 8, linkRange }: { rows: CatAmount[]; limit?: number; linkRange?: { from: string; to: string } }) {
  const groups = new Map<string, { id: number | null; name: string; cents: number }>();
  for (const r of rows) {
    const key = r.parent_id ? `p${r.parent_id}` : r.category_id ? `p${r.category_id}` : 'none';
    const name = r.parent_name ?? r.name ?? 'Uncategorized';
    const g = groups.get(key) ?? { id: r.parent_id ?? r.category_id, name, cents: 0 };
    g.cents += r.amount_cents;
    groups.set(key, g);
  }
  let list = [...groups.values()].filter((g) => g.cents > 0).sort((a, b) => b.cents - a.cents);
  if (list.length > limit) {
    const rest = list.slice(limit - 1);
    list = [...list.slice(0, limit - 1), { id: -1, name: `${rest.length} more`, cents: rest.reduce((s, g) => s + g.cents, 0) }];
  }
  if (!list.length) return <div className="muted" style={{ padding: '20px 0' }}>No spending in this period.</div>;
  const max = Math.max(1, ...list.map((g) => g.cents));
  const total = list.reduce((s, g) => s + g.cents, 0);
  return (
    <div>
      {list.map((g) => {
        const label = <span className="ellipsis">{g.name}</span>;
        const href = linkRange && g.id !== -1 ? `/transactions?category_id=${g.id ?? 'none'}&from=${linkRange.from}&to=${linkRange.to}` : null;
        const pct = Math.round((g.cents / total) * 100);
        return (
          <div className="hbar" key={g.name} title={`${g.name}: ${fmt(g.cents)} (${pct}%)`}>
            {href ? <Link to={href} style={{ color: 'var(--text)', minWidth: 0, display: 'flex' }}>{label}</Link> : label}
            <div className="track"><div className="fill" style={{ width: `${(g.cents / max) * 100}%` }} /></div>
            <span className="num small" style={{ minWidth: 92, textAlign: 'right' }}>{fmt(g.cents, { whole: true })} <span className="faint">{pct}%</span></span>
          </div>
        );
      })}
    </div>
  );
}
