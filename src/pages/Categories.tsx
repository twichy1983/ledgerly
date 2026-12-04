import { ChevronDown, ChevronRight, Pencil, Plus, Trash2, Wand2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, type Category } from '../api';
import { centsToInput, fmt, fmtMonth, monthRange, thisMonth, toCents } from '../format';
import { Modal, MonthNav, Progress, useApi, useData } from '../components/ui';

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
interface GoalData {
  month: string;
  categories: Row[];
  uncategorized_spent_cents: number;
  budgeted_cents: number;
}
const KIND = { expense: 'Spending', income: 'Income', transfer: 'Transfer (not counted)' } as const;

export default function Categories() {
  const { categories, bills, reload: reloadRef, toast } = useData();
  const [month, setMonth] = useState(thisMonth());
  const [scope, setScope] = useState<'every' | 'month'>('every');
  const [hideUnused, setHideUnused] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());
  const [editing, setEditing] = useState<Partial<Category> | null>(null);
  const { data, reload } = useApi<GoalData>(`/budgets?month=${month}`, [categories]);

  const range = monthRange(month);
  const refresh = () => (reloadRef(), reload());

  const saveBudget = async (row: Row, value: string) => {
    const cents = toCents(value);
    if (cents === row.budget_cents) return;
    await api('/budgets', { method: 'PUT', body: { category_id: row.id, month: scope === 'every' ? '*' : month, amount_cents: cents, view_month: month } });
    reload();
  };

  const fillFromAverages = async () => {
    if (!data) return;
    // Skip categories already covered by a planned payment or a bucket, so the plan doesn't count them twice.
    const billCats = new Set(bills.filter((b) => b.active && b.kind !== 'income').map((b) => b.category_id));
    const targets = data.categories.filter((c) => c.parent_id && c.budget_cents === null && c.avg3_cents > 0 && !c.bucket_id && !billCats.has(c.id));
    if (!targets.length) return toast('Nothing to fill — every category with recent spending already has a goal, planned payment or bucket');
    if (!confirm(`Set a monthly goal for ${targets.length} categories from their 3-month average (rounded up to the nearest $5)? Categories covered by planned payments or buckets are skipped.`)) return;
    for (const c of targets) await api('/budgets', { method: 'PUT', body: { category_id: c.id, month: '*', amount_cents: Math.ceil(c.avg3_cents / 500) * 500 } });
    toast(`Set ${targets.length} goals`);
    reload();
  };

  const remove = async (c: Category) => {
    const kids = categories.filter((k) => k.parent_id === c.id);
    const n = c.tx_count + kids.reduce((s, k) => s + k.tx_count, 0);
    if (!confirm(`Delete "${c.name}"${kids.length ? ` and its ${kids.length} subcategories` : ''}? ${n} transactions will become uncategorized.`)) return;
    await api(`/categories/${c.id}`, { method: 'DELETE' });
    toast('Category deleted');
    refresh();
  };

  const catById = new Map(categories.map((c) => [c.id, c]));
  const actions = (id: number, isGroup: boolean) => {
    const c = catById.get(id);
    if (!c) return null;
    return (
      <span className="row nowrap" style={{ gap: 0, justifyContent: 'flex-end' }}>
        {isGroup && <button className="ghost icon" title="Add subcategory" onClick={() => setEditing({ name: '', parent_id: c.id, kind: c.kind })}><Plus size={14} /></button>}
        <button className="ghost icon" title="Edit" onClick={() => setEditing(c)}><Pencil size={13} /></button>
        <button className="ghost icon danger" title="Delete" onClick={() => remove(c)}><Trash2 size={13} /></button>
      </span>
    );
  };

  const rows = data?.categories ?? [];
  const tops = rows.filter((c) => !c.parent_id);
  const childrenOf = (id: number) => rows.filter((c) => c.parent_id === id && (!hideUnused || c.budget_cents !== null || c.spent_cents > 0));
  const spentTotal = tops.reduce((s, c) => s + c.spent_cents, 0);
  const otherTops = categories.filter((c) => !c.parent_id && c.kind !== 'expense');
  const toggle = (id: number) => setCollapsed((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <div>
      <div className="page-head">
        <h1>Spending Categories</h1>
        <span className="spacer" />
        <MonthNav month={month} onChange={setMonth} />
        <button className="primary" onClick={() => setEditing({ name: '', parent_id: null, kind: 'expense' })}><Plus size={16} /> Add category</button>
      </div>

      <div className="grid cols-3" style={{ marginBottom: 16 }}>
        <div className="card"><div className="stat-label">Category goals</div><div className="stat-value">{fmt(data?.budgeted_cents ?? 0)}</div><div className="stat-sub">monthly limits you've set</div></div>
        <div className="card"><div className="stat-label">Spent in {fmtMonth(month, { month: 'long' })}</div><div className="stat-value">{fmt(spentTotal)}</div><div className="stat-sub">across all spending categories</div></div>
        <div className="card">
          <div className="stat-label">Uncategorized</div>
          <div className="stat-value">{fmt(data?.uncategorized_spent_cents ?? 0)}</div>
          <div className="stat-sub">{data?.uncategorized_spent_cents ? <Link to={`/transactions?category_id=none&from=${range.from}&to=${range.to}`}>Categorize these →</Link> : 'all spending is categorized'}</div>
        </div>
      </div>

      <div className="row wrap" style={{ marginBottom: 10 }}>
        <span className="muted small">Goal edits apply to</span>
        <div className="segmented">
          <button className={scope === 'every' ? 'on' : ''} onClick={() => setScope('every')}>Every month</button>
          <button className={scope === 'month' ? 'on' : ''} onClick={() => setScope('month')}>Only {fmtMonth(month, { month: 'long' })}</button>
        </div>
        <label className="check" style={{ marginLeft: 8 }}><input type="checkbox" checked={hideUnused} onChange={(e) => setHideUnused(e.target.checked)} /> Hide unused</label>
        <span className="spacer" />
        <button onClick={fillFromAverages}><Wand2 size={15} /> Suggest goals from history</button>
      </div>

      <div className="card flush" style={{ marginBottom: 16 }}>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Spending category</th>
                <th style={{ width: 130 }}>Monthly goal</th>
                <th className="right">Spent</th>
                <th style={{ width: '20%' }}>Progress</th>
                <th className="right">Left</th>
                <th className="right">3-mo avg</th>
                <th style={{ width: 90 }} />
              </tr>
            </thead>
            <tbody>
              {tops.map((top) => {
                const kids = childrenOf(top.id);
                if (hideUnused && top.budget_cents === null && top.spent_cents === 0 && !kids.length) return null;
                const childBudget = rows.filter((c) => c.parent_id === top.id).reduce((s, c) => s + (c.budget_cents ?? 0), 0);
                const effBudget = top.budget_cents ?? (childBudget || null);
                const open = !collapsed.has(top.id);
                return [
                  <tr key={top.id} style={{ background: 'var(--surface-2)' }}>
                    <td>
                      <button className="ghost" style={{ padding: 0, fontWeight: 650 }} onClick={() => toggle(top.id)}>
                        {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                        <span className="dot" style={{ background: top.color ?? '#999' }} /> {top.name}
                      </button>
                    </td>
                    <td><GoalInput row={top} onSave={saveBudget} placeholder={childBudget ? centsToInput(childBudget) : 'Group goal'} /></td>
                    <td className="right"><Link to={`/transactions?category_id=${top.id}&from=${range.from}&to=${range.to}`} className="num" style={{ color: 'var(--text)' }}>{fmt(top.spent_cents)}</Link></td>
                    <td>{effBudget ? <Progress value={top.spent_cents} max={effBudget} /> : null}</td>
                    <td className={`right num ${effBudget && effBudget - top.spent_cents < 0 ? 'neg' : ''}`}>{effBudget ? fmt(effBudget - top.spent_cents) : ''}</td>
                    <td className="right num muted">{fmt(top.avg3_cents, { whole: true })}</td>
                    <td>{actions(top.id, true)}</td>
                  </tr>,
                  ...(open
                    ? kids.map((c) => (
                        <tr key={c.id}>
                          <td style={{ paddingLeft: 40 }}>{c.name} {catById.get(c.id)?.tx_count ? <span className="faint small">{catById.get(c.id)!.tx_count}</span> : null}</td>
                          <td><GoalInput row={c} onSave={saveBudget} /></td>
                          <td className="right"><Link to={`/transactions?category_id=${c.id}&from=${range.from}&to=${range.to}`} className="num" style={{ color: c.spent_cents ? 'var(--text)' : 'var(--faint)' }}>{fmt(c.spent_cents)}</Link></td>
                          <td>{c.budget_cents !== null ? <Progress value={c.spent_cents} max={c.budget_cents} /> : null}</td>
                          <td className={`right num ${c.budget_cents !== null && c.budget_cents - c.spent_cents < 0 ? 'neg' : ''}`}>{c.budget_cents !== null ? fmt(c.budget_cents - c.spent_cents) : ''}</td>
                          <td className="right num muted">{c.avg3_cents ? fmt(c.avg3_cents, { whole: true }) : ''}</td>
                          <td>{actions(c.id, false)}</td>
                        </tr>
                      ))
                    : []),
                ];
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <div className="card-head"><h2>Income & transfer categories</h2></div>
        <p className="muted small" style={{ marginTop: -6 }}>Transfer categories (credit card payments, moving money between accounts) are left out of income and spending so nothing is counted twice.</p>
        <div className="grid cols-3">
          {otherTops.map((t) => (
            <div key={t.id} style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 12 }}>
              <div className="row" style={{ marginBottom: 6 }}>
                <span className="dot" style={{ background: t.color ?? '#999' }} />
                <strong style={{ flex: 1 }}>{t.name}</strong>
                <span className="badge">{KIND[t.kind]}</span>
                {actions(t.id, true)}
              </div>
              {categories.filter((c) => c.parent_id === t.id).map((c) => (
                <div className="row" key={c.id} style={{ padding: '2px 0' }}>
                  <span style={{ flex: 1 }}>{c.name}</span>
                  <span className="faint small">{c.tx_count || ''}</span>
                  {actions(c.id, false)}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>

      {editing && (
        <CategoryEditor
          cat={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            refresh();
          }}
        />
      )}
    </div>
  );
}

function GoalInput({ row, onSave, placeholder = '—' }: { row: Row; onSave: (row: Row, v: string) => void; placeholder?: string }) {
  const [v, setV] = useState(centsToInput(row.budget_cents));
  useEffect(() => setV(centsToInput(row.budget_cents)), [row.budget_cents]);
  return (
    <div className="input-money" title={row.budget_is_override ? 'Set for this month only' : undefined}>
      <input
        className="compact num"
        value={v}
        placeholder={placeholder}
        aria-label={`Monthly goal for ${row.name}`}
        onChange={(e) => setV(e.target.value)}
        onBlur={() => onSave(row, v)}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        style={{ width: '100%', fontStyle: row.budget_is_override ? 'italic' : undefined, borderColor: row.budget_is_override ? 'var(--warn)' : undefined }}
      />
    </div>
  );
}

function CategoryEditor({ cat, onClose, onSaved }: { cat: Partial<Category>; onClose: () => void; onSaved: () => void }) {
  const { categories, toast } = useData();
  const [f, setF] = useState(cat);
  const tops = categories.filter((c) => !c.parent_id && c.id !== cat.id);
  const save = async () => {
    if (!f.name?.trim()) return;
    try {
      await api(f.id ? `/categories/${f.id}` : '/categories', { method: f.id ? 'PUT' : 'POST', body: f });
      onSaved();
    } catch (e) {
      toast((e as Error).message);
    }
  };
  return (
    <Modal title={cat.id ? 'Edit category' : cat.parent_id ? 'Add subcategory' : 'Add category'} onClose={onClose} footer={<><button onClick={onClose}>Cancel</button><button className="primary" onClick={save}>Save</button></>}>
      <div className="form-grid">
        <label className="field full">Name<input autoFocus value={f.name ?? ''} onChange={(e) => setF({ ...f, name: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && save()} /></label>
        <label className="field">Group
          <select value={f.parent_id ?? ''} onChange={(e) => setF({ ...f, parent_id: e.target.value ? Number(e.target.value) : null })}>
            <option value="">— Top-level group —</option>
            {tops.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
        {!f.parent_id ? (
          <label className="field">Type
            <select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as Category['kind'] })}>
              {Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
        ) : <div />}
        {!f.parent_id && (
          <label className="field">Color<input type="color" value={f.color ?? '#888888'} onChange={(e) => setF({ ...f, color: e.target.value })} style={{ height: 36, padding: 2 }} /></label>
        )}
      </div>
    </Modal>
  );
}
