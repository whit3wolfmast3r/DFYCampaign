'use client';

import Link from 'next/link';
import { useMemo, useRef, useState, useTransition } from 'react';
import {
  parseGoogleAdsCsv,
  type ParsedGoogleAdsReport,
} from '@/lib/parsers/googleAdsCsv';
import {
  createClientAccount,
  importGoogleAdsCsv,
  type ImportCsvActionResult,
  type UploadAccountOption,
} from '@/app/upload/actions';

interface CsvUploaderProps {
  initialAccounts: UploadAccountOption[];
}

function formatMoney(val: number, decimals = 2): string {
  return `$${val.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

function digitsOnly(cid: string): string {
  return cid.replace(/\D/g, '');
}

export default function CsvUploader({ initialAccounts }: CsvUploaderProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [accounts, setAccounts] = useState<UploadAccountOption[]>(initialAccounts);
  const [selectedAccountId, setSelectedAccountId] = useState<string>(
    initialAccounts[0]?.id ?? ''
  );
  const [showAddClient, setShowAddClient] = useState(false);
  const [clientError, setClientError] = useState<string | null>(null);

  const [fileName, setFileName] = useState<string | null>(null);
  const [rawCsv, setRawCsv] = useState<string | null>(null);
  const [preview, setPreview] = useState<ParsedGoogleAdsReport | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [forceSingleAccount, setForceSingleAccount] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  const [result, setResult] = useState<ImportCsvActionResult | null>(null);

  const [isCreatingClient, startCreateClient] = useTransition();
  const [isImporting, startImport] = useTransition();

  const selectedAccount = useMemo(
    () => accounts.find((a) => a.id === selectedAccountId) ?? null,
    [accounts, selectedAccountId]
  );

  const mccMatchPreview = useMemo(() => {
    if (!preview?.isMccReport) return [];
    const byCid = new Map<string, UploadAccountOption>();
    const byName = new Map<string, UploadAccountOption>();

    for (const acc of accounts) {
      const d = digitsOnly(acc.customer_id);
      if (d.length >= 6) byCid.set(d, acc);
      byName.set(acc.name.trim().toLowerCase(), acc);
    }

    return preview.detectedAccounts.map((det) => {
      const d = digitsOnly(det.customerId);
      const match =
        (d.length >= 6 ? byCid.get(d) : undefined) ??
        byName.get(det.accountName.trim().toLowerCase());
      return {
        ...det,
        matchedAccount: match ?? null,
      };
    });
  }, [preview, accounts]);

  const mccAutoCreateCount = mccMatchPreview.filter((m) => !m.matchedAccount).length;
  const activeMccMode = Boolean(preview?.isMccReport && !forceSingleAccount);

  function loadFile(file: File) {
    setParseError(null);
    setResult(null);
    setForceSingleAccount(false);

    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result ?? '');
      try {
        const parsed = parseGoogleAdsCsv(text);
        setFileName(file.name);
        setRawCsv(text);
        setPreview(parsed);
      } catch (err) {
        setFileName(null);
        setRawCsv(null);
        setPreview(null);
        setParseError(err instanceof Error ? err.message : 'Unable to parse CSV file.');
      }
    };
    reader.onerror = () => {
      setParseError('Could not read file from disk.');
    };
    reader.readAsText(file);
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) loadFile(file);
  }

  function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) loadFile(file);
  }

  function handleAddClient(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setClientError(null);
    const formEl = e.currentTarget;
    const formData = new FormData(formEl);

    startCreateClient(async () => {
      const res = await createClientAccount(formData);
      if (!res.ok || !res.account) {
        setClientError(res.error ?? 'Could not create client account.');
        return;
      }
      const created = res.account;
      setAccounts((prev) =>
        [...prev, created].sort((a, b) => a.name.localeCompare(b.name))
      );
      setSelectedAccountId(created.id);
      setShowAddClient(false);
      formEl.reset();
    });
  }

  function handleRunImport() {
    if (!rawCsv || !fileName) return;
    setParseError(null);
    setResult(null);

    startImport(async () => {
      const res = await importGoogleAdsCsv({
        accountId: selectedAccountId || undefined,
        forceSingleAccount,
        fileName,
        rawCsv,
      });

      if (!res.ok) {
        setParseError(res.error ?? 'Import failed.');
        return;
      }

      if (res.createdAccounts && res.createdAccounts.length > 0) {
        setAccounts((prev) =>
          [...prev, ...res.createdAccounts!].sort((a, b) =>
            a.name.localeCompare(b.name)
          )
        );
      }

      setResult(res);
      setPreview(null);
      setRawCsv(null);
      setFileName(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    });
  }

  const totalResultStats = useMemo(() => {
    const list = result?.accountsProcessed ?? [];
    return {
      critical: list.reduce((s, a) => s + a.criticalCount, 0),
      warning: list.reduce((s, a) => s + a.warningCount, 0),
      opportunity: list.reduce((s, a) => s + a.opportunityCount, 0),
      impact: list.reduce((s, a) => s + a.estimatedImpact, 0),
      autoCreated: list.filter((a) => a.wasAutoCreated).length,
    };
  }, [result]);

  return (
    <div className="space-y-6">
      {/* Main Upload Card */}
      <div className="rounded-2xl border border-dfy-border bg-white p-6 shadow-sm space-y-6">
        {/* Step 1: Client Selection */}
        <div className="space-y-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <label className="text-xs font-semibold uppercase tracking-wide text-dfy-subtle">
              1. Select Client Account (Bypassed Automatically for MCC Multi-Account CSVs)
            </label>
            <button
              type="button"
              onClick={() => setShowAddClient((v) => !v)}
              className="cursor-pointer self-start rounded-lg border border-dfy-border bg-dfy-surface px-3 py-1.5 text-xs font-semibold text-dfy-navy transition hover:border-dfy-blue hover:text-dfy-blue sm:self-auto"
            >
              {showAddClient ? 'Cancel' : '+ Add Client Account'}
            </button>
          </div>

          <select
            value={selectedAccountId}
            onChange={(e) => setSelectedAccountId(e.target.value)}
            disabled={activeMccMode}
            className="w-full rounded-xl border border-dfy-border bg-dfy-surface px-4 py-2.5 text-sm font-medium text-dfy-navy outline-none transition focus:border-dfy-blue focus:bg-white disabled:opacity-50"
          >
            {accounts.length === 0 ? (
              <option value="">No clients yet — add one or drop an MCC CSV below</option>
            ) : (
              accounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.name} ({acc.customer_id})
                </option>
              ))
            )}
          </select>

          {selectedAccount && !activeMccMode && (
            <div className="flex flex-wrap gap-2 text-xs">
              <span className="rounded-full bg-dfy-tint px-3 py-1 font-medium text-dfy-navy">
                Budget: {formatMoney(selectedAccount.monthly_budget, 0)}/mo
              </span>
              <span className="rounded-full bg-dfy-tint px-3 py-1 font-medium text-dfy-navy">
                Target CPA: {formatMoney(selectedAccount.target_cpa, 0)}
              </span>
              <span className="rounded-full bg-dfy-tint px-3 py-1 font-medium text-dfy-navy">
                Target ROAS: {selectedAccount.target_roas}x
              </span>
            </div>
          )}

          {showAddClient && (
            <form
              onSubmit={handleAddClient}
              className="rounded-xl border border-dfy-border bg-dfy-surface p-4 space-y-3"
            >
              <p className="text-xs font-semibold uppercase tracking-wide text-dfy-navy">
                New Client Account
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <input
                  name="name"
                  required
                  placeholder="Client Name (e.g. Verlo Mattress Green Bay)"
                  className="rounded-lg border border-dfy-border bg-white px-3 py-2 text-sm text-dfy-navy outline-none focus:border-dfy-blue"
                />
                <input
                  name="customer_id"
                  required
                  placeholder="Customer ID (e.g. 778-029-3490)"
                  className="rounded-lg border border-dfy-border bg-white px-3 py-2 text-sm text-dfy-navy outline-none focus:border-dfy-blue"
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                <input
                  name="monthly_budget"
                  type="number"
                  step="1"
                  defaultValue="3000"
                  placeholder="Monthly Budget ($)"
                  className="rounded-lg border border-dfy-border bg-white px-3 py-2 text-sm text-dfy-navy outline-none focus:border-dfy-blue"
                />
                <input
                  name="target_cpa"
                  type="number"
                  step="0.5"
                  defaultValue="75"
                  placeholder="Target CPA ($)"
                  className="rounded-lg border border-dfy-border bg-white px-3 py-2 text-sm text-dfy-navy outline-none focus:border-dfy-blue"
                />
                <input
                  name="target_roas"
                  type="number"
                  step="0.1"
                  defaultValue="3.0"
                  placeholder="Target ROAS (x)"
                  className="rounded-lg border border-dfy-border bg-white px-3 py-2 text-sm text-dfy-navy outline-none focus:border-dfy-blue"
                />
                <button
                  type="submit"
                  disabled={isCreatingClient}
                  className="cursor-pointer rounded-lg bg-dfy-blue px-4 py-2 text-xs font-semibold text-white transition hover:bg-dfy-blue-hover disabled:opacity-50"
                >
                  {isCreatingClient ? 'Saving...' : 'Save Client'}
                </button>
              </div>
              {clientError && <p className="text-xs font-medium text-red-600">{clientError}</p>}
            </form>
          )}
        </div>

        {/* Step 2: Dropzone */}
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-dfy-subtle">
            2. Upload Google Ads CSV (Single Account or MCC Manager Export)
          </p>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            className={`cursor-pointer rounded-2xl border-2 border-dashed p-10 text-center transition ${
              isDragging
                ? 'border-dfy-blue bg-dfy-tint'
                : 'border-dfy-border bg-dfy-surface/50 hover:border-dfy-blue/60 hover:bg-dfy-tint/40'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.tsv,.txt"
              onChange={handleFileChange}
              className="hidden"
            />
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-dfy-navy text-xs font-bold text-white">
              CSV
            </div>
            <p className="mt-3 text-sm font-semibold text-dfy-navy">
              Drag &amp; drop a Google Ads CSV here, or click to browse
            </p>
            <p className="mt-1 text-xs text-dfy-muted">
              Auto-detects Campaigns, Search Terms, and Keywords &amp; Quality Score, strips Total rows, and auto-splits MCC exports containing Account Name / Customer ID.
            </p>
          </div>

          {parseError && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700">
              {parseError}
            </div>
          )}
        </div>

        {/* Step 3: Live Preview */}
        {preview && fileName && (
          <div className="rounded-2xl border border-blue-200 bg-dfy-surface p-5 space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-dfy-navy px-2.5 py-0.5 text-[11px] font-semibold uppercase text-white">
                    {preview.reportType === 'campaigns'
                      ? 'Campaigns Report'
                      : preview.reportType === 'search_terms'
                        ? 'Search Terms Report'
                        : 'Keywords & Quality Score'}
                  </span>
                  {preview.isMccReport && (
                    <span className="rounded-full bg-dfy-blue px-2.5 py-0.5 text-[11px] font-semibold uppercase text-white">
                      MCC Bulk · {preview.detectedAccounts.length}{' '}
                      {preview.detectedAccounts.length === 1 ? 'Account' : 'Accounts'}
                    </span>
                  )}
                  <span className="text-xs font-semibold text-dfy-navy">{fileName}</span>
                </div>
                <p className="text-xs text-dfy-muted">
                  {preview.rowCount.toLocaleString()} rows ready ·{' '}
                  {formatMoney(preview.totals.cost)} total spend ·{' '}
                  {preview.totals.conversions.toLocaleString()} conv.
                  {preview.dateRangeLabel ? ` · ${preview.dateRangeLabel}` : ''}
                </p>
              </div>

              <button
                type="button"
                disabled={isImporting || (!activeMccMode && !selectedAccountId)}
                onClick={handleRunImport}
                className="cursor-pointer rounded-xl bg-dfy-blue px-5 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-dfy-blue-hover disabled:opacity-50"
              >
                {isImporting
                  ? 'Importing & Auditing...'
                  : activeMccMode
                    ? `Import All ${preview.detectedAccounts.length} Accounts & Run Audit`
                    : 'Import CSV & Run Audit'}
              </button>
            </div>

            {/* MCC Account Routing Table */}
            {preview.isMccReport && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-dfy-navy">
                    MCC Auto-Routing Preview
                    {mccAutoCreateCount > 0 && !forceSingleAccount && (
                      <span className="ml-2 font-normal text-dfy-blue">
                        ({mccAutoCreateCount} new{' '}
                        {mccAutoCreateCount === 1 ? 'client' : 'clients'} will be auto-created)
                      </span>
                    )}
                  </p>
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-dfy-muted">
                    <input
                      type="checkbox"
                      checked={forceSingleAccount}
                      onChange={(e) => setForceSingleAccount(e.target.checked)}
                      className="accent-dfy-blue"
                    />
                    Override MCC split &amp; force into selected single client
                  </label>
                </div>

                {!forceSingleAccount && (
                  <div className="overflow-x-auto rounded-xl border border-dfy-border bg-white">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-dfy-border bg-dfy-tint text-[11px] font-semibold uppercase text-dfy-subtle">
                          <th className="px-4 py-2.5">Detected Client</th>
                          <th className="px-3 py-2.5">Customer ID</th>
                          <th className="px-3 py-2.5">Match Status</th>
                          <th className="px-3 py-2.5 text-right">Rows</th>
                          <th className="px-4 py-2.5 text-right">Spend</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-dfy-border/70">
                        {mccMatchPreview.map((item) => (
                          <tr key={item.key}>
                            <td className="px-4 py-2.5 font-semibold text-dfy-navy">
                              {item.matchedAccount?.name ?? item.accountName}
                            </td>
                            <td className="px-3 py-2.5 text-dfy-muted">
                              {item.customerId || item.matchedAccount?.customer_id || '—'}
                            </td>
                            <td className="px-3 py-2.5">
                              {item.matchedAccount ? (
                                <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
                                  Matched Existing
                                </span>
                              ) : (
                                <span className="rounded-full bg-blue-100 px-2.5 py-0.5 text-[11px] font-semibold text-dfy-blue">
                                  Will Auto-Create
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-right text-dfy-muted">
                              {item.rowCount.toLocaleString()}
                            </td>
                            <td className="px-4 py-2.5 text-right font-semibold text-dfy-navy">
                              {formatMoney(item.totalCost)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Import Complete Summary */}
      {result?.ok && result.accountsProcessed && (
        <div className="rounded-2xl border border-dfy-border bg-white p-6 shadow-sm space-y-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="flex items-center gap-2 text-base font-bold text-dfy-navy">
                <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
                {result.isMccBulk
                  ? `MCC Bulk Import Complete — ${result.accountsProcessed.length} ${
                      result.accountsProcessed.length === 1 ? 'Client' : 'Clients'
                    } Updated`
                  : `Import Complete — ${result.accountsProcessed[0]?.accountName ?? 'Client'}`}
              </h2>
              <p className="mt-1 text-xs text-dfy-muted">
                Saved {result.totalRows?.toLocaleString()}{' '}
                {result.reportType === 'campaigns'
                  ? 'campaign'
                  : result.reportType === 'search_terms'
                    ? 'search term'
                    : 'keyword'}{' '}
                rows from{' '}
                <strong className="text-dfy-navy">{result.fileName}</strong>
                {totalResultStats.autoCreated > 0
                  ? ` · Auto-created ${totalResultStats.autoCreated} new client ${
                      totalResultStats.autoCreated === 1 ? 'account' : 'accounts'
                    }`
                  : ''}
                .
              </p>
            </div>

            <Link
              href="/dashboard"
              className="inline-flex items-center justify-center rounded-xl bg-dfy-navy px-4 py-2 text-xs font-semibold text-white transition hover:bg-dfy-blue"
            >
              View Portfolio Dashboard →
            </Link>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-red-200 bg-red-50/70 p-4">
              <p className="text-[11px] font-semibold uppercase text-red-700">Critical Leaks</p>
              <p className="mt-1 text-xl font-bold text-red-700">{totalResultStats.critical}</p>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4">
              <p className="text-[11px] font-semibold uppercase text-amber-800">Warnings</p>
              <p className="mt-1 text-xl font-bold text-amber-800">{totalResultStats.warning}</p>
            </div>
            <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-4">
              <p className="text-[11px] font-semibold uppercase text-dfy-blue">Opportunities</p>
              <p className="mt-1 text-xl font-bold text-dfy-blue">{totalResultStats.opportunity}</p>
            </div>
            <div className="rounded-xl border border-dfy-border bg-dfy-surface p-4">
              <p className="text-[11px] font-semibold uppercase text-dfy-subtle">
                Est. Monthly Impact
              </p>
              <p className="mt-1 text-xl font-bold text-dfy-navy">
                {formatMoney(totalResultStats.impact)}
              </p>
            </div>
          </div>

          {/* Per-Account Breakdown */}
          <div className="overflow-x-auto rounded-xl border border-dfy-border">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-dfy-border bg-dfy-tint text-[11px] font-semibold uppercase text-dfy-subtle">
                  <th className="px-4 py-2.5">Client Account</th>
                  <th className="px-3 py-2.5 text-right">Rows</th>
                  <th className="px-3 py-2.5 text-right">Spend</th>
                  <th className="px-3 py-2.5">Alerts Flagged</th>
                  <th className="px-3 py-2.5 text-right">Est. Impact</th>
                  <th className="px-4 py-2.5 text-right">Workspace</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-dfy-border/70">
                {result.accountsProcessed.map((acc) => (
                  <tr key={acc.accountId} className="hover:bg-dfy-surface/60">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-dfy-navy">{acc.accountName}</span>
                        {acc.wasAutoCreated && (
                          <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-semibold text-dfy-blue">
                            NEW
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-dfy-subtle">{acc.customerId}</p>
                    </td>
                    <td className="px-3 py-3 text-right text-dfy-muted">
                      {acc.rowCount.toLocaleString()}
                    </td>
                    <td className="px-3 py-3 text-right font-semibold text-dfy-navy">
                      {formatMoney(acc.totalCost)}
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex flex-wrap gap-1">
                        {acc.criticalCount > 0 && (
                          <span className="rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-semibold text-red-700">
                            {acc.criticalCount} Crit
                          </span>
                        )}
                        {acc.warningCount > 0 && (
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                            {acc.warningCount} Warn
                          </span>
                        )}
                        {acc.opportunityCount > 0 && (
                          <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-semibold text-dfy-blue">
                            {acc.opportunityCount} Win
                          </span>
                        )}
                        {acc.criticalCount + acc.warningCount + acc.opportunityCount === 0 && (
                          <span className="text-dfy-subtle">All clear</span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-right font-semibold text-dfy-navy">
                      {formatMoney(acc.estimatedImpact)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Link
                        href={`/dashboard/${acc.accountId}`}
                        className="font-semibold text-dfy-blue hover:text-dfy-navy"
                      >
                        Open Audit →
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}