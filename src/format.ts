const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

export const fmt = (cents: number | null | undefined, opts: { whole?: boolean; sign?: boolean } = {}) => {
  if (cents === null || cents === undefined) return '—';
  cents = Math.round(cents) || 0; // also turns -0 into 0
  const s = (opts.whole ? usd0 : usd).format(cents / 100);
  return opts.sign && cents > 0 ? `+${s}` : s;
};

/** "12.50" / "$1,200" / "-3" -> cents. Returns null for blank/invalid. */
export const toCents = (s: string | number | null | undefined): number | null => {
  if (s === null || s === undefined) return null;
  const str = String(s).replace(/[$,\s]/g, '');
  if (str === '') return null;
  const n = Number(str);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
};
export const centsToInput = (c: number | null | undefined) => (c === null || c === undefined ? '' : (c / 100).toFixed(2));

const parse = (d: string) => new Date(`${d}T00:00:00`);
export const fmtDate = (d: string | null | undefined, opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' }) =>
  d ? parse(d).toLocaleDateString('en-US', opts) : '—';
export const fmtShortDate = (d: string | null | undefined) => fmtDate(d, { month: 'short', day: 'numeric' });
export const fmtMonth = (m: string, opts: Intl.DateTimeFormatOptions = { month: 'long', year: 'numeric' }) => parse(`${m}-01`).toLocaleDateString('en-US', opts);

export const todayISO = () => {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
};
export const thisMonth = () => todayISO().slice(0, 7);
export const shiftMonth = (m: string, n: number) => {
  const [y, mo] = m.split('-').map(Number);
  const d = new Date(y, mo - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
export const monthRange = (m: string) => {
  const [y, mo] = m.split('-').map(Number);
  const last = new Date(y, mo, 0).getDate();
  return { from: `${m}-01`, to: `${m}-${String(last).padStart(2, '0')}` };
};
export const daysUntil = (d: string) => Math.round((parse(d).getTime() - parse(todayISO()).getTime()) / 86400000);
export const relDay = (d: string) => {
  const n = daysUntil(d);
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  if (n === -1) return 'Yesterday';
  return n > 0 ? `In ${n} days` : `${-n} days ago`;
};

export const FREQ_LABEL: Record<string, string> = {
  once: 'One time', weekly: 'Weekly', biweekly: 'Every 2 weeks', monthly: 'Monthly', bimonthly: 'Every 2 months', quarterly: 'Quarterly', semiannual: 'Every 6 months', yearly: 'Yearly',
};
export const ACCOUNT_TYPE_LABEL: Record<string, string> = {
  checking: 'Checking', savings: 'Savings', credit_card: 'Credit card', cash: 'Cash', loan: 'Loan', other: 'Other',
};
