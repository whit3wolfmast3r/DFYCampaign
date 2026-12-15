'use server';

import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import {
  makeMccAccountKey,
  normalizeCustomerId,
  parseGoogleAdsCsv,
  type GoogleAdsReportType,
  type ParsedCampaignRow,
  type ParsedKeywordRow,
  type ParsedSearchTermRow,
} from '@/lib/parsers/googleAdsCsv';
import {
  auditCampaigns,
  auditSearchTerms,
  type GeneratedAuditFinding,
} from '@/lib/audit/engine';
import {
  auditKeywords,
  type KeywordAuditFinding,
} from '@/lib/audit/keywordsEngine';

export interface UploadAccountOption {
  id: string;
  name: string;
  customer_id: string;
  monthly_budget: number;
  target_cpa: number;
  target_roas: number;
}

export interface ImportedAccountSummary {
  accountId: string;
  accountName: string;
  customerId: string;
  wasAutoCreated: boolean;
  rowCount: number;
  totalCost: number;
  criticalCount: number;
  warningCount: number;
  opportunityCount: number;
  estimatedImpact: number;
  topFindings: Array<GeneratedAuditFinding | KeywordAuditFinding>;
}

export interface ImportCsvActionResult {
  ok: boolean;
  error?: string;
  isMccBulk?: boolean;
  reportType?: GoogleAdsReportType;
  fileName?: string;
  totalRows?: number;
  accountsProcessed?: ImportedAccountSummary[];
  createdAccounts?: UploadAccountOption[];
}

function normalizeDigits(cid: string | null | undefined): string {
  return (cid ?? '').replace(/\D/g, '');
}

async function insertInChunks(
  supabase: Awaited<ReturnType<typeof createClient>>,
  table: 'campaign_metrics' | 'search_term_metrics' | 'keyword_metrics' | 'audit_findings',
  rows: Record<string, unknown>[],
  chunkSize = 250
) {
  for (let i = 0; i < rows.length; i += chunkSize) {
    const slice = rows.slice(i, i + chunkSize);
    const { error } = await supabase.from(table).insert(slice);
    if (error) {
      throw new Error(`Failed inserting into ${table}: ${error.message}`);
    }
  }
}

export async function createClientAccount(
  formData: FormData
): Promise<{ ok: boolean; account?: UploadAccountOption; error?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { ok: false, error: 'Session expired. Please sign in again.' };
  }

  const name = String(formData.get('name') ?? '').trim();
  const rawCid = String(formData.get('customer_id') ?? '').trim();
  const customerId = normalizeCustomerId(rawCid) || rawCid;
  const monthlyBudget = Number.parseFloat(String(formData.get('monthly_budget') ?? '3000')) || 3000;
  const targetCpa = Number.parseFloat(String(formData.get('target_cpa') ?? '75')) || 75;
  const targetRoas = Number.parseFloat(String(formData.get('target_roas') ?? '3')) || 3.0;

  if (!name) {
    return { ok: false, error: 'Client account name is required.' };
  }
  if (!customerId) {
    return { ok: false, error: 'Google Ads Customer ID (e.g. 123-456-7890) is required.' };
  }

  const { data, error } = await supabase
    .from('accounts')
    .insert({
      name,
      customer_id: customerId,
      monthly_budget: monthlyBudget,
      target_cpa: targetCpa,
      target_roas: targetRoas,
    })
    .select('id, name, customer_id, monthly_budget, target_cpa, target_roas')
    .single();

  if (error || !data) {
    return { ok: false, error: error?.message ?? 'Could not create client account.' };
  }

  revalidatePath('/dashboard');
  revalidatePath('/upload');

  return {
    ok: true,
    account: {
      id: data.id,
      name: data.name,
      customer_id: data.customer_id,
      monthly_budget: Number(data.monthly_budget ?? 3000),
      target_cpa: Number(data.target_cpa ?? 75),
      target_roas: Number(data.target_roas ?? 3),
    },
  };
}

