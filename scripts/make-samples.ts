// Generates realistic sample CSV exports in three common bank formats, for trying out the importer.
//   node scripts/make-samples.ts
import fs from 'node:fs';
import path from 'node:path';

let seed = 42;
const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const pick = <T,>(a: T[]) => a[Math.floor(rand() * a.length)];
const money = (lo: number, hi: number) => Math.round((lo + rand() * (hi - lo)) * 100) / 100;

const start = new Date(Date.UTC(2026, 5, 1)); // Jun 1 2026
const end = new Date(Date.UTC(2026, 11, 3)); // Dec 3 2026
const days: Date[] = [];
for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) days.push(new Date(d));

type Tx = { date: Date; desc: string; amount: number }; // amount: negative = money out
const checking: Tx[] = [];
const card: Tx[] = [];
const card2: Tx[] = [];

for (const d of days) {
  const dom = d.getUTCDate();
  const dow = d.getUTCDay();
  // checking: paychecks every other Friday, rent, utilities, transfers
  if (dow === 5 && Math.floor((d.getTime() - start.getTime()) / 86400000 / 7) % 2 === 0) checking.push({ date: d, desc: 'ACME CORP PAYROLL PPD ID: 9876543210', amount: 2450.0 });
  if (dom === 1) checking.push({ date: d, desc: 'ZELLE PAYMENT TO OAKWOOD PROPERTY MGMT', amount: -1850.0 });
  if (dom === 8) checking.push({ date: d, desc: 'CITY POWER & LIGHT ONLINE PMT', amount: -money(85, 160) });
  if (dom === 12) checking.push({ date: d, desc: 'COMCAST CABLE COMM 800-COMCAST', amount: -79.99 });
  if (dom === 15) checking.push({ date: d, desc: 'GEICO *AUTO 800-841-3000 DC', amount: -132.5 });
  if (dom === 18) checking.push({ date: d, desc: 'METRO WATER UTIL BILLPAY', amount: -money(38, 62) });
  if (dom === 20) checking.push({ date: d, desc: 'HONDA FINANCIAL SVCS AUTO PMT', amount: -389.22 });
  if (dom === 22) checking.push({ date: d, desc: 'CHASE CREDIT CRD AUTOPAY PPD', amount: -money(900, 1600) });
  if (dom === 25) checking.push({ date: d, desc: 'ONLINE TRANSFER TO SAVINGS XXXXXX4421', amount: -300 });
  if (dom === 28) checking.push({ date: d, desc: 'INTEREST PAID', amount: money(0.3, 1.2) });
  if (rand() < 0.03) checking.push({ date: d, desc: 'ATM WITHDRAWAL 000123 MAIN ST', amount: -pick([40, 60, 100]) });

  // credit card 1: everyday spending
  if (rand() < 0.35) card.push({ date: d, desc: pick(['STARBUCKS STORE 08812 SEATTLE WA', 'DUNKIN #345521 Q35', 'PEETS COFFEE #0212']), amount: -money(4, 9) });
  if (dow === 6 || rand() < 0.12) card.push({ date: d, desc: pick(['KROGER #0453 COLUMBUS OH', 'TRADER JOE S #552 QPS', 'WHOLEFDS MKT 10234', 'ALDI 72031']), amount: -money(35, 180) });
  if (rand() < 0.15) card.push({ date: d, desc: pick(['CHIPOTLE 2231', 'SQ *TACO LIBRE', 'TST* MARIOS PIZZERIA', 'PANERA BREAD #601822']), amount: -money(11, 48) });
  if (rand() < 0.08) card.push({ date: d, desc: pick(['DOORDASH*THAI SPICE', 'UBER *EATS PENDING']), amount: -money(22, 55) });
  if (rand() < 0.1) card.push({ date: d, desc: pick(['SHELL OIL 57444209', 'CHEVRON 0204551', 'SPEEDWAY 08832']), amount: -money(30, 62) });
  if (rand() < 0.12) card.push({ date: d, desc: pick(['AMZN Mktp US*2K4LM9PQ1', 'AMAZON.COM*RT5YH2KL0', 'TARGET 00012345']), amount: -money(9, 140) });
  if (dom === 3) card.push({ date: d, desc: 'NETFLIX.COM 866-579-7172 CA', amount: -15.49 });
  if (dom === 9) card.push({ date: d, desc: 'Spotify USA', amount: -11.99 });
  if (dom === 14) card.push({ date: d, desc: 'PLANET FITNESS CLUB FEES', amount: -24.99 });
  if (dom === 21) card.push({ date: d, desc: 'APPLE.COM/BILL 866-712-7753', amount: -2.99 });
  if (dom === 17) card.push({ date: d, desc: 'VERIZON WIRELESS PAYMENTS', amount: -money(88, 92) });
  if (rand() < 0.025) card.push({ date: d, desc: pick(['OLD NAVY 3321', 'TJ MAXX #0822', 'NORDSTROM RACK 0441']), amount: -money(25, 120) });
  if (rand() < 0.02) card.push({ date: d, desc: pick(['JIFFY LUBE #1922', 'AUTOZONE 4471']), amount: -money(35, 110) });
  if (rand() < 0.02) card.push({ date: d, desc: pick(['THE HOME DEPOT #4410', 'BED BATH & BEYOND 99']), amount: -money(15, 90) });
  if (dom === 23) card.push({ date: d, desc: 'PAYMENT THANK YOU-MOBILE', amount: money(900, 1600) });

  // credit card 2 (debit/credit columns): travel + gifts
  if (rand() < 0.03) card2.push({ date: d, desc: pick(['ETSY.COM - SHOP', 'BARNES & NOBLE #2231', 'TARGET 00012345']), amount: -money(20, 80) });
  if (dom === 28 && (d.getUTCMonth() === 6 || d.getUTCMonth() === 10)) card2.push({ date: d, desc: 'DELTA AIR LINES 0062234', amount: -money(320, 480) });
  if (dom === 2 && d.getUTCMonth() === 7) card2.push({ date: d, desc: 'MARRIOTT ORLANDO WORLD CTR', amount: -642.18 });
  if (dom === 11 && d.getUTCMonth() === 6) card2.push({ date: d, desc: 'AMAZON PRIME*2K9L1 ANNUAL', amount: -139.0 });
  if (dom === 5) card2.push({ date: d, desc: 'HULU 877-8244858 CA', amount: -17.99 });
}

