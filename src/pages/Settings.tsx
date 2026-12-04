import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, type Account, type Category, type Rule } from '../api';
import { ACCOUNT_TYPE_LABEL, fmtDate } from '../format';
import { CategorySelect, Modal, Money, useApi, useData } from '../components/ui';

export default function Settings() {
  const [tab, setTab] = useState<'accounts' | 'categories' | 'rules'>('accounts');
  return (
    <div>
      <div className="page-head"><h1>Accounts & Settings</h1></div>
      <div className="tabs">
        <button className={tab === 'accounts' ? 'on' : ''} onClick={() => setTab('accounts')}>Accounts</button>
        <button className={tab === 'categories' ? 'on' : ''} onClick={() => setTab('categories')}>Categories</button>
        <button className={tab === 'rules' ? 'on' : ''} onClick={() => setTab('rules')}>Auto-categorize rules</button>
      </div>
      {tab === 'accounts' && <Accounts />}
      {tab === 'categories' && <Categories />}
      {tab === 'rules' && <Rules />}
    </div>
  );
}

function Accounts() {
  const { accounts, reload, toast } = useData();
  const [editing, setEditing] = useState<Partial<Account> | null>(null);
  const save = async () => {
    if (!editing?.name?.trim()) return;
    await api(editing.id ? `/accounts/${editing.id}` : '/accounts', { method: editing.id ? 'PUT' : 'POST', body: editing });
    setEditing(null);
    reload();
  };
  const del = async (a: Account) => {
    if (!confirm(`Delete "${a.name}" and all ${a.tx_count} of its transactions? This cannot be undone.`)) return;
    await api(`/accounts/${a.id}`, { method: 'DELETE' });
    toast('Account deleted');
    reload();
  };
  return (
    <div className="card flush">
      <div className="card-head" style={{ paddingBottom: 8 }}>
        <h2>Accounts</h2>
        <button className="primary" onClick={() => setEditing({ type: 'checking', name: '' })}><Plus size={15} /> Add account</button>
      </div>
      <table>
        <thead><tr><th>Name</th><th>Type</th><th>Institution</th><th className="right">Transactions</th><th>Latest</th><th className="right">Net of imported</th><th /></tr></thead>
        <tbody>
          {accounts.map((a) => (
            <tr key={a.id}>
              <td style={{ fontWeight: 600 }}><Link to={`/transactions?account_id=${a.id}`} style={{ color: 'var(--text)' }}>{a.name}</Link></td>
              <td className="muted">{ACCOUNT_TYPE_LABEL[a.type] ?? a.type}</td>
              <td className="muted">{a.institution ?? '—'}</td>
              <td className="right num">{a.tx_count}</td>
              <td className="muted">{fmtDate(a.last_tx_date)}</td>
              <td className="right"><Money cents={a.balance_cents} /></td>
              <td className="right nowrap">
                <button className="ghost icon" onClick={() => setEditing(a)} aria-label="Edit"><Pencil size={14} /></button>
                <button className="ghost icon danger" onClick={() => del(a)} aria-label="Delete"><Trash2 size={14} /></button>
              </td>
            </tr>
          ))}
          {!accounts.length && <tr><td colSpan={7} className="muted" style={{ textAlign: 'center', padding: 24 }}>No accounts yet — add one here or while importing a CSV.</td></tr>}
        </tbody>
      </table>
      {editing && (
        <Modal title={editing.id ? 'Edit account' : 'Add account'} onClose={() => setEditing(null)} footer={<><button onClick={() => setEditing(null)}>Cancel</button><button className="primary" onClick={save}>Save</button></>}>
          <div className="form-grid">
            <label className="field full">Name<input autoFocus value={editing.name ?? ''} onChange={(e) => setEditing({ ...editing, name: e.target.value })} placeholder="e.g. Everyday Checking" /></label>
            <label className="field">Type
              <select value={editing.type} onChange={(e) => setEditing({ ...editing, type: e.target.value })}>
                {Object.entries(ACCOUNT_TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            <label className="field">Institution<input value={editing.institution ?? ''} onChange={(e) => setEditing({ ...editing, institution: e.target.value })} placeholder="optional" /></label>
          </div>
        </Modal>
      )}
    </div>
  );
}

function Categories() {
  const { categories, reload, toast } = useData();
  const [editing, setEditing] = useState<Partial<Category> | null>(null);
  const tops = categories.filter((c) => !c.parent_id);
  const save = async () => {
    if (!editing?.name?.trim()) return;
    try {
      await api(editing.id ? `/categories/${editing.id}` : '/categories', { method: editing.id ? 'PUT' : 'POST', body: editing });
      setEditing(null);
      reload();
    } catch (e) {
      toast((e as Error).message);
    }
  };
  const del = async (c: Category) => {
    const kids = categories.filter((k) => k.parent_id === c.id);
    const n = c.tx_count + kids.reduce((s, k) => s + k.tx_count, 0);
    if (!confirm(`Delete "${c.name}"${kids.length ? ` and its ${kids.length} subcategories` : ''}? ${n} transactions will become uncategorized.`)) return;
    await api(`/categories/${c.id}`, { method: 'DELETE' });
    reload();
  };
  const KIND = { income: 'Income', expense: 'Spending', transfer: 'Transfer (not counted)' };
  return (
    <div>
      <div className="row" style={{ marginBottom: 12 }}>
        <span className="muted">Transfer categories (like credit card payments) are left out of spending and income totals so money isn't counted twice.</span>
        <span className="spacer" />
        <button className="primary" onClick={() => setEditing({ kind: 'expense', name: '', parent_id: null })}><Plus size={15} /> Add category</button>
      </div>
      <div className="grid cols-3">
        {tops.map((t) => (
          <div className="card" key={t.id}>
            <div className="card-head">
              <span className="dot" style={{ background: t.color ?? '#999' }} />
              <h3 style={{ flex: 1 }}>{t.name}</h3>
              <span className="badge">{KIND[t.kind]}</span>
              <button className="ghost icon" onClick={() => setEditing(t)} aria-label="Edit"><Pencil size={13} /></button>
            </div>
            {categories.filter((c) => c.parent_id === t.id).map((c) => (
              <div className="row" key={c.id} style={{ padding: '3px 0' }}>
                <span style={{ flex: 1 }}>{c.name}</span>
                <span className="faint small">{c.tx_count || ''}</span>
                <button className="ghost icon" onClick={() => setEditing(c)} aria-label="Edit"><Pencil size={13} /></button>
                <button className="ghost icon danger" onClick={() => del(c)} aria-label="Delete"><Trash2 size={13} /></button>
              </div>
            ))}
            <button className="small ghost" style={{ marginTop: 6 }} onClick={() => setEditing({ name: '', parent_id: t.id, kind: t.kind })}><Plus size={13} /> Subcategory</button>
          </div>
        ))}
      </div>
      {editing && (
        <Modal
          title={editing.id ? 'Edit category' : 'Add category'}
          onClose={() => setEditing(null)}
          footer={<>{editing.id && <button className="danger ghost left" onClick={() => (setEditing(null), del(editing as Category))}>Delete</button>}<button onClick={() => setEditing(null)}>Cancel</button><button className="primary" onClick={save}>Save</button></>}
        >
          <div className="form-grid">
            <label className="field full">Name<input autoFocus value={editing.name ?? ''} onChange={(e) => setEditing({ ...editing, name: e.target.value })} /></label>
            <label className="field">Group
              <select value={editing.parent_id ?? ''} onChange={(e) => setEditing({ ...editing, parent_id: e.target.value ? Number(e.target.value) : null })}>
                <option value="">— Top-level group —</option>
                {tops.filter((t) => t.id !== editing.id).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </label>
            {!editing.parent_id ? (
              <label className="field">Type
                <select value={editing.kind} onChange={(e) => setEditing({ ...editing, kind: e.target.value as Category['kind'] })}>
                  {Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </label>
            ) : <div />}
            {!editing.parent_id && (
              <label className="field">Color<input type="color" value={editing.color ?? '#888888'} onChange={(e) => setEditing({ ...editing, color: e.target.value })} style={{ height: 36, padding: 2 }} /></label>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}

function Rules() {
  const { toast } = useData();
  const { data, reload } = useApi<Rule[]>('/rules');
  const [editing, setEditing] = useState<Partial<Rule> | null>(null);
  const [filter, setFilter] = useState('');
  const save = async () => {
    try {
      const r = await api<{ applied?: number }>(editing!.id ? `/rules/${editing!.id}` : '/rules', { method: editing!.id ? 'PUT' : 'POST', body: { ...editing, apply: true } });
      setEditing(null);
      toast(r.applied ? `Rule saved and applied to ${r.applied} transactions` : 'Rule saved');
      reload();
    } catch (e) {
      toast((e as Error).message);
    }
  };
  const del = async (id: number) => {
    await api(`/rules/${id}`, { method: 'DELETE' });
    reload();
  };
  const applyAll = async (overwrite: boolean) => {
    if (overwrite && !confirm('Re-run every rule on ALL transactions, replacing categories you set by hand where a rule matches?')) return;
    const r = await api<{ changed: number }>('/rules/apply', { body: { overwrite } });
    toast(`Updated ${r.changed} transactions`);
  };
  const MATCH = { contains: 'contains', starts_with: 'starts with', equals: 'is exactly', regex: 'matches regex' };
  const rows = (data ?? []).filter((r) => !filter || `${r.pattern} ${r.payee ?? ''} ${r.category_name ?? ''}`.toLowerCase().includes(filter.toLowerCase()));
  return (
    <div className="card flush">
      <div className="card-head" style={{ paddingBottom: 8, flexWrap: 'wrap' }}>
        <h2>Rules</h2>
        <input placeholder="Filter rules…" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <button onClick={() => applyAll(false)}>Apply to uncategorized</button>
        <button onClick={() => applyAll(true)}>Re-apply to all</button>
        <button className="primary" onClick={() => setEditing({ match_type: 'contains', pattern: '', priority: 10 })}><Plus size={15} /> Add rule</button>
      </div>
      <p className="muted small" style={{ padding: '0 18px', margin: 0 }}>When an imported description or payee matches, the rule sets the category and can rename the payee. Higher priority wins; ties go to the longer pattern. Rules also get created when you tick "always categorize" on a transaction.</p>
      <div className="table-wrap" style={{ marginTop: 8 }}>
        <table>
          <thead><tr><th>When description…</th><th>Rename payee to</th><th>Set category</th><th className="right">Priority</th><th /></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td><span className="muted">{MATCH[r.match_type]}</span> <code>{r.pattern}</code></td>
                <td>{r.payee ?? <span className="faint">—</span>}</td>
                <td>{r.category_name ?? <span className="faint">—</span>}</td>
                <td className="right num muted">{r.priority}</td>
                <td className="right nowrap">
                  <button className="ghost icon" onClick={() => setEditing(r)} aria-label="Edit"><Pencil size={14} /></button>
                  <button className="ghost icon danger" onClick={() => del(r.id)} aria-label="Delete"><Trash2 size={14} /></button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {editing && (
        <Modal title={editing.id ? 'Edit rule' : 'Add rule'} onClose={() => setEditing(null)} footer={<><button onClick={() => setEditing(null)}>Cancel</button><button className="primary" onClick={save}>Save & apply</button></>}>
          <div className="form-grid">
            <label className="field">When the description
              <select value={editing.match_type} onChange={(e) => setEditing({ ...editing, match_type: e.target.value as Rule['match_type'] })}>
                {Object.entries(MATCH).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            <label className="field">Text<input autoFocus value={editing.pattern ?? ''} onChange={(e) => setEditing({ ...editing, pattern: e.target.value })} placeholder="e.g. TRADER JOE" /></label>
            <label className="field">Set category<CategorySelect value={editing.category_id ?? null} onChange={(id) => setEditing({ ...editing, category_id: id })} emptyLabel="— leave as is —" /></label>
            <label className="field">Rename payee to <span className="hint">(optional)</span><input value={editing.payee ?? ''} onChange={(e) => setEditing({ ...editing, payee: e.target.value })} /></label>
            <label className="field">Priority<input type="number" value={editing.priority ?? 10} onChange={(e) => setEditing({ ...editing, priority: Number(e.target.value) })} /></label>
          </div>
        </Modal>
      )}
    </div>
  );
}