export async function importGoogleAdsCsv(input: {
  accountId?: string;
  forceSingleAccount?: boolean;
  fileName: string;
  rawCsv: string;
}): Promise<ImportCsvActionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { ok: false, error: 'Session expired. Please sign in again.' };
  }

  let parsed;
  try {
    parsed = parseGoogleAdsCsv(input.rawCsv);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Could not parse CSV file.',
    };
  }

  if (parsed.rowCount === 0) {
    return { ok: false, error: 'No data rows found after header and summary cleanup.' };
  }

  const { data: accountsData, error: accLoadErr } = await supabase
    .from('accounts')
    .select('id, name, customer_id, monthly_budget, target_cpa, target_roas');

  if (accLoadErr) {
    return { ok: false, error: accLoadErr.message };
  }

  const existingAccounts: UploadAccountOption[] = (accountsData ?? []).map((a) => ({
    id: a.id,
    name: a.name,
    customer_id: a.customer_id ?? '',
    monthly_budget: Number(a.monthly_budget ?? 3000),
    target_cpa: Number(a.target_cpa ?? 75),
    target_roas: Number(a.target_roas ?? 3),
  }));

  const byCid = new Map<string, UploadAccountOption>();
  const byName = new Map<string, UploadAccountOption>();
  for (const acc of existingAccounts) {
    const digits = normalizeDigits(acc.customer_id);
    if (digits.length >= 6) byCid.set(digits, acc);
    byName.set(acc.name.trim().toLowerCase(), acc);
  }

  const useMccBulk = parsed.isMccReport && !input.forceSingleAccount;

  interface AccountSlice {
    account: UploadAccountOption;
    wasAutoCreated: boolean;
    campaigns: ParsedCampaignRow[];
    searchTerms: ParsedSearchTermRow[];
    keywords: ParsedKeywordRow[];
  }

  const slices: AccountSlice[] = [];
  const createdAccounts: UploadAccountOption[] = [];

  if (!useMccBulk) {
    const selected = existingAccounts.find((a) => a.id === input.accountId);
    if (!selected) {
      return {
        ok: false,
        error: 'Select a client account before importing a single-account CSV.',
      };
    }

    slices.push({
      account: selected,
      wasAutoCreated: false,
      campaigns: parsed.campaigns,
      searchTerms: parsed.searchTerms,
      keywords: parsed.keywords,
    });
  } else {
    const groupedCampaigns = new Map<string, ParsedCampaignRow[]>();
    const groupedTerms = new Map<string, ParsedSearchTermRow[]>();
    const groupedKeywords = new Map<string, ParsedKeywordRow[]>();
    const groupMeta = new Map<string, { accountName: string; customerId: string }>();

    const recordMeta = (
      key: string,
      accountName: string | null | undefined,
      customerId: string | null | undefined
    ) => {
      const prev = groupMeta.get(key) ?? { accountName: '', customerId: '' };
      groupMeta.set(key, {
        accountName: prev.accountName || accountName || '',
        customerId: prev.customerId || customerId || '',
      });
    };

    if (parsed.reportType === 'campaigns') {
      for (const row of parsed.campaigns) {
        const key = makeMccAccountKey(row.customerId, row.accountName);
        if (!key || key === 'name:') continue;
        const list = groupedCampaigns.get(key) ?? [];
        list.push(row);
        groupedCampaigns.set(key, list);
        recordMeta(key, row.accountName, row.customerId);
      }
    } else if (parsed.reportType === 'search_terms') {
      for (const row of parsed.searchTerms) {
        const key = makeMccAccountKey(row.customerId, row.accountName);
        if (!key || key === 'name:') continue;
        const list = groupedTerms.get(key) ?? [];
        list.push(row);
        groupedTerms.set(key, list);
        recordMeta(key, row.accountName, row.customerId);
      }
    } else {
      for (const row of parsed.keywords) {
        const key = makeMccAccountKey(row.customerId, row.accountName);
        if (!key || key === 'name:') continue;
        const list = groupedKeywords.get(key) ?? [];
        list.push(row);
        groupedKeywords.set(key, list);
        recordMeta(key, row.accountName, row.customerId);
      }
    }

    for (const [key, meta] of groupMeta.entries()) {
      const cidDigits = normalizeDigits(meta.customerId);
      const nameLower = meta.accountName.trim().toLowerCase();

      let matched =
        (cidDigits.length >= 6 ? byCid.get(cidDigits) : undefined) ??
        (nameLower ? byName.get(nameLower) : undefined);

      let wasAutoCreated = false;

      if (!matched) {
        const safeName = meta.accountName.trim() || `Account ${meta.customerId}`;
        const safeCid =
          normalizeCustomerId(meta.customerId) ||
          `AUTO-${Date.now().toString().slice(-5)}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;

        const { data: inserted, error: createErr } = await supabase
          .from('accounts')
          .insert({
            name: safeName,
            customer_id: safeCid,
            monthly_budget: 3000,
            target_cpa: 75,
            target_roas: 3.0,
          })
          .select('id, name, customer_id, monthly_budget, target_cpa, target_roas')
          .single();

        if (createErr || !inserted) {
          return {
            ok: false,
            error: `Failed auto-creating client "${safeName}": ${createErr?.message ?? 'Unknown error'}`,
          };
        }

        matched = {
          id: inserted.id,
          name: inserted.name,
          customer_id: inserted.customer_id,
          monthly_budget: Number(inserted.monthly_budget ?? 3000),
          target_cpa: Number(inserted.target_cpa ?? 75),
          target_roas: Number(inserted.target_roas ?? 3),
        };

        wasAutoCreated = true;
        createdAccounts.push(matched);

        const newDigits = normalizeDigits(matched.customer_id);
        if (newDigits.length >= 6) byCid.set(newDigits, matched);
        byName.set(matched.name.trim().toLowerCase(), matched);
      }

      slices.push({
        account: matched,
        wasAutoCreated,
        campaigns: groupedCampaigns.get(key) ?? [],
        searchTerms: groupedTerms.get(key) ?? [],
        keywords: groupedKeywords.get(key) ?? [],
      });
    }
  }

  const accountsProcessed: ImportedAccountSummary[] = [];

  try {
    for (const slice of slices) {
      const rows =
        parsed.reportType === 'campaigns'
          ? slice.campaigns
          : parsed.reportType === 'search_terms'
            ? slice.searchTerms
            : slice.keywords;

      if (rows.length === 0) continue;

      const totalCost = Number(rows.reduce((sum, r) => sum + r.cost, 0).toFixed(2));
      const totalConversions = Number(rows.reduce((sum, r) => sum + r.conversions, 0).toFixed(2));
      const totalConversionValue = Number(
        rows.reduce((sum, r) => sum + r.conversionValue, 0).toFixed(2)
      );

      const ctx = {
        accountName: slice.account.name,
        monthlyBudget: slice.account.monthly_budget,
        targetCpa: slice.account.target_cpa,
        targetRoas: slice.account.target_roas,
      };

      const findings: Array<GeneratedAuditFinding | KeywordAuditFinding> =
        parsed.reportType === 'campaigns'
          ? auditCampaigns(slice.campaigns, ctx, totalCost)
          : parsed.reportType === 'search_terms'
            ? auditSearchTerms(slice.searchTerms, ctx)
            : auditKeywords(slice.keywords, ctx);

      const { data: priorSameTypeImports } = await supabase
        .from('data_imports')
        .select('id')
        .eq('account_id', slice.account.id)
        .eq('report_type', parsed.reportType);

      const { data: importRow, error: importErr } = await supabase
        .from('data_imports')
        .insert({
          account_id: slice.account.id,
          report_type: parsed.reportType,
          file_name: input.fileName,
          date_range_label: parsed.dateRangeLabel,
          row_count: rows.length,
          total_cost: totalCost,
          total_conversions: totalConversions,
          total_conversion_value: totalConversionValue,
          findings_count: findings.length,
        })
        .select('id')
        .single();

      if (importErr || !importRow) {
        throw new Error(
          `Could not log import for ${slice.account.name}: ${importErr?.message ?? 'Unknown error'}`
        );
      }

      if (parsed.reportType === 'campaigns') {
        const campaignPayload: Record<string, unknown>[] = slice.campaigns.map((c) => ({
          account_id: slice.account.id,
          import_id: importRow.id,
          campaign_name: c.campaignName,
          campaign_status: c.campaignStatus,
          campaign_type: c.campaignType,
          impressions: c.impressions,
          clicks: c.clicks,
          ctr: c.ctr,
          avg_cpc: c.avgCpc,
          cost: c.cost,
          conversions: c.conversions,
          cost_per_conversion: c.costPerConversion,
          conversion_rate: c.conversionRate,
          conversion_value: c.conversionValue,
          roas: c.roas,
          search_impr_share: c.searchImprShare,
          search_lost_is_budget: c.searchLostIsBudget,
          search_lost_is_rank: c.searchLostIsRank,
        }));
        await insertInChunks(supabase, 'campaign_metrics', campaignPayload);
      } else if (parsed.reportType === 'search_terms') {
        const searchTermPayload: Record<string, unknown>[] = slice.searchTerms.map((t) => ({
          account_id: slice.account.id,
          import_id: importRow.id,
          search_term: t.searchTerm,
          match_type: t.matchType,
          added_excluded: t.addedExcluded,
          campaign_name: t.campaignName,
          ad_group_name: t.adGroupName,
          impressions: t.impressions,
          clicks: t.clicks,
          ctr: t.ctr,
          avg_cpc: t.avgCpc,
          cost: t.cost,
          conversions: t.conversions,
          cost_per_conversion: t.costPerConversion,
          conversion_rate: t.conversionRate,
          conversion_value: t.conversionValue,
        }));
        await insertInChunks(supabase, 'search_term_metrics', searchTermPayload);
      } else {
        const keywordPayload: Record<string, unknown>[] = slice.keywords.map((k) => ({
          account_id: slice.account.id,
          import_id: importRow.id,
          keyword: k.keyword,
          match_type: k.matchType,
          keyword_status: k.keywordStatus,
          campaign_name: k.campaignName,
          ad_group_name: k.adGroupName,
          quality_score: k.qualityScore,
          exp_ctr: k.expCtr,
          ad_relevance: k.adRelevance,
          landing_page_exp: k.landingPageExp,
          impressions: k.impressions,
          clicks: k.clicks,
          ctr: k.ctr,
          avg_cpc: k.avgCpc,
          cost: k.cost,
          conversions: k.conversions,
          cost_per_conversion: k.costPerConversion,
          conversion_rate: k.conversionRate,
          conversion_value: k.conversionValue,
          search_impr_share: k.searchImprShare,
          search_lost_is_rank: k.searchLostIsRank,
        }));
        await insertInChunks(supabase, 'keyword_metrics', keywordPayload);
      }

      const priorIds = (priorSameTypeImports ?? []).map((r) => r.id);
      if (priorIds.length > 0) {
        await supabase
          .from('audit_findings')
          .delete()
          .eq('account_id', slice.account.id)
          .eq('status', 'open')
          .in('import_id', priorIds);
      }

      if (findings.length > 0) {
        const findingsPayload: Record<string, unknown>[] = findings.map((f) => ({
          account_id: slice.account.id,
          import_id: importRow.id,
          severity: f.severity,
          category: f.category,
          title: f.title,
          description: f.description,
          recommended_action: f.recommendedAction,
          entity_name: f.entityName,
          estimated_monthly_impact: f.estimatedMonthlyImpact,
          metric_value: f.metricValue,
          status: 'open',
        }));
        await insertInChunks(supabase, 'audit_findings', findingsPayload);
      }

      const criticalCount = findings.filter((f) => f.severity === 'critical').length;
      const warningCount = findings.filter((f) => f.severity === 'warning').length;
      const opportunityCount = findings.filter((f) => f.severity === 'opportunity').length;
      const estimatedImpact = Number(
        findings.reduce((sum, f) => sum + f.estimatedMonthlyImpact, 0).toFixed(2)
      );

      accountsProcessed.push({
        accountId: slice.account.id,
        accountName: slice.account.name,
        customerId: slice.account.customer_id,
        wasAutoCreated: slice.wasAutoCreated,
        rowCount: rows.length,
        totalCost,
        criticalCount,
        warningCount,
        opportunityCount,
        estimatedImpact,
        topFindings: findings.slice(0, 5),
      });

      revalidatePath(`/dashboard/${slice.account.id}`);
    }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unexpected database error during import.',
    };
  }

  revalidatePath('/dashboard');
  revalidatePath('/upload');

  return {
    ok: true,
    isMccBulk: useMccBulk,
    reportType: parsed.reportType,
    fileName: input.fileName,
    totalRows: parsed.rowCount,
    accountsProcessed: accountsProcessed.sort((a, b) => b.totalCost - a.totalCost),
    createdAccounts,
  };
}