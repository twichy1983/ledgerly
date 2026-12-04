// ---------- dates (all dates are 'YYYY-MM-DD' strings, handled in UTC to avoid DST drift) ----------
export function parseISO(d: string): Date {
  const [y, m, day] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, day));
}
export function toISO(d: Date): string {
  return d.toISOString().slice(0, 10);
}
export function today(): string {
  const n = new Date();
  return toISO(new Date(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate())));
}
export function addDays(d: string, n: number): string {
  const x = parseISO(d);
  x.setUTCDate(x.getUTCDate() + n);
  return toISO(x);
}
export function daysBetween(a: string, b: string): number {
  return Math.round((parseISO(b).getTime() - parseISO(a).getTime()) / 86400000);
}
/** Add months to a date, clamping the day to the end of the target month (Jan 31 + 1 month = Feb 28/29). */
export function addMonths(d: string, n: number, anchorDay?: number): string {
  const x = parseISO(d);
  const day = anchorDay ?? x.getUTCDate();
  const target = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + n, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, last));
  return toISO(target);
}
export function monthOf(d: string): string {
  return d.slice(0, 7);
}
export function monthStart(m: string): string {
  return `${m}-01`;
}
export function monthEnd(m: string): string {
  return addDays(addMonths(monthStart(m), 1), -1);
}
export function addMonthsToMonth(m: string, n: number): string {
  return monthOf(addMonths(monthStart(m), n));
}
export function monthsBetween(a: string, b: string): number {
  const [ay, am] = a.split('-').map(Number);
  const [by, bm] = b.split('-').map(Number);
  return (by - ay) * 12 + (bm - am);
}
export function isISODate(s: unknown): s is string {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(parseISO(s).getTime());
}
export function isMonth(s: unknown): s is string {
  return typeof s === 'string' && /^\d{4}-\d{2}$/.test(s);
}

// ---------- payee cleanup ----------
const NOISE: RegExp[] = [
  /\bPURCHASE AUTHORIZED ON \d{1,2}\/\d{1,2}\b/g,
  /\b(RECURRING|ONLINE|ELECTRONIC|PREAUTHORIZED|POS|DBT|ACH|CHECKCARD|CHECK CARD|DEBIT CARD|VISA|MC|CARD)\s+(PURCHASE|DEBIT|PAYMENT|WITHDRAWAL|PMT)\b/g,
  /^(POS|DBT|ACH|PURCHASE|DEBIT|WITHDRAWAL|CHECKCARD|SALE)\s+/g,
  /\b(SQ|TST|SP|PY|PP|DD|IC|PAYPAL)\s?\*\s?/g, // square, toast, shopify, paypal prefixes
  /\b(X{2,}|\*{2,})\d{2,4}\b/g, // masked card numbers
  /\bCARD\s?\d{4}\b/g,
  /\b\d{1,2}\/\d{1,2}(\/\d{2,4})?\b/g, // dates
  /\b(STORE|STR|NO)\.?\s*#?\s*\d+\b/g,
  /#\s?\d+/g,
  /\*[A-Z0-9]{4,}\b/g, // AMAZON.COM*2A3B4C5
  /\b[A-Z]*\d[A-Z0-9]{5,}\b/g, // reference codes mixing letters/digits
  /\b\d{4,}\b/g, // long digit runs
  /\bREF\s*#?\s*\w+/g,
  /\b(PPD|CCD|WEB|TEL)\s+ID:?\s*\w*/g, // ACH codes: "PPD ID: 123"
  /\bID:\s*\w*/g,
  /\s(PPD|CCD|WEB|ONLINE PMT|BILLPAY|BILL PAY|AUTO PMT|PMT|PAYMENTS?)\s*$/g,
];
const STATES = new Set('AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC'.split(' '));

export function cleanPayee(description: string): string {
  let s = ` ${description.toUpperCase()} `;
  for (const re of NOISE) s = s.replace(re, ' ');
  s = s.replace(/[*_]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
  // drop a trailing US state code (and the city right before it when there are enough words to spare)
  const words = s.split(' ');
  if (words.length >= 3 && STATES.has(words[words.length - 1])) {
    words.pop();
    if (words.length >= 3) words.pop();
  }
  s = words.join(' ').replace(/[-,.\s]+$/, '').trim();
  if (!s) s = description.trim();
  return titleCase(s);
}

function titleCase(s: string): string {
  return s
    .toLowerCase()
    .replace(/\b([a-z])([a-z']*)/g, (_, a: string, b: string) => a.toUpperCase() + b)
    .replace(/\b(Llc|Inc|Usa|Atm|Ach|Us)\b/g, (w) => w.toUpperCase());
}

// ---------- misc ----------
export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export function intOrNull(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new HttpError(400, `Expected a number, got ${String(v)}`);
  return Math.round(n);
}
export function strOrNull(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s === '' ? null : s;
}
export function required(v: unknown, name: string): string {
  const s = strOrNull(v);
  if (!s) throw new HttpError(400, `${name} is required`);
  return s;
}
export function median(nums: number[]): number {
  if (!nums.length) return 0;
  const s = [...nums].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
