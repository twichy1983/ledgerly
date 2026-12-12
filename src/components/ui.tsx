import { X, ChevronLeft, ChevronRight } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, type Account, type Bill, type Bucket, type Category } from '../api';
import { fmt, fmtMonth, shiftMonth, thisMonth } from '../format';

// ---------------------------------------------------------------- data hooks
export function useApi<T>(path: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  const load = useCallback(async (attempt = 0): Promise<void> => {
    if (!path) return;
    const n = ++seq.current;
    setLoading(true);
    try {
      const d = await api<T>(path);
      if (n === seq.current) (setData(d), setError(null));
    } catch (e) {
      if (n !== seq.current) return;
      setError((e as Error).message);
      // the API may still be starting — retry a few times when nothing has loaded yet
      if (attempt < 6 && /\b50[23]\b/.test((e as Error).message)) setTimeout(() => n === seq.current && load(attempt + 1), 700);
    } finally {
      if (n === seq.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, ...deps]);
  useEffect(() => {
    load();
  }, [load]);
  return { data, error, loading, reload: load, setData };
}

// Reference data used everywhere (accounts, categories, bills, buckets) + toast.
interface RefData {
  accounts: Account[];
  categories: Category[];
  bills: Bill[];
  buckets: Bucket[];
  reload: () => Promise<void>;
  toast: (msg: string) => void;
  catById: Map<number, Category>;
}
const RefCtx = createContext<RefData>(null!);
export const useData = () => useContext(RefCtx);

export function RefProvider({ children }: { children: ReactNode }) {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [bills, setBills] = useState<Bill[]>([]);
  const [buckets, setBuckets] = useState<Bucket[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const timer = useRef<number>(0);
  const reload = useCallback(async (attempt = 0): Promise<void> => {
    try {
      const [a, c, b, k] = await Promise.all([api<Account[]>('/accounts'), api<Category[]>('/categories'), api<Bill[]>('/bills'), api<Bucket[]>('/buckets')]);
      setAccounts(a);
      setCategories(c);
      setBills(b);
      setBuckets(k);
    } catch {
      // the API may still be starting (or restarting in dev) — retry for a few seconds
      if (attempt < 10) setTimeout(() => reload(attempt + 1), 700);
    }
  }, []);
  useEffect(() => {
    reload();
  }, [reload]);
  const toast = useCallback((m: string) => {
    setMsg(m);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setMsg(null), 3200);
  }, []);
  const catById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  return (
    <RefCtx.Provider value={{ accounts, categories, bills, buckets, reload, toast, catById }}>
      {children}
      {msg && <div className="toast">{msg}</div>}
    </RefCtx.Provider>
  );
}

// ---------------------------------------------------------------- components
export function Modal({ title, onClose, children, footer, wide }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true">
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="ghost icon" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Money({ cents, sign, whole, colored, className = '' }: { cents: number | null | undefined; sign?: boolean; whole?: boolean; colored?: boolean; className?: string }) {
  const cls = colored && cents ? (cents > 0 ? 'pos' : 'neg') : '';
  return <span className={`num nowrap ${cls} ${className}`}>{fmt(cents, { sign, whole })}</span>;
}

export function Progress({ value, max, warnAt = 0.85 }: { value: number; max: number; warnAt?: number }) {
  const ratio = max > 0 ? value / max : value > 0 ? 1.01 : 0;
  const cls = ratio > 1 ? 'over' : ratio >= warnAt ? 'warn' : '';
  return (
    <div className={`progress ${cls}`}>
      <span style={{ width: `${Math.min(100, Math.max(0, ratio * 100))}%` }} />
    </div>
  );
}

export function MonthNav({ month, onChange }: { month: string; onChange: (m: string) => void }) {
  return (
    <div className="row">
      <button className="icon" onClick={() => onChange(shiftMonth(month, -1))} aria-label="Previous month">
        <ChevronLeft size={16} />
      </button>
      <strong style={{ minWidth: 130, textAlign: 'center' }}>{fmtMonth(month)}</strong>
      <button className="icon" onClick={() => onChange(shiftMonth(month, 1))} aria-label="Next month">
        <ChevronRight size={16} />
      </button>
      {month !== thisMonth() && (
        <button className="small ghost" onClick={() => onChange(thisMonth())}>
          Today
        </button>
      )}
    </div>
  );
}

/** Grouped category <select>. */
export function CategorySelect({
  value, onChange, allowEmpty = true, emptyLabel = 'Uncategorized', kinds, className, groupsSelectable = true, autoFocus,
}: {
  value: number | null;
  onChange: (id: number | null) => void;
  allowEmpty?: boolean;
  emptyLabel?: string;
  kinds?: string[];
  className?: string;
  groupsSelectable?: boolean;
  autoFocus?: boolean;
}) {
  const { categories } = useData();
  const tops = categories.filter((c) => !c.parent_id && (!kinds || kinds.includes(c.kind)));
  return (
    <select className={className} value={value ?? ''} autoFocus={autoFocus} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
      {allowEmpty && <option value="">{emptyLabel}</option>}
      {tops.map((t) => (
        <optgroup key={t.id} label={t.name}>
          {groupsSelectable && <option value={t.id}>{t.name} (general)</option>}
          {categories
            .filter((c) => c.parent_id === t.id)
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
        </optgroup>
      ))}
    </select>
  );
}

export function CategoryChip({ id, name, color }: { id: number | null; name?: string | null; color?: string | null }) {
  const { catById } = useData();
  if (!id) return <span className="chip unset">Uncategorized</span>;
  const c = catById.get(id);
  const parent = c?.parent_id ? catById.get(c.parent_id) : null;
  const col = color ?? c?.color ?? parent?.color ?? '#999';
  return (
    <span className="chip" title={parent ? `${parent.name} › ${c?.name}` : (c?.name ?? name ?? '')}>
      <span className="dot" style={{ background: col }} />
      <span className="ellipsis">{name ?? c?.name}</span>
    </span>
  );
}

export function MoneyInput({ value, onChange, placeholder = '0.00', autoFocus, required }: { value: string; onChange: (v: string) => void; placeholder?: string; autoFocus?: boolean; required?: boolean }) {
  return (
    <div className="input-money">
      <input inputMode="decimal" value={value} placeholder={placeholder} autoFocus={autoFocus} required={required} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

export function Stat({ label, cents, sub, colored }: { label: string; cents: number; sub?: ReactNode; colored?: boolean }) {
  return (
    <div className="card">
      <div className="stat-label">{label}</div>
      <div className={`stat-value ${colored ? (cents >= 0 ? 'pos' : 'neg') : ''}`}>{fmt(cents)}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  );
}

export function useConfirm() {
  return (msg: string) => window.confirm(msg);
}
