# Ledgerly — personal budgeting

A local-first budgeting app in the spirit of Quicken Simplifi. Everything runs on your machine; your data lives in a single SQLite file at `data/finance.db` and the API only listens on `127.0.0.1`.

## Run it

Needs Node 22.5+ (uses the built-in `node:sqlite` and runs TypeScript directly).

```powershell
npm install
npm run dev        # web on http://localhost:5173, API on :3001 (auto-reloads)
```

or a single-process build:

```powershell
npm start          # builds the UI, then serves everything on http://localhost:3001
```

Back up your data by copying `data/finance.db` (while the app is stopped).

## What it does

| Area | Features |
|---|---|
| **Import CSV** | Drag in any bank/card CSV. Auto-detects columns, date format, single-amount vs Debit/Credit columns, and card sign conventions; preview before import. The column layout is remembered per account. Duplicate rows from overlapping statements are skipped. Every import can be undone. |
| **Transactions** | Search & filter by account, category, date range, planned payment. A side panel totals money in, money out and net for every month, following your filters (transfers between accounts aren't counted); click a month to see just its transactions. Click a category to change it inline; bulk-categorize, link to a planned payment or delete. Editing a transaction can "apply to all from this payee" and "always categorize this way" (creates a rule). Payee names are cleaned up automatically (`SQ *TACO LIBRE` → `Taco Libre`). |
| **Spending Plan** | Every payment you expect: bills, subscriptions and income, as recurring series (weekly to yearly, or X times a month on set days such as a paycheck on the 1st & 15th) or one-time payments. A month view lists each due date with its linked bank transaction or status (upcoming / due soon / not seen yet). Payments link automatically by description text + amount tolerance, or by hand with **Link transaction** (best guesses first, plus search). Links and unlinks you make by hand are never overridden by auto-linking. **Detected recurring** suggests series from your history. The summary shows expected income − planned payments − bucket savings − category goals = left over, and the month view splits bills into two pay periods (1st–15th, 16th–end) with what's left of the paychecks funding each. |
| **Spending Categories** | Define the categories transactions are sorted into (groups and subcategories; spending, income or transfer). Optional monthly goal per category or group with progress, 3-month averages, one-month overrides and "suggest goals from history". |
| **Buckets** | Sinking funds (car maintenance, home products, clothing, vacation, gifts…). Each fills by a monthly amount, linked categories draw it down, balances roll over. Any transaction can also be linked to a bucket by hand (or kept out of one), which overrides its category. Optional savings target and date with "needs $X/mo" pacing, plus manual add/withdraw. |
| **Reports** | Income vs spending by month, spending by category and payee for any date range. |
| **Settings** | Accounts, auto-categorize rules, and which pay period a paycheck counts toward (the one it pays for, or the one it falls in). |

## Try it with sample data

`samples/` has three generated CSVs in common formats (checking with signed amounts, a credit card, and a card with Debit/Credit columns). Regenerate them with `node scripts/make-samples.ts`.

## Layout

```
server/            Express API (TypeScript, run directly by Node)
  db.ts            schema + migrations + seed
  seed.ts          default categories and merchant rules
  services.ts      rules engine, bill matching/schedules, recurring detection
  routes/          REST endpoints
src/               React UI (Vite)
  csv.ts           CSV parsing and column mapping
  pages/           one file per screen
```

Ideas for later: OFX/QFX import, bank sync (e.g. Plaid/SimpleFIN), split transactions, net-worth tracking, attachments.
