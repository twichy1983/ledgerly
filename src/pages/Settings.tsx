import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, type Account, type Rule } from '../api';
import { ACCOUNT_TYPE_LABEL, fmtDate } from '../format';
import { CategorySelect, Modal, Money, useApi, useData } from '../components/ui';

export default function Settings() {
  const [tab, setTab] = useState<'accounts' | 'rules' | 'plan'>('accounts');
  return (
    <div>
      <div className="page-head"><h1>Accounts & Settings</h1><span className="spacer" /><Link to="/categories">Manage categories in Spending Categories →</Link></div>
      <div className="tabs">
        <button className={tab === 'accounts' ? 'on' : ''} onClick={() => setTab('accounts')}>Accounts</button>
        <button className={tab === 'rules' ? 'on' : ''} onClick={() => setTab('rules')}>Auto-categorize rules</button>
        <button className={tab === 'plan' ? 'on' : ''} onClick={() => setTab('plan')}>Spending Plan</button>
      </div>
      {tab === 'accounts' && <Accounts />}
      {tab === 'rules' && <Rules />}
      {tab === 'plan' && <PlanSettings />}
    </div>
  );
}

const PAYCHECK_PERIOD_OPTIONS = [
  {
    value: 'next',
    label: 'The pay period it pays for',
    hint: 'A paycheck due on the last day of a pay period pays for the next one: the 15th counts toward the 16th–end, and the month’s last day counts toward the next month’s 1st–15th. Any other paycheck (e.g. one on the 16th) counts toward the period it falls in.',
  },
  {
    value: 'same',
    label: 'The pay period it falls in',
    hint: 'A paycheck due the 1st–15th counts toward the 1st–15th, and one due the 16th–end counts toward the 16th–end.',
  },
] as const;

function PlanSettings() {
  const { data, setData } = useApi<{ paycheck_period: string }>('/settings');
  const { toast } = useData();
  const save = async (paycheck_period: string) => {
    setData(await api('/settings', { method: 'PUT', body: { paycheck_period } }));
    toast('Saved');
  };
  if (!data) return null;
  return (
    <div className="card" style={{ maxWidth: 720 }}>
      <h3>Pay periods</h3>
      <p className="muted small" style={{ margin: '4px 0 12px' }}>
        The Spending Plan month view splits bills into two pay periods (1st–15th and 16th–end) and shows what’s left of your paychecks for each.
        Choose which pay period a paycheck counts toward.
      </p>
      <div className="stack" style={{ gap: 10 }}>
        {PAYCHECK_PERIOD_OPTIONS.map((o) => (
          <label key={o.value} className="check" style={{ alignItems: 'flex-start' }}>
            <input type="radio" name="paycheck_period" checked={data.paycheck_period === o.value} onChange={() => save(o.value)} style={{ marginTop: 3 }} />
            <span>
              <span style={{ fontWeight: 600 }}>{o.label}</span>
              <span className="faint small" style={{ display: 'block' }}>{o.hint}</span>
            </span>
          </label>
        ))}
      </div>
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
