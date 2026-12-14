'use client';

import { useEffect, useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  rerunAccountAudit,
  updateAccountBenchmarks,
  updateFindingStatus,
} from '@/app/dashboard/[accountId]/actions';

export interface AuditFindingItem {
  id: string;
  severity: 'critical' | 'warning' | 'opportunity';
  category: string;
  title: string;
  description: string;
  recommended_action: string;
  entity_name: string;
  estimated_monthly_impact: number;
  metric_value: string | null;
  status: 'open' | 'resolved' | 'dismissed';
  created_at: string;
}

export interface CampaignMetricItem {
  id: string;
  campaign_name: string;
  campaign_status: string;
  campaign_type: string;
  impressions: number;
  clicks: number;
  ctr: number;
  avg_cpc: number;
  cost: number;
  conversions: number;
  cost_per_conversion: number | null;
  conversion_rate: number;
  conversion_value: number;
  roas: number | null;
  search_impr_share: number | null;
  search_lost_is_budget: number | null;
  search_lost_is_rank: number | null;
}

export interface SearchTermMetricItem {
  id: string;
  search_term: string;
  match_type: string;
  added_excluded: string;
  campaign_name: string;
  ad_group_name: string;
  impressions: number;
  clicks: number;
  ctr: number;
  avg_cpc: number;
  cost: number;
  conversions: number;
  cost_per_conversion: number | null;
  conversion_rate: number;
  conversion_value: number;
}

export interface ImportHistoryItem {
  id: string;
  report_type: 'campaigns' | 'search_terms';
  file_name: string;
  date_range_label: string | null;
  row_count: number;
  total_cost: number;
  total_conversions: number;
  findings_count: number;
  created_at: string;
}

interface ClientAuditWorkspaceProps {
  accountId: string;
  accountName: string;
  monthlyBudget: number;
  targetCpa: number;
  targetRoas: number;
  initialFindings: AuditFindingItem[];
  campaigns: CampaignMetricItem[];
  searchTerms: SearchTermMetricItem[];
  imports: ImportHistoryItem[];
}

interface NgramSummary {
  token: string;
  queryCount: number;
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  campaigns: string[];
  sampleQueries: string[];
}

type ActiveTab = 'findings' | 'campaigns' | 'search_terms' | 'history';
type TermFilter = 'wasted' | 'ngrams' | 'winners' | 'high_cpa' | 'all';

const NGRAM_STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'how',
  'i', 'in', 'is', 'it', 'me', 'my', 'near', 'of', 'on', 'or', 'that',
  'the', 'this', 'to', 'vs', 'what', 'where', 'who', 'with', 'you',
]);

