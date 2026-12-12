import { Car, Gift, Home, Palmtree, PiggyBank, Plus, Shirt, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, type Bucket } from '../api';
import { centsToInput, fmt, fmtDate, fmtMonth, thisMonth, toCents, todayISO } from '../format';
import { Empty, Modal, Money, MoneyInput, Progress, useApi, useData } from '../components/ui';

const COLORS = ['#177e5f', '#4f6bed', '#e8833a', '#c2453d', '#b44fc4', '#20a39e', '#d4a12a', '#d1557a', '#3aa0a8', '#6b7280'];

// Quick-start presets: name, monthly, suggested categories (by name)
const PRESETS: { name: string; monthly: number; cats: string[]; color: string; icon: typeof Car }[] = [
  { name: 'Car Maintenance', monthly: 75, cats: ['Car Maintenance'], color: '#c2453d', icon: Car },
  { name: 'Home Products', monthly: 60, cats: ['Home Products'], color: '#4f6bed', icon: Home },
  { name: 'Clothing', monthly: 50, cats: ['Clothing'], color: '#b44fc4', icon: Shirt },
  { name: 'Vacation', monthly: 200, cats: ['Vacation', 'Flights', 'Lodging'], color: '#3aa0a8', icon: Palmtree },
  { name: 'Gifts', monthly: 60, cats: ['Gifts'], color: '#d1557a', icon: Gift },
];

export default function Buckets() {
  const { categories, reload: reloadRef, toast } = useData();
  const month = thisMonth();
  const { data, reload } = useApi<Bucket[]>(`/buckets?month=${month}`);
  const [editing, setEditing] = useState<Partial<Bucket> & { category_ids?: number[] } | null>(null);
  const [adjusting, setAdjusting] = useState<Bucket | null>(null);
  const [showArchived, setShowArchived] = useState(false);

  const buckets = (data ?? []).filter((b) => showArchived || !b.archived);
  const totalBalance = buckets.filter((b) => !b.archived).reduce((s, b) => s + b.balance_cents, 0);
  const totalMonthly = buckets.filter((b) => !b.archived).reduce((s, b) => s + b.monthly_cents, 0);
  const existing = new Set((data ?? []).map((b) => b.name.toLowerCase()));

  const startPreset = (p: (typeof PRESETS)[number]) =>
    setEditing({ name: p.name, monthly_cents: p.monthly * 100, color: p.color, category_ids: categories.filter((c) => p.cats.includes(c.name) && !c.bucket_id).map((c) => c.id) });

  const done = (msg: string) => {
    setEditing(null);
    setAdjusting(null);
    toast(msg);
    reload();
    reloadRef();
  };

  return (
    <div>
      <div className="page-head">
        <h1>Buckets</h1>
        <span className="spacer" />
        <label className="check"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Show archived</label>
        <button className="primary" onClick={() => setEditing({ color: COLORS[(data?.length ?? 0) % COLORS.length] })}><Plus size={16} /> New bucket</button>
      </div>
      <p className="muted" style={{ marginTop: -8, marginBottom: 16, maxWidth: 760 }}>
        Buckets are savings set aside for irregular costs. Each month a bucket fills by its monthly amount; spending in its linked categories, and any transaction you link to it yourself, draws it down. Unused money rolls over. To link one, open it in <Link to="/transactions">Transactions</Link> and pick a bucket, or select several and use “Link to bucket”.
      </p>

      <div className="grid cols-3" style={{ marginBottom: 16 }}>
        <div className="card"><div className="stat-label">Total in buckets</div><div className={`stat-value ${totalBalance < 0 ? 'neg' : ''}`}>{fmt(totalBalance)}</div></div>
        <div className="card"><div className="stat-label">Set aside each month</div><div className="stat-value">{fmt(totalMonthly)}</div></div>
        <div className="card"><div className="stat-label">Spent from buckets in {fmtMonth(month, { month: 'long' })}</div><div className="stat-value">{fmt(buckets.reduce((s, b) => s + b.spent_month_cents, 0))}</div></div>
      </div>

      {PRESETS.some((p) => !existing.has(p.name.toLowerCase())) && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div className="card-head"><h3>Quick start</h3><span className="faint small">One click to set up a common bucket</span></div>
          <div className="row wrap">
            {PRESETS.filter((p) => !existing.has(p.name.toLowerCase())).map((p) => (
              <button key={p.name} onClick={() => startPreset(p)}><p.icon size={15} color={p.color} /> {p.name}</button>
            ))}
          </div>
        </div>
      )}

      {buckets.length ? (
        <div className="grid cols-3">
          {buckets.map((b) => <BucketCard key={b.id} b={b} onEdit={() => setEditing({ ...b, category_ids: b.categories.map((c) => c.id) })} onAdjust={() => setAdjusting(b)} />)}
        </div>
      ) : (
        data && <div className="card"><Empty title="No buckets yet">Create one for anything you pay for occasionally — car repairs, holidays, new clothes, birthdays.</Empty></div>
      )}

      {editing && <BucketEditor bucket={editing} onClose={() => setEditing(null)} onSaved={done} />}
      {adjusting && <AdjustModal bucket={adjusting} onClose={() => setAdjusting(null)} onSaved={done} />}
    </div>
  );
}

