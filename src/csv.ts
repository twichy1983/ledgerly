import Papa from 'papaparse';
import type { ImportProfile } from './api';

export interface ParsedFile {
  rows: string[][];
  headers: string[];
}

export function parseCsv(text: string): string[][] {
  const res = Papa.parse<string[]>(text.replace(/^﻿/, ''), { skipEmptyLines: 'greedy' });
  return res.data.filter((r) => r.some((c) => String(c).trim() !== ''));
}

/** Some banks put a few lines of account info above the real header. Find the first row that looks like a header. */
export function findHeaderRow(rows: string[][]): number {
  const maxCols = Math.max(...rows.slice(0, 30).map((r) => r.length));
  for (let i = 0; i < Math.min(rows.length, 30); i++) {
    const r = rows[i];
    if (r.length >= Math.min(3, maxCols) && r.some((c) => /date/i.test(c)) && r.some((c) => /amount|debit|credit|withdraw|deposit/i.test(c))) return i;
  }
  return 0;
}

const find = (headers: string[], ...patterns: RegExp[]) => {
  for (const p of patterns) {
    const i = headers.findIndex((h) => p.test(h.trim()));
    if (i >= 0) return i;
  }
  return null;
};

/** Guess a column mapping from the header names and sample values. */
export function guessProfile(headers: string[], rows: string[][], accountType?: string): ImportProfile {
  const hasHeader = headers.some((h) => /[a-z]/i.test(h) && !looksLikeDate(h) && parseAmount(h) === null);
  const cols = hasHeader ? headers : headers.map((_, i) => `Column ${i + 1}`);
  let dateCol = find(cols, /^(transaction|trans\.?)\s*date$/i, /^date$/i, /^posted?\s*date$/i, /date/i);
  let descCol = find(cols, /^description$/i, /^(payee|merchant|name)$/i, /description|payee|merchant|details|name|memo/i);
  const memoCol = find(cols, /^memo$/i, /^notes?$/i);
  let amountCol = find(cols, /^amount$/i, /amount/i);
  const debitCol = find(cols, /^debit/i, /withdraw/i, /^money out/i, /charge/i);
  const creditCol = find(cols, /^credit/i, /deposit/i, /^money in/i, /payment/i);
  // headerless: infer from values
  if (!hasHeader) {
    const sample = rows.slice(0, 20);
    const score = (i: number, test: (v: string) => boolean) => sample.filter((r) => test(r[i] ?? '')).length;
    const idx = headers.map((_, i) => i);
    dateCol ??= idx.sort((a, b) => score(b, looksLikeDate) - score(a, looksLikeDate))[0] ?? 0;
    amountCol ??= idx.filter((i) => i !== dateCol).sort((a, b) => score(b, (v) => parseAmount(v) !== null) - score(a, (v) => parseAmount(v) !== null))[0] ?? 1;
    descCol ??= idx.filter((i) => i !== dateCol && i !== amountCol).sort((a, b) => avgLen(sample, b) - avgLen(sample, a))[0] ?? 2;
  }
  const split = amountCol === null && debitCol !== null && creditCol !== null;
  const dataRows = hasHeader ? rows : [headers, ...rows];
  const dateFormat = detectDateFormat(dataRows.map((r) => r[dateCol ?? 0] ?? ''));
  const profile: ImportProfile = {
    hasHeader,
    dateCol: dateCol ?? 0,
    descCol: descCol ?? 1,
    memoCol: memoCol !== descCol ? memoCol : null,
    amountMode: split ? 'split' : 'single',
    amountCol: split ? null : (amountCol ?? 2),
    debitCol: split ? debitCol : null,
    creditCol: split ? creditCol : null,
    invert: false,
    dateFormat,
    headers: cols,
  };
  // Credit card exports that show charges as positive numbers need flipping.
  if (!split && accountType === 'credit_card') {
    const amts = dataRows.slice(0, 100).map((r) => parseAmount(r[profile.amountCol!] ?? '')).filter((n): n is number => n !== null);
    const positive = amts.filter((n) => n > 0).length;
    if (amts.length && positive / amts.length > 0.6) profile.invert = true;
  }
  return profile;
}

const avgLen = (rows: string[][], i: number) => rows.reduce((s, r) => s + (r[i]?.length ?? 0), 0) / Math.max(1, rows.length);

// ---------------- values ----------------
export function parseAmount(raw: string): number | null {
  let s = String(raw ?? '').trim();
  if (!s) return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) (neg = true), (s = s.slice(1, -1));
  if (/-$/.test(s)) (neg = true), (s = s.slice(0, -1));
  if (/\bDR$/i.test(s)) (neg = true), (s = s.replace(/\s*DR$/i, ''));
  s = s.replace(/\s*CR$/i, '');
  s = s.replace(/[$€£\s,]/g, '');
  if (s.startsWith('-')) (neg = !neg), (s = s.slice(1));
  if (s.startsWith('+')) s = s.slice(1);
  if (!/^\d*\.?\d+$/.test(s)) return null;
  const cents = Math.round(Number(s) * 100);
  return neg ? -cents : cents;
}

const looksLikeDate = (s: string) => /^\s*\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}/.test(s);

export function parseDate(raw: string, fmt: ImportProfile['dateFormat']): string | null {
  const s = String(raw ?? '').trim();
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  let y: number, m: number, d: number;
  if (iso) [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else {
    const p = s.match(/^(\d{1,4})[/.-](\d{1,2})[/.-](\d{1,4})/);
    if (!p) return null;
    const [a, b, c] = [p[1], p[2], p[3]];
    if (fmt === 'YMD' || a.length === 4) [y, m, d] = [Number(a), Number(b), Number(c)];
    else if (fmt === 'DMY') [d, m, y] = [Number(a), Number(b), Number(c)];
    else [m, d, y] = [Number(a), Number(b), Number(c)];
    if (y < 100) y += 2000;
  }
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

export function detectDateFormat(values: string[]): ImportProfile['dateFormat'] {
  const vals = values.filter(looksLikeDate).slice(0, 200);
  if (vals.some((v) => /^\s*\d{4}/.test(v))) return 'YMD';
  // if any first part > 12 it must be the day
  if (vals.some((v) => Number(v.trim().split(/[/.-]/)[0]) > 12)) return 'DMY';
  return 'MDY';
}

export interface MappedRow {
  line: number;
  date: string | null;
  amount_cents: number | null;
  description: string;
  error?: string;
}

export function applyProfile(allRows: string[][], p: ImportProfile): MappedRow[] {
  const body = p.hasHeader ? allRows.slice(1) : allRows;
  return body.map((r, i) => {
    const date = parseDate(r[p.dateCol] ?? '', p.dateFormat);
    let amount: number | null;
    if (p.amountMode === 'split') {
      const debit = parseAmount(r[p.debitCol ?? -1] ?? '');
      const credit = parseAmount(r[p.creditCol ?? -1] ?? '');
      amount = debit === null && credit === null ? null : (credit ? Math.abs(credit) : 0) - (debit ? Math.abs(debit) : 0);
    } else amount = parseAmount(r[p.amountCol ?? -1] ?? '');
    if (amount !== null && p.invert) amount = -amount;
    const memo = p.memoCol !== null ? (r[p.memoCol] ?? '').trim() : '';
    const description = [(r[p.descCol] ?? '').trim(), memo].filter(Boolean).join(' — ');
    const error = !date ? `Can't read date "${r[p.dateCol] ?? ''}"` : amount === null ? 'Missing amount' : !description ? 'Missing description' : undefined;
    return { line: i + (p.hasHeader ? 2 : 1), date, amount_cents: amount, description, error };
  });
}
