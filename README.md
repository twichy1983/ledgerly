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
| **Transactions** | Search & filter by account, category, date range, bill. Click a category to change it inline; bulk-categorize, link to a bill or delete. Editing a transaction can "apply to all from this payee" and "always categorize this way" (creates a rule). Payee names are cleaned up automatically (`SQ *TACO LIBRE` → `Taco Libre`). |
| **Bills & Subscriptions** | Bills, subscriptions and recurring income with a frequency and due date. Payments are matched automatically by description text + amount tolerance (or any amount for variable bills like utilities). Schedule view shows paid / due soon / not seen yet. **Detected recurring** scans your history and suggests bills to track in one click. |
| **Spending Plan** | Monthly spending goals per category or category group, with progress, 3-month averages, one-month overrides and "suggest goals from history". The summary shows income − bills − bucket savings − goals = unplanned money. |
| **Buckets** | Sinking funds (car maintenance, home products, clothing, vacation, gifts…). Each fills by a monthly amount, linked categories draw it down, balances roll over. Optional savings target and date with "needs $X/mo" pacing, plus manual add/withdraw. |
| **Reports** | Income vs spending by month, spending by category and payee for any date range. |
| **Settings** | Accounts, categories (income / spending / transfer groups) and auto-categorize rules. Transfer categories (card payments, account transfers) are excluded from income and spending so nothing is double counted. |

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