function formatMoney(val: number, decimals = 2): string {
  return `$${val.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function formatCategory(cat: string): string {
  return cat
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function hasValidAdGroup(adGroupName: string): boolean {
  const cleaned = adGroupName.trim().toLowerCase();
  return cleaned.length > 0 && cleaned !== 'unknown ad group' && cleaned !== '--';
}

export default function ClientAuditWorkspace({
  accountId,
  accountName,
  monthlyBudget,
  targetCpa,
  targetRoas,
  initialFindings,
  campaigns,
  searchTerms,
  imports,
}: ClientAuditWorkspaceProps) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<ActiveTab>('findings');
  const [findings, setFindings] = useState<AuditFindingItem[]>(initialFindings);
  const [statusFilter, setStatusFilter] = useState<'open' | 'resolved' | 'dismissed'>('open');
  const [severityFilter, setSeverityFilter] = useState<
    'all' | 'critical' | 'warning' | 'opportunity'
  >('all');
  const [pendingFindingId, setPendingFindingId] = useState<string | null>(null);

  // Sync local state whenever Server Component refreshes after Re-run Audit
  useEffect(() => {
    setFindings(initialFindings);
  }, [initialFindings]);

  const anyMissingAdGroup = useMemo(
    () => searchTerms.some((t) => !hasValidAdGroup(t.ad_group_name)),
    [searchTerms]
  );

  // Search terms & N-gram miner state
  const [termFilter, setTermFilter] = useState<TermFilter>('wasted');
  const [termQuery, setTermQuery] = useState('');
  const [selectedTermIds, setSelectedTermIds] = useState<Set<string>>(new Set());
  const [selectedNgrams, setSelectedNgrams] = useState<Set<string>>(new Set());
  const [negMatchLevel, setNegMatchLevel] = useState<'Negative Exact' | 'Negative Phrase'>(
    'Negative Exact'
  );
  const [negScope, setNegScope] = useState<'campaign' | 'ad_group'>(
    anyMissingAdGroup ? 'campaign' : 'ad_group'
  );
  const [copyNotice, setCopyNotice] = useState<string | null>(null);

  // Benchmarks & Re-run Audit state
  const [showBenchmarks, setShowBenchmarks] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [isSavingBenchmarks, startSaveBenchmarks] = useTransition();
  const [isRerunningAudit, startRerunAudit] = useTransition();

  const openCount = findings.filter((f) => f.status === 'open').length;

  const filteredFindings = useMemo(() => {
    const rank = { critical: 0, warning: 1, opportunity: 2 };
    return findings
      .filter((f) => f.status === statusFilter)
      .filter((f) => severityFilter === 'all' || f.severity === severityFilter)
      .sort((a, b) => {
        if (rank[a.severity] !== rank[b.severity]) return rank[a.severity] - rank[b.severity];
        return b.estimated_monthly_impact - a.estimated_monthly_impact;
      });
  }, [findings, statusFilter, severityFilter]);

  const sortedCampaigns = useMemo(
    () => [...campaigns].sort((a, b) => b.cost - a.cost),
    [campaigns]
  );

  const filteredSearchTerms = useMemo(() => {
    const q = termQuery.trim().toLowerCase();
    return searchTerms
      .filter((t) => {
        if (
          q &&
          !t.search_term.toLowerCase().includes(q) &&
          !t.campaign_name.toLowerCase().includes(q)
        ) {
          return false;
        }
        if (termFilter === 'wasted') return t.conversions === 0 && t.cost > 0;
        if (termFilter === 'winners') {
          return (
            t.conversions >= 1 &&
            !t.added_excluded.toLowerCase().includes('added') &&
            (t.cost_per_conversion === null || t.cost_per_conversion <= targetCpa * 1.15)
          );
        }
        if (termFilter === 'high_cpa') {
          return (
            t.conversions > 0 &&
            t.cost_per_conversion !== null &&
            t.cost_per_conversion > targetCpa * 1.25
          );
        }
        return true;
      })
      .sort((a, b) => b.cost - a.cost);
  }, [searchTerms, termFilter, termQuery, targetCpa]);

  // 1-Gram Waste Aggregator across all non-excluded search terms
  const ngramRows = useMemo<NgramSummary[]>(() => {
    const map = new Map<
      string,
      {
        impressions: number;
        clicks: number;
        cost: number;
        conversions: number;
        queries: Set<string>;
        campaigns: Set<string>;
      }
    >();

    for (const t of searchTerms) {
      if (t.added_excluded.toLowerCase().includes('excluded')) continue;
      const tokens = Array.from(
        new Set(
          t.search_term
            .toLowerCase()
            .replace(/[^a-z0-9\s]/g, ' ')
            .split(/\s+/)
            .filter((w) => w.length >= 3 && !NGRAM_STOPWORDS.has(w))
        )
      );

      for (const token of tokens) {
        const cur = map.get(token) ?? {
          impressions: 0,
          clicks: 0,
          cost: 0,
          conversions: 0,
          queries: new Set<string>(),
          campaigns: new Set<string>(),
        };
        cur.impressions += t.impressions;
        cur.clicks += t.clicks;
        cur.cost = Number((cur.cost + t.cost).toFixed(2));
        cur.conversions = Number((cur.conversions + t.conversions).toFixed(2));
        cur.queries.add(t.search_term);
        if (t.campaign_name) cur.campaigns.add(t.campaign_name);
        map.set(token, cur);
      }
    }

    const q = termQuery.trim().toLowerCase();
    return Array.from(map.entries())
      .map(([token, v]) => ({
        token,
        queryCount: v.queries.size,
        impressions: v.impressions,
        clicks: v.clicks,
        cost: v.cost,
        conversions: v.conversions,
        campaigns: Array.from(v.campaigns),
        sampleQueries: Array.from(v.queries).slice(0, 4),
      }))
      .filter((row) => row.queryCount >= 2 && (!q || row.token.includes(q)))
      .sort((a, b) => {
        if (b.cost !== a.cost) return b.cost - a.cost;
        return b.queryCount - a.queryCount;
      });
  }, [searchTerms, termQuery]);

  function handleRerunAudit() {
    setActionNotice(null);
    startRerunAudit(async () => {
      const res = await rerunAccountAudit(accountId);
      if (!res.ok) {
        setActionNotice(`Audit error: ${res.error ?? 'Unknown error'}`);
        return;
      }
      setActionNotice(
        `Audit refreshed — ${res.findingsCount ?? 0} open optimization alerts generated from your latest imports.`
      );
      router.refresh();
    });
  }

  async function handleStatusChange(
    findingId: string,
    nextStatus: 'open' | 'resolved' | 'dismissed'
  ) {
    setPendingFindingId(findingId);
    const prev = findings;
    setFindings((list) =>
      list.map((f) => (f.id === findingId ? { ...f, status: nextStatus } : f))
    );

    const res = await updateFindingStatus(findingId, accountId, nextStatus);
    if (!res.ok) {
      setFindings(prev);
    }
    setPendingFindingId(null);
  }

  function toggleTermSelection(id: string) {
    setSelectedTermIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectAllVisible() {
    const visibleIds = filteredSearchTerms.map((t) => t.id);
    const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedTermIds.has(id));
    setSelectedTermIds((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        visibleIds.forEach((id) => next.delete(id));
      } else {
        visibleIds.forEach((id) => next.add(id));
      }
      return next;
    });
  }

  function toggleNgramSelection(token: string) {
    setSelectedNgrams((prev) => {
      const next = new Set(prev);
      if (next.has(token)) next.delete(token);
      else next.add(token);
      return next;
    });
  }

  function downloadCsvFile(filename: string, lines: string[]) {
    const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleDownloadNegativeCsv() {
    const slug = accountName.toLowerCase().replace(/[^a-z0-9]+/g, '-');

    if (termFilter === 'ngrams') {
      const chosen = ngramRows.filter((n) => selectedNgrams.has(n.token));
      if (chosen.length === 0) return;

      const criterion =
        negMatchLevel === 'Negative Exact' ? 'Campaign Negative Exact' : 'Campaign Negative Phrase';
      const lines = ['Campaign,Keyword,Criterion Type'];
      const dedupe = new Set<string>();

      for (const row of chosen) {
        for (const camp of row.campaigns) {
          const key = `${camp}||${row.token}`;
          if (dedupe.has(key)) continue;
          dedupe.add(key);
          lines.push(
            [escapeCsvCell(camp), escapeCsvCell(row.token), escapeCsvCell(criterion)].join(',')
          );
        }
      }

      downloadCsvFile(`${slug}-ngram-negatives-ads-editor.csv`, lines);
      return;
    }

    const chosen = searchTerms.filter((t) => selectedTermIds.has(t.id));
    if (chosen.length === 0) return;

    const useCampaignScope =
      negScope === 'campaign' || chosen.some((t) => !hasValidAdGroup(t.ad_group_name));

    if (useCampaignScope) {
      const criterion =
        negMatchLevel === 'Negative Exact' ? 'Campaign Negative Exact' : 'Campaign Negative Phrase';
      const lines = ['Campaign,Keyword,Criterion Type'];
      const dedupe = new Set<string>();

      for (const t of chosen) {
        const key = `${t.campaign_name}||${t.search_term.toLowerCase()}`;
        if (dedupe.has(key)) continue;
        dedupe.add(key);
        lines.push(
          [
            escapeCsvCell(t.campaign_name),
            escapeCsvCell(t.search_term),
            escapeCsvCell(criterion),
          ].join(',')
        );
      }

      downloadCsvFile(`${slug}-campaign-negatives-ads-editor.csv`, lines);
    } else {
      const lines = [
        'Campaign,Ad Group,Keyword,Criterion Type',
        ...chosen.map((t) =>
          [
            escapeCsvCell(t.campaign_name),
            escapeCsvCell(t.ad_group_name),
            escapeCsvCell(t.search_term),
            escapeCsvCell(negMatchLevel),
          ].join(',')
        ),
      ];
      downloadCsvFile(`${slug}-adgroup-negatives-ads-editor.csv`, lines);
    }
  }

  async function handleCopyTerms() {
    if (termFilter === 'ngrams') {
      const chosen = ngramRows.filter((n) => selectedNgrams.has(n.token));
      if (chosen.length === 0) return;
      const formatted = chosen
        .map((n) => (negMatchLevel === 'Negative Exact' ? `[${n.token}]` : `"${n.token}"`))
        .join('\n');
      await navigator.clipboard.writeText(formatted);
      setCopyNotice(`Copied ${chosen.length} N-Gram negatives`);
      setTimeout(() => setCopyNotice(null), 2500);
      return;
    }

    const chosen = searchTerms.filter((t) => selectedTermIds.has(t.id));
    if (chosen.length === 0) return;

    const formatted = chosen
      .map((t) => (negMatchLevel === 'Negative Exact' ? `[${t.search_term}]` : `"${t.search_term}"`))
      .join('\n');

    await navigator.clipboard.writeText(formatted);
    setCopyNotice(`Copied ${chosen.length} negative ${chosen.length === 1 ? 'keyword' : 'keywords'}`);
    setTimeout(() => setCopyNotice(null), 2500);
  }

  function handleBenchmarksSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setActionNotice(null);
    const formData = new FormData(e.currentTarget);

    startSaveBenchmarks(async () => {
      const res = await updateAccountBenchmarks(accountId, formData);
      if (!res.ok) {
        setActionNotice(res.error ?? 'Update failed.');
        return;
      }
      setActionNotice(
        'Benchmarks saved. Click "Re-run Audit" to refresh alerts against these new targets.'
      );
      setShowBenchmarks(false);
      router.refresh();
    });
  }

  const selectedWasteTotal = useMemo(() => {
    if (termFilter === 'ngrams') {
      return ngramRows
        .filter((n) => selectedNgrams.has(n.token))
        .reduce((sum, n) => sum + n.cost, 0);
    }
    return searchTerms
      .filter((t) => selectedTermIds.has(t.id))
      .reduce((sum, t) => sum + t.cost, 0);
  }, [termFilter, ngramRows, selectedNgrams, searchTerms, selectedTermIds]);

  const activeSelectionCount =
    termFilter === 'ngrams' ? selectedNgrams.size : selectedTermIds.size;

  return (
    <div className="space-y-5">
      {/* Navigation Tabs + Audit Controls */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-2">
          {(
            [
              { id: 'findings', label: `Action Queue (${openCount})` },
              { id: 'campaigns', label: `Campaigns (${campaigns.length})` },
              { id: 'search_terms', label: `Search Terms (${searchTerms.length})` },
              { id: 'history', label: `Import History (${imports.length})` },
            ] as { id: ActiveTab; label: string }[]
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`cursor-pointer rounded-xl px-4 py-2 text-xs font-semibold transition ${
                activeTab === tab.id
                  ? 'bg-dfy-navy text-white shadow-sm'
                  : 'border border-dfy-border bg-white text-dfy-navy hover:border-dfy-blue hover:text-dfy-blue'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isRerunningAudit}
            onClick={handleRerunAudit}
            className="cursor-pointer rounded-xl bg-dfy-tint px-3.5 py-2 text-xs font-semibold text-dfy-blue border border-blue-200 transition hover:bg-dfy-blue hover:text-white disabled:opacity-50"
          >
            {isRerunningAudit ? 'Re-running Audit...' : '↻ Re-run Audit'}
          </button>

          <button
            type="button"
            onClick={() => setShowBenchmarks((v) => !v)}
            className="cursor-pointer rounded-xl border border-dfy-border bg-white px-3.5 py-2 text-xs font-semibold text-dfy-navy transition hover:border-dfy-blue hover:text-dfy-blue"
          >
            {showBenchmarks ? 'Close Targets' : 'Edit Budget & CPA Targets'}
          </button>
        </div>
      </div>

      {/* Inline Benchmark Editor */}
      {showBenchmarks && (
        <form
          onSubmit={handleBenchmarksSubmit}
          className="rounded-2xl border border-dfy-border bg-white p-5 shadow-sm"
        >
          <p className="text-xs font-semibold uppercase tracking-wide text-dfy-navy">
            Client Audit Benchmarks
          </p>
          <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-4">
            <div>
              <label className="block text-[11px] font-semibold uppercase text-dfy-subtle">
                Monthly Budget ($)
              </label>
              <input
                name="monthly_budget"
                type="number"
                step="1"
                min="0"
                defaultValue={monthlyBudget}
                className="mt-1 w-full rounded-lg border border-dfy-border bg-dfy-surface px-3 py-2 text-sm text-dfy-navy outline-none focus:border-dfy-blue focus:bg-white"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase text-dfy-subtle">
                Target CPA ($)
              </label>
              <input
                name="target_cpa"
                type="number"
                step="0.5"
                min="1"
                defaultValue={targetCpa}
                className="mt-1 w-full rounded-lg border border-dfy-border bg-dfy-surface px-3 py-2 text-sm text-dfy-navy outline-none focus:border-dfy-blue focus:bg-white"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase text-dfy-subtle">
                Target ROAS (x)
              </label>
              <input
                name="target_roas"
                type="number"
                step="0.1"
                min="0.1"
                defaultValue={targetRoas}
                className="mt-1 w-full rounded-lg border border-dfy-border bg-dfy-surface px-3 py-2 text-sm text-dfy-navy outline-none focus:border-dfy-blue focus:bg-white"
              />
            </div>
            <div className="flex items-end">
              <button
                type="submit"
                disabled={isSavingBenchmarks}
                className="w-full cursor-pointer rounded-lg bg-dfy-blue px-4 py-2 text-xs font-semibold text-white transition hover:bg-dfy-blue-hover disabled:opacity-50"
              >
                {isSavingBenchmarks ? 'Saving...' : 'Save Targets'}
              </button>
            </div>
          </div>
        </form>
      )}

      {actionNotice && (
        <div className="rounded-xl border border-blue-200 bg-dfy-tint px-4 py-2.5 text-xs font-medium text-dfy-navy">
          {actionNotice}
        </div>
      )}

      {/* TAB 1: AUDIT FINDINGS ACTION QUEUE */}
      {activeTab === 'findings' && (
        <section className="rounded-2xl border border-dfy-border bg-white p-6 shadow-sm">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap gap-1.5">
              {(['open', 'resolved', 'dismissed'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold capitalize transition ${
                    statusFilter === st
                      ? 'bg-dfy-tint text-dfy-blue border border-blue-200'
                      : 'text-dfy-muted hover:text-dfy-navy'
                  }`}
                >
                  {st} ({findings.filter((f) => f.status === st).length})
                </button>
              ))}
            </div>

            <div className="flex flex-wrap gap-1.5">
              {(['all', 'critical', 'warning', 'opportunity'] as const).map((sev) => (
                <button
                  key={sev}
                  type="button"
                  onClick={() => setSeverityFilter(sev)}
                  className={`cursor-pointer rounded-full px-3 py-1 text-[11px] font-semibold uppercase transition ${
                    severityFilter === sev
                      ? 'bg-dfy-navy text-dfy-sky'
                      : 'bg-dfy-surface text-dfy-subtle hover:text-dfy-navy'
                  }`}
                >
                  {sev}
                </button>
              ))}
            </div>
          </div>

          {filteredFindings.length > 0 ? (
            <div className="mt-5 space-y-3">
              {filteredFindings.map((finding) => (
                <div
                  key={finding.id}
                  className="rounded-xl border border-dfy-border bg-dfy-surface p-4 transition hover:border-dfy-blue/40"
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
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
                        <span className="rounded-md bg-white px-2 py-0.5 text-[11px] font-medium text-dfy-subtle border border-dfy-border">
                          {formatCategory(finding.category)}
                        </span>
                        {finding.metric_value && (
                          <span className="rounded-md bg-dfy-tint px-2 py-0.5 text-[11px] font-semibold text-dfy-navy">
                            {finding.metric_value}
                          </span>
                        )}
                      </div>

                      <h3 className="text-sm font-bold text-dfy-navy">{finding.title}</h3>
                      <p className="text-xs leading-relaxed text-dfy-muted">
                        {finding.description}
                      </p>
                      <p className="text-xs font-medium text-dfy-navy">
                        <span className="font-semibold text-dfy-blue">Next Step:</span>{' '}
                        {finding.recommended_action}
                      </p>
                    </div>

                    <div className="flex shrink-0 flex-row items-center gap-2 sm:flex-col sm:items-end">
                      <span className="text-xs font-bold text-dfy-navy">
                        {formatMoney(finding.estimated_monthly_impact)} / mo
                      </span>

                      <div className="flex gap-1.5">
                        {finding.status === 'open' ? (
                          <>
                            <button
                              type="button"
                              disabled={pendingFindingId === finding.id}
                              onClick={() => void handleStatusChange(finding.id, 'resolved')}
                              className="cursor-pointer rounded-lg bg-dfy-blue px-3 py-1.5 text-[11px] font-semibold text-white transition hover:bg-dfy-blue-hover disabled:opacity-50"
                            >
                              Mark Done
                            </button>
                            <button
                              type="button"
                              disabled={pendingFindingId === finding.id}
                              onClick={() => void handleStatusChange(finding.id, 'dismissed')}
                              className="cursor-pointer rounded-lg border border-dfy-border bg-white px-2.5 py-1.5 text-[11px] font-medium text-dfy-muted transition hover:text-dfy-navy disabled:opacity-50"
                            >
                              Dismiss
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            disabled={pendingFindingId === finding.id}
                            onClick={() => void handleStatusChange(finding.id, 'open')}
                            className="cursor-pointer rounded-lg border border-dfy-border bg-white px-3 py-1.5 text-[11px] font-semibold text-dfy-navy transition hover:border-dfy-blue hover:text-dfy-blue disabled:opacity-50"
                          >
                            Reopen
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="mt-6 rounded-xl border border-dfy-border bg-dfy-surface px-6 py-10 text-center text-sm text-dfy-muted">
              No {statusFilter} audit findings match this filter.
            </div>
          )}
        </section>
      )}

      {/* TAB 2: CAMPAIGNS PERFORMANCE BREAKDOWN */}
      {activeTab === 'campaigns' && (
        <section className="overflow-hidden rounded-2xl border border-dfy-border bg-white shadow-sm">
          <div className="border-b border-dfy-border bg-dfy-tint px-6 py-3.5">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-dfy-navy">
              Latest Imported Campaigns — Efficiency &amp; Auction Share
            </h2>
          </div>

          {sortedCampaigns.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-dfy-border bg-dfy-surface text-[11px] font-semibold uppercase tracking-wide text-dfy-subtle">
                    <th className="px-5 py-3">Campaign</th>
                    <th className="px-3 py-3 text-right">Spend</th>
                    <th className="px-3 py-3 text-right">Clicks</th>
                    <th className="px-3 py-3 text-right">CTR</th>
                    <th className="px-3 py-3 text-right">Avg CPC</th>
                    <th className="px-3 py-3 text-right">Conv.</th>
                    <th className="px-3 py-3 text-right">CVR</th>
                    <th className="px-3 py-3 text-right">CPA</th>
                    <th className="px-3 py-3 text-right">ROAS</th>
                    <th className="px-3 py-3 text-right">Impr. Share</th>
                    <th className="px-3 py-3 text-right">Lost (Budget)</th>
                    <th className="px-5 py-3 text-right">Lost (Rank)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-dfy-border/70">
                  {sortedCampaigns.map((c) => {
                    const cpaBad =
                      c.cost_per_conversion !== null && c.cost_per_conversion > targetCpa * 1.25;
                    const cpaGood =
                      c.cost_per_conversion !== null && c.cost_per_conversion <= targetCpa;

                    return (
                      <tr key={c.id} className="hover:bg-dfy-surface/70">
                        <td className="px-5 py-3.5">
                          <p className="font-semibold text-dfy-navy">{c.campaign_name}</p>
                          <p className="text-[11px] text-dfy-subtle">
                            {c.campaign_type} · {c.campaign_status}
                          </p>
                        </td>
                        <td className="px-3 py-3.5 text-right font-semibold text-dfy-navy">
                          {formatMoney(c.cost)}
                        </td>
                        <td className="px-3 py-3.5 text-right text-dfy-muted">
                          {c.clicks.toLocaleString()}
                        </td>
                        <td className="px-3 py-3.5 text-right text-dfy-muted">
                          {c.ctr.toFixed(2)}%
                        </td>
                        <td className="px-3 py-3.5 text-right text-dfy-muted">
                          {formatMoney(c.avg_cpc)}
                        </td>
                        <td className="px-3 py-3.5 text-right font-semibold text-dfy-navy">
                          {c.conversions.toLocaleString()}
                        </td>
                        <td className="px-3 py-3.5 text-right text-dfy-muted">
                          {c.conversion_rate.toFixed(2)}%
                        </td>
                        <td
                          className={`px-3 py-3.5 text-right font-semibold ${
                            cpaBad
                              ? 'text-red-600'
                              : cpaGood
                                ? 'text-emerald-700'
                                : 'text-dfy-navy'
                          }`}
                        >
                          {c.cost_per_conversion !== null
                            ? formatMoney(c.cost_per_conversion)
                            : '—'}
                        </td>
                        <td className="px-3 py-3.5 text-right text-dfy-navy">
                          {c.roas !== null ? `${c.roas.toFixed(2)}x` : '—'}
                        </td>
                        <td className="px-3 py-3.5 text-right text-dfy-muted">
                          {c.search_impr_share !== null ? `${c.search_impr_share.toFixed(1)}%` : '—'}
                        </td>
                        <td
                          className={`px-3 py-3.5 text-right font-semibold ${
                            (c.search_lost_is_budget ?? 0) >= 15
                              ? 'text-dfy-blue'
                              : 'text-dfy-muted'
                          }`}
                        >
                          {c.search_lost_is_budget !== null
                            ? `${c.search_lost_is_budget.toFixed(1)}%`
                            : '—'}
                        </td>
                        <td
                          className={`px-5 py-3.5 text-right font-semibold ${
                            (c.search_lost_is_rank ?? 0) >= 30
                              ? 'text-amber-700'
                              : 'text-dfy-muted'
                          }`}
                        >
                          {c.search_lost_is_rank !== null
                            ? `${c.search_lost_is_rank.toFixed(1)}%`
                            : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="px-6 py-10 text-center text-sm text-dfy-muted">
              No Campaigns CSV has been imported for this client yet.
            </div>
          )}
        </section>
      )}

      {/* TAB 3: SEARCH TERMS & N-GRAM NEGATIVE MINER */}
      {activeTab === 'search_terms' && (
        <section className="overflow-hidden rounded-2xl border border-dfy-border bg-white shadow-sm">
          <div className="flex flex-col gap-3 border-b border-dfy-border bg-dfy-tint px-6 py-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { id: 'wasted', label: 'Wasted Spend ($0 Conv)' },
                  { id: 'ngrams', label: `N-Gram Waste (${ngramRows.length})` },
                  { id: 'winners', label: 'Promote to Exact Winners' },
                  { id: 'high_cpa', label: 'High CPA' },
                  { id: 'all', label: 'All Terms' },
                ] as { id: TermFilter; label: string }[]
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => {
                    setTermFilter(f.id);
                    if (f.id === 'ngrams') {
                      setNegMatchLevel('Negative Phrase');
                    }
                  }}
                  className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    termFilter === f.id
                      ? 'bg-dfy-navy text-white'
                      : 'bg-white text-dfy-navy border border-dfy-border hover:border-dfy-blue'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <input
              type="search"
              value={termQuery}
              onChange={(e) => setTermQuery(e.target.value)}
              placeholder={
                termFilter === 'ngrams'
                  ? 'Filter root word (e.g. lawn, landscape)...'
                  : 'Filter search term or campaign...'
              }
              className="w-full rounded-lg border border-dfy-border bg-white px-3 py-1.5 text-xs text-dfy-navy outline-none focus:border-dfy-blue lg:w-64"
            />
          </div>

          {/* Negative Keyword Export Toolbar */}
          {activeSelectionCount > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-blue-200 bg-dfy-surface px-6 py-3">
              <p className="text-xs font-semibold text-dfy-navy">
                {activeSelectionCount} selected ({formatMoney(selectedWasteTotal)} spend)
                {copyNotice && <span className="ml-3 text-dfy-blue">· {copyNotice}</span>}
              </p>

              <div className="flex flex-wrap items-center gap-2">
                {termFilter !== 'ngrams' && (
                  <select
                    value={negScope}
                    onChange={(e) => setNegScope(e.target.value as 'campaign' | 'ad_group')}
                    className="rounded-lg border border-dfy-border bg-white px-2.5 py-1.5 text-xs font-medium text-dfy-navy"
                  >
                    <option value="campaign">Campaign Level (Safest for PMax)</option>
                    <option value="ad_group" disabled={anyMissingAdGroup}>
                      Ad Group Level{anyMissingAdGroup ? ' (Missing Ad Group)' : ''}
                    </option>
                  </select>
                )}

                <select
                  value={negMatchLevel}
                  onChange={(e) =>
                    setNegMatchLevel(e.target.value as 'Negative Exact' | 'Negative Phrase')
                  }
                  className="rounded-lg border border-dfy-border bg-white px-2.5 py-1.5 text-xs font-medium text-dfy-navy"
                >
                  <option value="Negative Exact">Negative Exact</option>
                  <option value="Negative Phrase">Negative Phrase</option>
                </select>

                <button
                  type="button"
                  onClick={() => void handleCopyTerms()}
                  className="cursor-pointer rounded-lg border border-dfy-border bg-white px-3 py-1.5 text-xs font-semibold text-dfy-navy transition hover:border-dfy-blue hover:text-dfy-blue"
                >
                  Copy List
                </button>
                <button
                  type="button"
                  onClick={handleDownloadNegativeCsv}
                  className="cursor-pointer rounded-lg bg-dfy-blue px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-dfy-blue-hover"
                >
                  Download Google Ads Editor CSV
                </button>
              </div>
            </div>
          )}

          {/* N-GRAM TABLE VIEW */}
          {termFilter === 'ngrams' ? (
            ngramRows.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-dfy-border bg-dfy-surface text-[11px] font-semibold uppercase tracking-wide text-dfy-subtle">
                      <th className="px-4 py-3">Pick</th>
                      <th className="px-3 py-3">Root Word (N-Gram)</th>
                      <th className="px-3 py-3">Sample Search Terms</th>
                      <th className="px-3 py-3 text-right">Queries</th>
                      <th className="px-3 py-3 text-right">Impr.</th>
                      <th className="px-3 py-3 text-right">Clicks</th>
                      <th className="px-3 py-3 text-right">Total Spend</th>
                      <th className="px-5 py-3 text-right">Conv.</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-dfy-border/70">
                    {ngramRows.map((row) => (
                      <tr key={row.token} className="hover:bg-dfy-surface/70">
                        <td className="px-4 py-3">
                          <input
                            type="checkbox"
                            checked={selectedNgrams.has(row.token)}
                            onChange={() => toggleNgramSelection(row.token)}
                            className="cursor-pointer accent-dfy-blue"
                          />
                        </td>
                        <td className="px-3 py-3">
                          <span className="rounded-md bg-dfy-tint px-2 py-0.5 font-bold text-dfy-navy">
                            {row.token}
                          </span>
                          <p className="mt-1 text-[11px] text-dfy-subtle">
                            {row.campaigns.length} {row.campaigns.length === 1 ? 'campaign' : 'campaigns'}
                          </p>
                        </td>
                        <td className="px-3 py-3 text-dfy-muted">
                          {row.sampleQueries.join(' · ')}
                        </td>
                        <td className="px-3 py-3 text-right font-semibold text-dfy-navy">
                          {row.queryCount}
                        </td>
                        <td className="px-3 py-3 text-right text-dfy-muted">
                          {row.impressions.toLocaleString()}
                        </td>
                        <td className="px-3 py-3 text-right text-dfy-muted">
                          {row.clicks.toLocaleString()}
                        </td>
                        <td
                          className={`px-3 py-3 text-right font-semibold ${
                            row.conversions === 0 && row.cost >= 20
                              ? 'text-red-600'
                              : 'text-dfy-navy'
                          }`}
                        >
                          {formatMoney(row.cost)}
                        </td>
                        <td className="px-5 py-3 text-right font-semibold text-dfy-navy">
                          {row.conversions.toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="px-6 py-10 text-center text-sm text-dfy-muted">
                No repeated N-Gram patterns match this filter.
              </div>
            )
          ) : filteredSearchTerms.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-dfy-border bg-dfy-surface text-[11px] font-semibold uppercase tracking-wide text-dfy-subtle">
                    <th className="px-4 py-3">
                      <input
                        type="checkbox"
                        aria-label="Select all visible search terms"
                        checked={
                          filteredSearchTerms.length > 0 &&
                          filteredSearchTerms.every((t) => selectedTermIds.has(t.id))
                        }
                        onChange={toggleSelectAllVisible}
                        className="cursor-pointer accent-dfy-blue"
                      />
                    </th>
                    <th className="px-3 py-3">Search Term</th>
                    <th className="px-3 py-3">Campaign / Ad Group</th>
                    <th className="px-3 py-3">Match</th>
                    <th className="px-3 py-3 text-right">Impr.</th>
                    <th className="px-3 py-3 text-right">Clicks</th>
                    <th className="px-3 py-3 text-right">CTR</th>
                    <th className="px-3 py-3 text-right">Spend</th>
                    <th className="px-3 py-3 text-right">Conv.</th>
                    <th className="px-5 py-3 text-right">CPA</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-dfy-border/70">
                  {filteredSearchTerms.map((t) => (
                    <tr key={t.id} className="hover:bg-dfy-surface/70">
                      <td className="px-4 py-3">
                        <input
                          type="checkbox"
                          checked={selectedTermIds.has(t.id)}
                          onChange={() => toggleTermSelection(t.id)}
                          className="cursor-pointer accent-dfy-blue"
                        />
                      </td>
                      <td className="px-3 py-3">
                        <p className="font-semibold text-dfy-navy">{t.search_term}</p>
                        <p className="text-[11px] text-dfy-subtle">{t.added_excluded}</p>
                      </td>
                      <td className="px-3 py-3">
                        <p className="text-dfy-navy">{t.campaign_name}</p>
                        <p className="text-[11px] text-dfy-subtle">
                          {hasValidAdGroup(t.ad_group_name) ? t.ad_group_name : 'Campaign-level'}
                        </p>
                      </td>
                      <td className="px-3 py-3 text-dfy-muted">{t.match_type}</td>
                      <td className="px-3 py-3 text-right text-dfy-muted">
                        {t.impressions.toLocaleString()}
                      </td>
                      <td className="px-3 py-3 text-right text-dfy-muted">
                        {t.clicks.toLocaleString()}
                      </td>
                      <td className="px-3 py-3 text-right text-dfy-muted">{t.ctr.toFixed(2)}%</td>
                      <td
                        className={`px-3 py-3 text-right font-semibold ${
                          t.conversions === 0 && t.cost >= 15 ? 'text-red-600' : 'text-dfy-navy'
                        }`}
                      >
                        {formatMoney(t.cost)}
                      </td>
                      <td className="px-3 py-3 text-right font-semibold text-dfy-navy">
                        {t.conversions.toLocaleString()}
                      </td>
                      <td className="px-5 py-3 text-right font-semibold text-dfy-navy">
                        {t.cost_per_conversion !== null ? formatMoney(t.cost_per_conversion) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="px-6 py-10 text-center text-sm text-dfy-muted">
              {searchTerms.length === 0
                ? 'No Search Terms CSV has been imported for this client yet.'
                : 'No search terms match this filter.'}
            </div>
          )}
        </section>
      )}

      {/* TAB 4: IMPORT HISTORY */}
      {activeTab === 'history' && (
        <section className="overflow-hidden rounded-2xl border border-dfy-border bg-white shadow-sm">
          <div className="border-b border-dfy-border bg-dfy-tint px-6 py-3.5">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-dfy-navy">
              Client CSV Upload Log
            </h2>
          </div>

          {imports.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-dfy-border bg-dfy-surface text-[11px] font-semibold uppercase tracking-wide text-dfy-subtle">
                    <th className="px-5 py-3">Date Imported</th>
                    <th className="px-4 py-3">Report Type</th>
                    <th className="px-4 py-3">File Name</th>
                    <th className="px-4 py-3">Date Range</th>
                    <th className="px-4 py-3 text-right">Rows</th>
                    <th className="px-4 py-3 text-right">Spend</th>
                    <th className="px-5 py-3 text-right">Alerts</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-dfy-border/70">
                  {imports.map((imp) => (
                    <tr key={imp.id} className="hover:bg-dfy-surface/70">
                      <td className="px-5 py-3.5 font-medium text-dfy-navy">
                        {new Date(imp.created_at).toLocaleDateString('en-US', {
                          month: 'short',
                          day: 'numeric',
                          year: 'numeric',
                        })}
                      </td>
                      <td className="px-4 py-3.5">
                        <span className="rounded-full bg-dfy-tint px-2.5 py-0.5 font-semibold text-dfy-navy">
                          {imp.report_type === 'campaigns' ? 'Campaigns' : 'Search Terms'}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-dfy-muted">{imp.file_name}</td>
                      <td className="px-4 py-3.5 text-dfy-muted">
                        {imp.date_range_label ?? '—'}
                      </td>
                      <td className="px-4 py-3.5 text-right text-dfy-muted">
                        {imp.row_count.toLocaleString()}
                      </td>
                      <td className="px-4 py-3.5 text-right font-semibold text-dfy-navy">
                        {formatMoney(imp.total_cost)}
                      </td>
                      <td className="px-5 py-3.5 text-right font-semibold text-dfy-blue">
                        {imp.findings_count}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="px-6 py-10 text-center text-sm text-dfy-muted">
              No imports logged for this client yet.
            </div>
          )}
        </section>
      )}
    </div>
  );
}