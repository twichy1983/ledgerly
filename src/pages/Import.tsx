import { CheckCircle2, FileUp, Undo2 } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, type Account, type ImportProfile } from '../api';
import { applyProfile, findHeaderRow, guessProfile, parseCsv } from '../csv';
import { fmt, fmtDate, ACCOUNT_TYPE_LABEL } from '../format';
import { Money, useApi, useData } from '../components/ui';

interface ImportResult {
  import_id: number;
  imported: number;
  skipped: number;
  categorized: number;
  matched_to_bills: number;
}

export default function Import() {
  const { accounts, reload, toast } = useData();
  const history = useApi<any[]>('/imports');
  const [accountId, setAccountId] = useState<number | ''>('');
  const [newAcct, setNewAcct] = useState<{ name: string; type: string } | null>(null);
  const [file, setFile] = useState<{ name: string; rows: string[][] } | null>(null);
  const [profile, setProfile] = useState<ImportProfile | null>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const account = accounts.find((a) => a.id === accountId);

  const readFile = async (f: File) => {
    setError(null);
    setResult(null);
    const text = await f.text();
    let rows = parseCsv(text);
    if (!rows.length) return setError('That file looks empty.');
    rows = rows.slice(findHeaderRow(rows));
    setFile({ name: f.name, rows });
    setProfile(pickProfile(rows, account));
  };

  const pickProfile = (rows: string[][], acct?: Account) => {
    const headers = rows[0].map(String);
    const saved = acct?.import_profile;
    // reuse the saved mapping for this account when the file has the same columns
    if (saved && saved.headers && saved.headers.join('|') === headers.join('|')) return saved;
    return guessProfile(headers, rows.slice(1), acct?.type);
  };

  const chooseAccount = (id: number | '') => {
    setAccountId(id);
    const acct = accounts.find((a) => a.id === id);
    if (file) setProfile(pickProfile(file.rows, acct));
  };

  const mapped = useMemo(() => (file && profile ? applyProfile(file.rows, profile) : []), [file, profile]);
  const good = mapped.filter((r) => !r.error);
  const bad = mapped.filter((r) => r.error);
  const stats = useMemo(() => {
    const dates = good.map((r) => r.date!).sort();
    return {
      from: dates[0],
      to: dates[dates.length - 1],
      inflow: good.filter((r) => r.amount_cents! > 0).reduce((s, r) => s + r.amount_cents!, 0),
      outflow: good.filter((r) => r.amount_cents! < 0).reduce((s, r) => s + r.amount_cents!, 0),
    };
  }, [good]);

  const createAccount = async () => {
    if (!newAcct?.name.trim()) return;
    const a = await api<Account>('/accounts', { body: newAcct });
    await reload();
    setNewAcct(null);
    chooseAccount(a.id);
  };

  const doImport = async () => {
    if (!accountId || !file || !profile) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api<ImportResult>('/import', {
        body: {
          account_id: accountId,
          filename: file.name,
          profile: { ...profile, headers: file.rows[0].map(String) },
          rows: good.map(({ date, amount_cents, description }) => ({ date, amount_cents, description })),
        },
      });
      setResult(r);
      setFile(null);
      setProfile(null);
      history.reload();
      reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const undo = async (id: number) => {
    if (!confirm('Remove every transaction that came from this import?')) return;
    const r = await api<{ deleted: number }>(`/imports/${id}`, { method: 'DELETE' });
    toast(`Removed ${r.deleted} transactions`);
    history.reload();
    reload();
    if (result?.import_id === id) setResult(null);
  };

  const headers = profile?.headers ?? file?.rows[0].map((_, i) => `Column ${i + 1}`) ?? [];
  const colSelect = (value: number | null, onChange: (v: number | null) => void, optional = false) => (
    <select value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}>
      {optional && <option value="">— none —</option>}
      {headers.map((h, i) => (
        <option key={i} value={i}>
          {h || `Column ${i + 1}`}
        </option>
      ))}
    </select>
  );
  const set = (patch: Partial<ImportProfile>) => setProfile((p) => ({ ...p!, ...patch }));

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="page-head">
        <h1>Import transactions</h1>
      </div>

      {result && (
        <div className="banner ok">
          <CheckCircle2 size={18} />
          <span>
            Imported <b>{result.imported}</b> transactions
            {result.skipped > 0 && <> ({result.skipped} duplicates skipped)</>}. {result.categorized} auto-categorized, {result.matched_to_bills} linked to bills.
          </span>
          <span className="spacer" />
          <Link to={`/transactions?import_id=${result.import_id}`}>Review them →</Link>
        </div>
      )}
      {error && <div className="banner err">{error}</div>}

      <div className="card">
        <div className="card-head">
          <h2>1. Account</h2>
        </div>
        {newAcct ? (
          <div className="row wrap">
            <input autoFocus placeholder="Account name, e.g. Chase Sapphire" value={newAcct.name} onChange={(e) => setNewAcct({ ...newAcct, name: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && createAccount()} style={{ minWidth: 260 }} />
            <select value={newAcct.type} onChange={(e) => setNewAcct({ ...newAcct, type: e.target.value })}>
              {Object.entries(ACCOUNT_TYPE_LABEL).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
            <button className="primary" onClick={createAccount}>Create account</button>
            <button className="ghost" onClick={() => setNewAcct(null)}>Cancel</button>
          </div>
        ) : (
          <div className="row wrap">
            <select value={accountId} onChange={(e) => chooseAccount(e.target.value ? Number(e.target.value) : '')} style={{ minWidth: 260 }}>
              <option value="">Choose the account this file is from…</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({ACCOUNT_TYPE_LABEL[a.type] ?? a.type})
                </option>
              ))}
            </select>
            <button onClick={() => setNewAcct({ name: '', type: 'checking' })}>+ New account</button>
            {account?.last_tx_date && <span className="muted small">Latest transaction on file: {fmtDate(account.last_tx_date)}</span>}
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-head">
          <h2>2. CSV file</h2>
          {file && <span className="muted">{file.name} · {file.rows.length - (profile?.hasHeader ? 1 : 0)} rows</span>}
        </div>
        <div
          className={`dropzone ${over ? 'over' : ''}`}
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => (e.preventDefault(), setOver(true))}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            const f = e.dataTransfer.files[0];
            if (f) readFile(f);
          }}
        >
          <FileUp size={28} />
          <div style={{ marginTop: 8, fontWeight: 600, color: 'var(--text)' }}>{file ? 'Choose a different file' : 'Drop a CSV export here, or click to browse'}</div>
          <div className="small">Download "CSV" from your bank or card's activity page. Overlapping date ranges are fine — duplicates are skipped.</div>
          <input
            ref={inputRef}
            type="file"
            accept=".csv,text/csv,.txt"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) readFile(f);
              e.target.value = '';
            }}
          />
        </div>
      </div>

      {file && profile && (
        <div className="card">
          <div className="card-head">
            <h2>3. Match the columns</h2>
            {account?.import_profile && <span className="badge blue">Using saved layout for {account.name}</span>}
          </div>
          <div className="grid cols-4" style={{ marginBottom: 14 }}>
            <label className="field">
              Date column
              {colSelect(profile.dateCol, (v) => set({ dateCol: v ?? 0 }))}
            </label>
            <label className="field">
              Date format
              <select value={profile.dateFormat} onChange={(e) => set({ dateFormat: e.target.value as ImportProfile['dateFormat'] })}>
                <option value="MDY">Month/Day/Year</option>
                <option value="DMY">Day/Month/Year</option>
                <option value="YMD">Year-Month-Day</option>
              </select>
            </label>
            <label className="field">
              Description column
              {colSelect(profile.descCol, (v) => set({ descCol: v ?? 0 }))}
            </label>
            <label className="field">
              Extra memo column <span className="hint">(optional)</span>
              {colSelect(profile.memoCol, (v) => set({ memoCol: v }), true)}
            </label>
          </div>
          <div className="row wrap" style={{ gap: 16, marginBottom: 14, alignItems: 'flex-end' }}>
            <label className="field">
              Amounts are in
              <div className="segmented">
                <button className={profile.amountMode === 'single' ? 'on' : ''} onClick={() => set({ amountMode: 'single', amountCol: profile.amountCol ?? 0 })}>One column</button>
                <button className={profile.amountMode === 'split' ? 'on' : ''} onClick={() => set({ amountMode: 'split', debitCol: profile.debitCol ?? 0, creditCol: profile.creditCol ?? 0 })}>Debit + Credit columns</button>
              </div>
            </label>
            {profile.amountMode === 'single' ? (
              <>
                <label className="field">
                  Amount column
                  {colSelect(profile.amountCol, (v) => set({ amountCol: v }))}
                </label>
                <label className="field">
                  Money going out shows as
                  <select value={profile.invert ? 'pos' : 'neg'} onChange={(e) => set({ invert: e.target.value === 'pos' })}>
                    <option value="neg">Negative numbers (−42.10)</option>
                    <option value="pos">Positive numbers (42.10)</option>
                  </select>
                </label>
              </>
            ) : (
              <>
                <label className="field">
                  Money out (debit) column
                  {colSelect(profile.debitCol, (v) => set({ debitCol: v }))}
                </label>
                <label className="field">
                  Money in (credit) column
                  {colSelect(profile.creditCol, (v) => set({ creditCol: v }))}
                </label>
              </>
            )}
            <label className="check" style={{ paddingBottom: 8 }}>
              <input type="checkbox" checked={profile.hasHeader} onChange={(e) => set({ hasHeader: e.target.checked })} />
              First row is a header
            </label>
          </div>

          <div className="grid cols-4" style={{ marginBottom: 14 }}>
            <div><div className="stat-label">Ready to import</div><div className="stat-value">{good.length}</div></div>
            <div><div className="stat-label">Date range</div><div style={{ fontWeight: 600, marginTop: 8 }}>{stats.from ? `${fmtDate(stats.from)} – ${fmtDate(stats.to)}` : '—'}</div></div>
            <div><div className="stat-label">Money in</div><div className="stat-value pos">{fmt(stats.inflow)}</div></div>
            <div><div className="stat-label">Money out</div><div className="stat-value neg">{fmt(stats.outflow)}</div></div>
          </div>
          {bad.length > 0 && (
            <div className="banner" style={{ marginBottom: 12 }}>
              {bad.length} row{bad.length > 1 ? 's' : ''} can't be read and will be skipped (first: line {bad[0].line} — {bad[0].error}). Check the column choices above.
            </div>
          )}

          <div className="table-wrap" style={{ border: '1px solid var(--border)', borderRadius: 10 }}>
            <table>
              <thead>
                <tr><th>Date</th><th>Description</th><th className="right">Amount</th></tr>
              </thead>
              <tbody>
                {mapped.slice(0, 12).map((r) => (
                  <tr key={r.line}>
                    <td className="nowrap">{r.date ? fmtDate(r.date) : <span className="neg">{r.error}</span>}</td>
                    <td className="ellipsis" style={{ maxWidth: 480 }}>{r.description}</td>
                    <td className="right"><Money cents={r.amount_cents} colored /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="row" style={{ marginTop: 14 }}>
            <span className="muted small">Showing the first {Math.min(12, mapped.length)} rows. Spending should be red, deposits and refunds green.</span>
            <span className="spacer" />
            <button className="primary" disabled={!accountId || !good.length || busy} onClick={doImport}>
              {busy ? 'Importing…' : !accountId ? 'Choose an account first' : `Import ${good.length} transactions`}
            </button>
          </div>
        </div>
      )}

      <div className="card flush">
        <div className="card-head">
          <h2>Import history</h2>
        </div>
        {history.data?.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>When</th><th>Account</th><th>File</th><th>Dates</th><th className="right">Imported</th><th className="right">Skipped</th><th /></tr>
              </thead>
              <tbody>
                {history.data.map((h) => (
                  <tr key={h.id}>
                    <td className="nowrap">{new Date(h.imported_at.replace(' ', 'T') + 'Z').toLocaleString()}</td>
                    <td>{h.account_name}</td>
                    <td className="ellipsis" style={{ maxWidth: 220 }}>{h.filename}</td>
                    <td className="nowrap muted">{h.first_date ? `${fmtDate(h.first_date)} – ${fmtDate(h.last_date)}` : '—'}</td>
                    <td className="right num"><Link to={`/transactions?import_id=${h.id}`}>{h.imported_count}</Link></td>
                    <td className="right num muted">{h.skipped_count}</td>
                    <td className="right">
                      <button className="small ghost danger" onClick={() => undo(h.id)} title="Undo this import"><Undo2 size={14} /> Undo</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty" style={{ padding: 20 }}>No imports yet.</div>
        )}
      </div>
    </div>
  );
}