const mdy = (d: Date) => `${String(d.getUTCMonth() + 1).padStart(2, '0')}/${String(d.getUTCDate()).padStart(2, '0')}/${d.getUTCFullYear()}`;
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const q = (s: string) => (/[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
const out = path.resolve(import.meta.dirname, '..', 'samples');
fs.mkdirSync(out, { recursive: true });

// 1) checking: Date, Description, Amount (negative = out), Balance
let bal = 4200;
const chk = ['Date,Description,Amount,Balance'];
for (const t of checking.sort((a, b) => a.date.getTime() - b.date.getTime())) {
  bal += t.amount;
  chk.push([mdy(t.date), q(t.desc), t.amount.toFixed(2), bal.toFixed(2)].join(','));
}
fs.writeFileSync(path.join(out, 'checking.csv'), chk.join('\n') + '\n');

// 2) credit card: Transaction Date, Post Date, Description, Category, Type, Amount (charges negative)
const cc = ['Transaction Date,Post Date,Description,Category,Type,Amount,Memo'];
for (const t of card.sort((a, b) => b.date.getTime() - a.date.getTime())) {
  const post = new Date(t.date.getTime() + 86400000);
  cc.push([mdy(t.date), mdy(post), q(t.desc), '', t.amount < 0 ? 'Sale' : 'Payment', t.amount.toFixed(2), ''].join(','));
}
fs.writeFileSync(path.join(out, 'credit-card.csv'), cc.join('\n') + '\n');

// 3) travel card with separate Debit / Credit columns, ISO dates
const tc = ['Transaction Date,Posted Date,Card No.,Description,Category,Debit,Credit'];
for (const t of card2.sort((a, b) => b.date.getTime() - a.date.getTime())) {
  tc.push([ymd(t.date), ymd(t.date), '7781', q(t.desc), 'Other', t.amount < 0 ? (-t.amount).toFixed(2) : '', t.amount > 0 ? t.amount.toFixed(2) : ''].join(','));
}
fs.writeFileSync(path.join(out, 'travel-card-debit-credit.csv'), tc.join('\n') + '\n');
console.log(`Wrote ${checking.length} checking, ${card.length} credit card, ${card2.length} travel card rows to ${out}`);
