export class ApiError extends Error {}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
    headers: opts.body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error ?? `Request failed (${res.status})`);
  return data as T;
}

export const qs = (o: Record<string, unknown>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};

export type Kind = 'expense' | 'income' | 'transfer';

export interface Account {
  id: number;
  name: string;
  type: string;
  institution: string | null;
  import_profile: ImportProfile | null;
  balance_cents: number;
  tx_count: number;
  last_tx_date: string | null;
}
export interface Category {
  id: number;
  name: string;
  parent_id: number | null;
  kind: Kind;
  color: string | null;
  bucket_id: number | null;
  tx_count: number;
}
export interface Transaction {
  id: number;
  account_id: number;
  account_name: string;
  date: string;
  amount_cents: number;
  description: string;
  payee: string | null;
  category_id: number | null;
  category_name: string | null;
  category_kind: Kind | null;
  category_color: string | null;
  parent_category_name: string | null;
  bill_id: number | null;
  bill_name: string | null;
  /** bucket linked by hand; null = follows the category's bucket */
  bucket_id: number | null;
  /** 1 = kept out of buckets by hand */
  bucket_excluded: number;
  /** the bucket it counts toward, by hand or through its category */
  bucket_name: string | null;
  bucket_color: string | null;
  notes: string | null;
  import_id: number | null;
}
/** Money in and out over a set of transactions (outflow is negative). */
export interface FlowTotals {
  total: number;
  inflow_cents: number;
  outflow_cents: number;
  /** transfers among them, which count as neither in nor out */
  transfer_count: number;
}
export interface MonthFlow extends FlowTotals {
  month: string;
}
export type Frequency = 'once' | 'monthly_days' | 'monthly_weekday' | 'weekly' | 'biweekly' | 'monthly' | 'bimonthly' | 'quarterly' | 'semiannual' | 'yearly';
export interface Bill {
  id: number;
  name: string;
  kind: 'bill' | 'subscription' | 'income';
  amount_cents: number;
  frequency: Frequency;
  /** for 'monthly_days': days of the month, e.g. "1,15" (31 = last day) */
  month_days: string | null;
  anchor_date: string;
  end_date: string | null;
  category_id: number | null;
  category_name?: string | null;
  account_id: number | null;
  account_name?: string | null;
  match_pattern: string | null;
  amount_tolerance_pct: number | null;
  autopay: number;
  active: number;
  notes: string | null;
  next_due: string | null;
  linked_count: number;
  last_paid_date: string | null;
  last_paid_cents: number | null;
  avg_paid_cents: number | null;
  monthly_cents: number;
}
export interface Occurrence {
  bill_id: number;
  due_date: string;
  status: 'paid' | 'upcoming' | 'due_soon' | 'overdue';
  transaction_id: number | null;
  paid_cents: number | null;
  paid_date: string | null;
  manual?: boolean;
  name: string;
  kind: Bill['kind'];
  amount_cents: number;
  autopay: number;
  variable?: boolean;
  category_name?: string | null;
}
export interface Rule {
  id: number;
  match_type: 'contains' | 'starts_with' | 'equals' | 'regex';
  pattern: string;
  payee: string | null;
  category_id: number | null;
  category_name: string | null;
  priority: number;
}
export interface Bucket {
  id: number;
  name: string;
  monthly_cents: number;
  target_cents: number | null;
  target_date: string | null;
  start_month: string;
  color: string | null;
  notes: string | null;
  archived: number;
  categories: { id: number; name: string; parent_id: number | null }[];
  months_funded: number;
  contributed_cents: number;
  spent_total_cents: number;
  spent_month_cents: number;
  balance_cents: number;
  monthly_needed_cents: number | null;
  adjustments: { id: number; date: string; amount_cents: number; note: string | null }[];
}
export interface MonthSummary {
  month: string;
  income_cents: number;
  expense_cents: number;
  net_cents: number;
  income_expected_cents: number;
  bills_expected_cents: number;
  bills_paid_cents: number;
  bucket_contrib_cents: number;
}
export interface ImportProfile {
  hasHeader: boolean;
  dateCol: number;
  descCol: number;
  memoCol: number | null;
  amountMode: 'single' | 'split';
  amountCol: number | null;
  debitCol: number | null;
  creditCol: number | null;
  invert: boolean;
  dateFormat: 'MDY' | 'DMY' | 'YMD';
  headers?: string[];
}