function BucketCard({ b, onEdit, onAdjust }: { b: Bucket; onEdit: () => void; onAdjust: () => void }) {
  const color = b.color ?? '#177e5f';
  return (
    <div className="card bucket-card" style={{ opacity: b.archived ? 0.6 : 1 }}>
      <div className="bucket-top">
        <div className="bucket-icon" style={{ background: color }}><PiggyBank size={18} /></div>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontWeight: 650 }} className="ellipsis">{b.name}</div>
          <div className="faint small">{fmt(b.monthly_cents)}/mo{b.target_cents ? ` · goal ${fmt(b.target_cents, { whole: true })}` : ''}</div>
        </div>
        <button className="small ghost" onClick={onEdit}>Edit</button>
      </div>
      <div>
        <div className="stat-label">Available</div>
        <div className={`stat-value ${b.balance_cents < 0 ? 'neg' : ''}`}>{fmt(b.balance_cents)}</div>
      </div>
      {b.target_cents ? (
        <div>
          <Progress value={Math.max(0, b.balance_cents)} max={b.target_cents} warnAt={2} />
          <div className="row small muted" style={{ marginTop: 4 }}>
            <span>{Math.max(0, Math.round((b.balance_cents / b.target_cents) * 100))}% of goal</span>
            <span className="spacer" />
            {b.target_date && <span>by {fmtDate(b.target_date, { month: 'short', year: 'numeric' })}</span>}
          </div>
          {b.monthly_needed_cents !== null && b.monthly_needed_cents > b.monthly_cents && (
            <div className="small" style={{ color: 'var(--warn)', marginTop: 4 }}>Needs {fmt(b.monthly_needed_cents)}/mo to hit the goal on time</div>
          )}
        </div>
      ) : null}
      <div className="small muted stack" style={{ gap: 2 }}>
        <div className="row"><span>Added since {fmtMonth(b.start_month, { month: 'short', year: 'numeric' })}</span><span className="spacer" /><Money cents={b.contributed_cents} /></div>
        <div className="row"><span>Spent</span><span className="spacer" /><Money cents={-b.spent_total_cents} /></div>
        <div className="row"><span>Spent this month</span><span className="spacer" /><Money cents={-b.spent_month_cents} /></div>
      </div>
      <div className="row wrap" style={{ gap: 4 }}>
        {b.categories.length ? b.categories.map((c) => <span key={c.id} className="chip"><span className="dot" style={{ background: color }} />{c.name}</span>) : <span className="chip unset">No categories linked</span>}
      </div>
      <div className="row" style={{ marginTop: 'auto' }}>
        <button className="small" onClick={onAdjust}>Add / withdraw</button>
        <span className="spacer" />
        <Link to={`/transactions?bucket_id=${b.id}`} className="small">Transactions →</Link>
      </div>
    </div>
  );
}

