'use client';

import { useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import {
  parseGoogleAdsCsv,
  type ParsedGoogleAdsReport,
} from '@/lib/parsers/googleAdsCsv';
import {
  createClientAccount,
  importGoogleAdsCsv,
  type ImportActionResult,
} from '@/app/upload/actions';

export interface AccountOption {
  id: string;
  name: string;
  customer_id: string;
  monthly_budget: number;
  target_cpa: number;
  target_roas: number | null;
}

function formatCurrency(val: number): string {
  return `$${val.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export default function CsvUploader({
  initialAccounts,
}: {
  initialAccounts: AccountOption[];
}) {
  const [accounts, setAccounts] = useState<AccountOption[]>(initialAccounts);
  const [selectedAccountId, setSelectedAccountId] = useState<string>(
    initialAccounts[0]?.id ?? ''
  );

  // Quick-add client account state
  const [showNewClient, setShowNewClient] = useState(false);
  const [clientError, setClientError] = useState<string | null>(null);
  const [isCreatingClient, startCreateClient] = useTransition();

  // CSV file + live preview state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ParsedGoogleAdsReport | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  // Server import state
  const [isImporting, startImport] = useTransition();
  const [importResult, setImportResult] = useState<ImportActionResult | null>(null);

  const selectedAccount = accounts.find((a) => a.id === selectedAccountId);

  async function handleFileSelection(file: File | null) {
    setImportResult(null);
    setParseError(null);
    setPreview(null);
    setSelectedFile(file);

    if (!file) return;

    try {
      const text = await file.text();
      const parsed = parseGoogleAdsCsv(text);
      setPreview(parsed);
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Could not read CSV file.');
    }
  }

  function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDragging(false);
    const droppedFile = e.dataTransfer.files?.[0] ?? null;
    if (droppedFile) {
      void handleFileSelection(droppedFile);
    }
  }

  function handleCreateClient(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setClientError(null);
    const form = e.currentTarget;
    const formData = new FormData(form);

    startCreateClient(async () => {
      const res = await createClientAccount(formData);
      if (!res.ok || !res.account) {
        setClientError(res.error ?? 'Failed to add client.');
        return;
      }

      setAccounts((prev) =>
        [...prev, res.account!].sort((a, b) => a.name.localeCompare(b.name))
      );
      setSelectedAccountId(res.account.id);
      setShowNewClient(false);
      form.reset();
    });
  }

  function handleImportSubmit() {
    if (!selectedFile || !selectedAccountId) return;

    const formData = new FormData();
    formData.set('accountId', selectedAccountId);
    formData.set('file', selectedFile);

    startImport(async () => {
      const res = await importGoogleAdsCsv(formData);
      setImportResult(res);
      if (res.ok) {
        setSelectedFile(null);
        setPreview(null);
        if (fileInputRef.current) fileInputRef.current.value = '';
      }
    });
  }

  return (
    <div className="space-y-6">
      {/* Main Upload Card */}
      <div className="rounded-2xl border border-dfy-border bg-white p-6 shadow-sm">
        {/* Step 1: Client Account Picker */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="flex-1">
            <label
              htmlFor="account-select"
              className="block text-xs font-semibold uppercase tracking-wide text-dfy-subtle"
            >
              1. Select Client Account
            </label>
            <select
              id="account-select"
              value={selectedAccountId}
              onChange={(e) => setSelectedAccountId(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-dfy-border bg-dfy-surface px-4 py-2.5 text-sm font-medium text-dfy-navy outline-none transition focus:border-dfy-blue focus:bg-white"
            >
              {accounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.name} ({acc.customer_id}) — Budget: ${Number(acc.monthly_budget).toLocaleString()} \vert{} Target CPA:$
                  {Number(acc.target_cpa).toLocaleString()}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={() => {
              setShowNewClient((v) => !v);
              setClientError(null);
            }}
            className="cursor-pointer rounded-xl border border-dfy-border bg-dfy-tint px-4 py-2.5 text-xs font-semibold text-dfy-navy transition hover:border-dfy-blue hover:text-dfy-blue"
          >
            {showNewClient ? 'Cancel' : '+ Add Client Account'}
          </button>
        </div>

        {/* Inline Quick-Add Client Form */}
        {showNewClient && (
          <form
            onSubmit={handleCreateClient}
            className="mt-4 rounded-xl border border-dfy-border bg-dfy-surface p-4"
          >
            <p className="text-xs font-semibold uppercase tracking-wide text-dfy-navy">
              New Client Account
            </p>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-5">
              <input
                name="name"
                required
                placeholder="Client Name (e.g. Verlo Green Bay)"
                className="sm:col-span-2 rounded-lg border border-dfy-border bg-white px-3 py-2 text-sm text-dfy-navy outline-none focus:border-dfy-blue"
              />
              <input
                name="customer_id"
                required
                placeholder="CID (e.g. 718-646-7407)"
                className="rounded-lg border border-dfy-border bg-white px-3 py-2 text-sm text-dfy-navy outline-none focus:border-dfy-blue"
              />
              <input
                name="monthly_budget"
                type="number"
                step="1"
                min="0"
                defaultValue="3000"
                placeholder="Monthly Budget ($)"
                className="rounded-lg border border-dfy-border bg-white px-3 py-2 text-sm text-dfy-navy outline-none focus:border-dfy-blue"
              />
              <input
                name="target_cpa"
                type="number"
                step="0.5"
                min="1"
                defaultValue="75"
                placeholder="Target CPA ($)"
                className="rounded-lg border border-dfy-border bg-white px-3 py-2 text-sm text-dfy-navy outline-none focus:border-dfy-blue"
              />
            </div>

            {clientError && (
              <p className="mt-2 text-xs font-medium text-red-600">{clientError}</p>
            )}

            <div className="mt-3 flex justify-end">
              <button
                type="submit"
                disabled={isCreatingClient}
                className="cursor-pointer rounded-lg bg-dfy-blue px-4 py-2 text-xs font-semibold text-white transition hover:bg-dfy-blue-hover disabled:opacity-50"
              >
                {isCreatingClient ? 'Saving Client...' : 'Save Client Account'}
              </button>
            </div>
          </form>
        )}

        {/* Active Account Benchmarks Strip */}
        {selectedAccount && (
          <div className="mt-4 flex flex-wrap gap-3 text-xs text-dfy-muted">
            <span className="rounded-full bg-dfy-tint px-3 py-1 font-medium text-dfy-navy">
              Budget: ${Number(selectedAccount.monthly_budget).toLocaleString()}/mo
            </span>
            <span className="rounded-full bg-dfy-tint px-3 py-1 font-medium text-dfy-navy">
              Target CPA: ${Number(selectedAccount.target_cpa).toLocaleString()}
            </span>
            <span className="rounded-full bg-dfy-tint px-3 py-1 font-medium text-dfy-navy">
              Target ROAS: {selectedAccount.target_roas ?? 3}x
            </span>
          </div>
        )}

        {/* Step 2: Drag-and-Drop CSV Zone */}
        <div className="mt-6">
          <label className="block text-xs font-semibold uppercase tracking-wide text-dfy-subtle">
            2. Upload Google Ads CSV (Campaigns or Search Terms Report)
          </label>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            className={`mt-2 flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-10 text-center transition ${
              isDragging
                ? 'border-dfy-blue bg-dfy-tint'
                : 'border-dfy-border bg-dfy-surface hover:border-dfy-blue/60 hover:bg-dfy-tint/60'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.tsv,.txt"
              onChange={(e) => void handleFileSelection(e.target.files?.[0] ?? null)}
              className="hidden"
            />
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-dfy-navy text-sm font-bold text-dfy-sky">
              CSV
            </div>
            <p className="mt-3 text-sm font-semibold text-dfy-navy">
              {selectedFile
                ? selectedFile.name
                : 'Drag & drop a Google Ads CSV here, or click to browse'}
            </p>
            <p className="mt-1 text-xs text-dfy-muted">
              Auto-detects Campaign vs. Search Terms exports, strips Google&apos;s header metadata &amp; Total rows.
            </p>
          </div>
        </div>

        {/* Parse Error Banner */}
        {parseError && (
          <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            <strong className="font-semibold">CSV Parse Error:</strong> {parseError}
          </div>
        )}

        {/* Pre-Import Live Preview */}
        {preview && selectedFile && (
          <div className="mt-5 rounded-2xl border border-dfy-border bg-dfy-surface p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="rounded-full bg-dfy-navy px-3 py-1 text-xs font-semibold uppercase tracking-wide text-dfy-sky">
                  {preview.reportType === 'campaigns' ? 'Campaigns Report' : 'Search Terms Report'}
                </span>
                {preview.dateRangeLabel && (
                  <span className="text-xs font-medium text-dfy-muted">
                    {preview.dateRangeLabel}
                  </span>
                )}
              </div>
              <span className="text-xs text-dfy-subtle">
                {preview.rowCount.toLocaleString()} rows ready
                {preview.skippedSummaryRows > 0
                  ? ` (${preview.skippedSummaryRows} Total rows stripped)`
                  : ''}
              </span>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl border border-dfy-border bg-white p-3">
                <p className="text-[11px] font-medium uppercase text-dfy-subtle">Total Spend</p>
                <p className="mt-1 text-lg font-semibold text-dfy-navy">
                  {formatCurrency(preview.totals.cost)}
                </p>
              </div>
              <div className="rounded-xl border border-dfy-border bg-white p-3">
                <p className="text-[11px] font-medium uppercase text-dfy-subtle">Clicks</p>
                <p className="mt-1 text-lg font-semibold text-dfy-navy">
                  {preview.totals.clicks.toLocaleString()}
                </p>
              </div>
              <div className="rounded-xl border border-dfy-border bg-white p-3">
                <p className="text-[11px] font-medium uppercase text-dfy-subtle">Conversions</p>
                <p className="mt-1 text-lg font-semibold text-dfy-navy">
                  {preview.totals.conversions.toLocaleString()}
                </p>
              </div>
              <div className="rounded-xl border border-dfy-border bg-white p-3">
                <p className="text-[11px] font-medium uppercase text-dfy-subtle">Blended CPA</p>
                <p className="mt-1 text-lg font-semibold text-dfy-navy">
                  {preview.totals.conversions > 0
                    ? formatCurrency(preview.totals.cost / preview.totals.conversions)
                    : '—'}
                </p>
              </div>
            </div>

            <div className="mt-5 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => {
                  setSelectedFile(null);
                  setPreview(null);
                  if (fileInputRef.current) fileInputRef.current.value = '';
                }}
                className="cursor-pointer rounded-xl border border-dfy-border bg-white px-4 py-2.5 text-sm font-medium text-dfy-muted transition hover:text-dfy-navy"
              >
                Clear
              </button>
              <button
                type="button"
                disabled={isImporting || !selectedAccountId}
                onClick={handleImportSubmit}
                className="cursor-pointer rounded-xl bg-dfy-blue px-6 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-dfy-blue-hover disabled:opacity-50"
              >
                {isImporting ? 'Importing & Running Audit...' : 'Import CSV & Run Audit'}
              </button>
            </div>
          </div>
        )}

        {/* Server Action Error */}
        {importResult && !importResult.ok && (
          <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            <strong className="font-semibold">Import Failed:</strong> {importResult.error}
          </div>
        )}
      </div>

      {/* Instant Post-Import Audit Results */}
      {importResult?.ok && importResult.summary && (
        <div className="rounded-2xl border border-dfy-border bg-white p-6 shadow-sm">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="flex items-center gap-2">
                <span className="inline-block h-2.5 w-2.5 rounded-full bg-dfy-green" />
                <h2 className="text-lg font-semibold text-dfy-navy">
                  Import Complete — {importResult.summary.accountName}
                </h2>
              </div>
              <p className="mt-1 text-xs text-dfy-muted">
                Saved {importResult.summary.rowCount.toLocaleString()}{' '}
                {importResult.summary.reportType === 'campaigns' ? 'campaign' : 'search term'} rows
                from <strong>{importResult.summary.fileName}</strong> and flagged{' '}
                <strong>{importResult.summary.findingsCount}</strong> optimization items.
              </p>
            </div>

            <Link
              href="/dashboard"
              className="inline-flex items-center justify-center rounded-xl bg-dfy-navy px-4 py-2 text-xs font-semibold text-white transition hover:bg-dfy-navy-mid"
            >
              View Portfolio Dashboard →
            </Link>
          </div>

          {/* Audit Severity Roll-Up */}
          <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-red-200 bg-red-50/70 p-3.5">
              <p className="text-[11px] font-semibold uppercase text-red-700">Critical Leaks</p>
              <p className="mt-1 text-2xl font-bold text-red-800">
                {importResult.summary.criticalCount}
              </p>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5">
              <p className="text-[11px] font-semibold uppercase text-amber-800">Warnings</p>
              <p className="mt-1 text-2xl font-bold text-amber-900">
                {importResult.summary.warningCount}
              </p>
            </div>
            <div className="rounded-xl border border-blue-200 bg-dfy-tint p-3.5">
              <p className="text-[11px] font-semibold uppercase text-dfy-blue">Opportunities</p>
              <p className="mt-1 text-2xl font-bold text-dfy-navy">
                {importResult.summary.opportunityCount}
              </p>
            </div>
            <div className="rounded-xl border border-dfy-border bg-dfy-surface p-3.5">
              <p className="text-[11px] font-semibold uppercase text-dfy-subtle">
                Est. Monthly Impact
              </p>
              <p className="mt-1 text-2xl font-bold text-dfy-navy">
                {formatCurrency(importResult.summary.estimatedImpact)}
              </p>
            </div>
          </div>

          {/* Top Priority Audit Findings */}
          {importResult.summary.topFindings.length > 0 ? (
            <div className="mt-6 space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-dfy-subtle">
                Top Priority Improvement Areas Detected
              </h3>
              {importResult.summary.topFindings.map((finding, idx) => (
                <div
                  key={`${finding.entityName}-${idx}`}
                  className="rounded-xl border border-dfy-border bg-dfy-surface p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase ${
                          finding.severity === 'critical'
                            ? 'bg-red-100 text-red-700'
                            : finding.severity === 'warning'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-blue-100 text-dfy-blue'
                        }`}
                      >
                        {finding.severity}
                      </span>
                      <span className="text-sm font-semibold text-dfy-navy">
                        {finding.title}
                      </span>
                    </div>
                    <span className="rounded-lg bg-white px-2.5 py-1 text-xs font-semibold text-dfy-navy border border-dfy-border">
                      {finding.metricValue}
                    </span>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-dfy-muted">
                    {finding.description}
                  </p>
                  <p className="mt-2 text-xs font-medium text-dfy-navy">
                    <span className="text-dfy-blue">Recommended Action:</span>{' '}
                    {finding.recommendedAction}
                  </p>
                </div>
              ))}
            </div>
          ) : (
            <div className="mt-5 rounded-xl border border-green-200 bg-green-50 p-4 text-sm text-green-800">
              No critical leaks or threshold violations were detected in this report.
            </div>
          )}
        </div>
      )}
    </div>
  );
}