function BucketEditor({ bucket, onClose, onSaved }: { bucket: Partial<Bucket> & { category_ids?: number[] }; onClose: () => void; onSaved: (msg: string) => void }) {
  const { categories } = useData();
  const [f, setF] = useState({
    name: bucket.name ?? '',
    monthly: centsToInput(bucket.monthly_cents ?? null),
    target: centsToInput(bucket.target_cents ?? null),
    target_date: bucket.target_date ?? '',
    start_month: bucket.start_month ?? thisMonth(),
    color: bucket.color ?? COLORS[0],
    notes: bucket.notes ?? '',
    archived: !!bucket.archived,
    opening: '',
    category_ids: bucket.category_ids ?? [],
  });
  const [err, setErr] = useState<string | null>(null);
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const expenseTops = categories.filter((c) => !c.parent_id && c.kind === 'expense');

  const save = async () => {
    const body = {
      name: f.name, monthly_cents: toCents(f.monthly) ?? 0, target_cents: toCents(f.target), target_date: f.target_date || null, start_month: f.start_month,
      color: f.color, notes: f.notes, archived: f.archived, category_ids: f.category_ids, opening_cents: toCents(f.opening),
    };
    try {
      await api(bucket.id ? `/buckets/${bucket.id}` : '/buckets', { method: bucket.id ? 'PUT' : 'POST', body });
      onSaved(bucket.id ? 'Bucket saved' : `Created ${f.name}`);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const del = async () => {
    if (!confirm(`Delete the "${bucket.name}" bucket? Transactions are not affected.`)) return;
    await api(`/buckets/${bucket.id}`, { method: 'DELETE' });
    onSaved('Bucket deleted');
  };
  const toggleCat = (id: number) => set({ category_ids: f.category_ids.includes(id) ? f.category_ids.filter((x) => x !== id) : [...f.category_ids, id] });

  return (
    <Modal
      title={bucket.id ? `Edit ${bucket.name}` : 'New bucket'}
      onClose={onClose}
      wide
      footer={<>{bucket.id && <button className="danger ghost left" onClick={del}><Trash2 size={15} /> Delete</button>}<button onClick={onClose}>Cancel</button><button className="primary" onClick={save}>Save</button></>}
    >
      {err && <div className="banner err" style={{ marginBottom: 12 }}>{err}</div>}
      <div className="form-grid">
        <label className="field">Name<input value={f.name} onChange={(e) => set({ name: e.target.value })} autoFocus placeholder="e.g. Vacation" /></label>
        <label className="field">Set aside each month<MoneyInput value={f.monthly} onChange={(v) => set({ monthly: v })} /></label>
        <label className="field">Savings goal <span className="hint">(optional)</span><MoneyInput value={f.target} onChange={(v) => set({ target: v })} placeholder="No goal" /></label>
        <label className="field">Goal date <span className="hint">(optional)</span><input type="date" value={f.target_date} onChange={(e) => set({ target_date: e.target.value })} /></label>
        <label className="field">Start filling from<input type="month" value={f.start_month} onChange={(e) => set({ start_month: e.target.value })} /><span className="hint">Category spending before this month doesn't count. Transactions you link yourself always do.</span></label>
        {!bucket.id ? (
          <label className="field">Already saved <span className="hint">(optional starting balance)</span><MoneyInput value={f.opening} onChange={(v) => set({ opening: v })} /></label>
        ) : (
          <label className="check" style={{ alignSelf: 'center' }}><input type="checkbox" checked={f.archived} onChange={(e) => set({ archived: e.target.checked })} /> Archived (stops counting in your plan)</label>
        )}
        <div className="field full">
          Color
          <div className="row">{COLORS.map((c) => <button key={c} aria-label={c} onClick={() => set({ color: c })} style={{ width: 26, height: 26, padding: 0, borderRadius: 99, background: c, outline: f.color === c ? `2px solid ${c}` : 'none', outlineOffset: 2 }} />)}</div>
        </div>
        <div className="field full">
          Spending from these categories draws from this bucket
          <div style={{ maxHeight: 220, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 8, padding: 8, columns: 3, columnGap: 16 }}>
            {expenseTops.map((t) => (
              <div key={t.id} style={{ breakInside: 'avoid', marginBottom: 8 }}>
                <div className="small" style={{ fontWeight: 650, color: 'var(--text)' }}>{t.name}</div>
                {categories.filter((c) => c.parent_id === t.id).map((c) => {
                  const taken = c.bucket_id && c.bucket_id !== bucket.id;
                  return (
                    <label key={c.id} className="check" style={{ fontWeight: 400, color: taken ? 'var(--faint)' : 'var(--text)' }} title={taken ? 'Already linked to another bucket' : undefined}>
                      <input type="checkbox" disabled={!!taken} checked={f.category_ids.includes(c.id)} onChange={() => toggleCat(c.id)} /> {c.name}
                    </label>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>
    </Modal>
  );
}

function AdjustModal({ bucket, onClose, onSaved }: { bucket: Bucket; onClose: () => void; onSaved: (msg: string) => void }) {
  const [dir, setDir] = useState<'add' | 'remove'>('add');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [date, setDate] = useState(todayISO());
  const save = async () => {
    const c = toCents(amount);
    if (!c) return;
    await api(`/buckets/${bucket.id}/adjustments`, { body: { amount_cents: dir === 'add' ? Math.abs(c) : -Math.abs(c), note, date } });
    onSaved(`${dir === 'add' ? 'Added' : 'Withdrew'} ${fmt(Math.abs(c))}`);
  };
  const remove = async (id: number) => {
    await api(`/buckets/${bucket.id}/adjustments/${id}`, { method: 'DELETE' });
    onSaved('Adjustment removed');
  };
  return (
    <Modal title={`${bucket.name}: add or withdraw`} onClose={onClose} footer={<><button onClick={onClose}>Cancel</button><button className="primary" onClick={save}>Save</button></>}>
      <p className="muted" style={{ marginTop: 0 }}>Use this for one-off moves, like a windfall you want to stash or moving money to another bucket. Regular monthly amounts are added automatically.</p>
      <div className="form-grid">
        <div className="segmented full" style={{ justifySelf: 'start' }}>
          <button className={dir === 'add' ? 'on' : ''} onClick={() => setDir('add')}>Add money</button>
          <button className={dir === 'remove' ? 'on' : ''} onClick={() => setDir('remove')}>Withdraw</button>
        </div>
        <label className="field">Amount<MoneyInput value={amount} onChange={setAmount} autoFocus /></label>
        <label className="field">Date<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <label className="field full">Note<input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Birthday money" /></label>
      </div>
      {bucket.adjustments.length > 0 && (
        <div style={{ marginTop: 16 }}>
          <h3 style={{ marginBottom: 4 }}>Past adjustments</h3>
          {bucket.adjustments.map((a) => (
            <div key={a.id} className="list-item">
              <span className="muted nowrap">{fmtDate(a.date)}</span>
              <span className="ellipsis">{a.note}</span>
              <span className="spacer" />
              <Money cents={a.amount_cents} colored sign />
              <button className="ghost icon" onClick={() => remove(a.id)} aria-label="Remove"><Trash2 size={14} /></button>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}
