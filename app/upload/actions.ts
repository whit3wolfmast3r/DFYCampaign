'use server';

import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { parseGoogleAdsCsv, type GoogleAdsReportType } from '@/lib/parsers/googleAdsCsv';
import { runGoogleAdsAudit, type GeneratedAuditFinding } from '@/lib/audit/engine';

export interface ImportActionResult {
  ok: boolean;
  error?: string;
  summary?: {
    importId: string;
    accountId: string;
    accountName: string;
    reportType: GoogleAdsReportType;
    fileName: string;
    rowCount: number;
    skippedSummaryRows: number;
    totalCost: number;
    totalClicks: number;
    totalConversions: number;
    findingsCount: number;
    criticalCount: number;
    warningCount: number;
    opportunityCount: number;
    estimatedImpact: number;
    topFindings: GeneratedAuditFinding[];
  };
}

export interface CreateAccountResult {
  ok: boolean;
  error?: string;
  account?: {
    id: string;
    name: string;
    customer_id: string;
    monthly_budget: number;
    target_cpa: number;
    target_roas: number;
  };
}

async function insertInChunks<T extends Record<string, unknown>>(
  supabase: Awaited<ReturnType<typeof createClient>>,
  table: string,
  rows: T[],
  chunkSize = 500
) {
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    const { error } = await supabase.from(table).insert(chunk);
    if (error) {
      throw new Error(`Failed saving to ${table}: ${error.message}`);
    }
  }
}

export async function createClientAccount(formData: FormData): Promise<CreateAccountResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { ok: false, error: 'You must be signed in to add a client account.' };
  }

  const name = String(formData.get('name') ?? '').trim();
  const customerId = String(formData.get('customer_id') ?? '').trim();
  const monthlyBudget = Number.parseFloat(String(formData.get('monthly_budget') ?? '0')) || 0;
  const targetCpa = Number.parseFloat(String(formData.get('target_cpa') ?? '75')) || 75;
  const targetRoas = Number.parseFloat(String(formData.get('target_roas') ?? '3')) || 3;

  if (!name || !customerId) {
    return { ok: false, error: 'Client Name and Google Ads Customer ID are required.' };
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

  if (error) {
    if (error.code === '23505') {
      return { ok: false, error: `Customer ID "${customerId}" already exists.` };
    }
    return { ok: false, error: error.message };
  }

  revalidatePath('/dashboard');
  revalidatePath('/upload');

  return { ok: true, account: data };
}

export async function importGoogleAdsCsv(formData: FormData): Promise<ImportActionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { ok: false, error: 'Session expired. Please sign in again.' };
  }

  const accountId = String(formData.get('accountId') ?? '').trim();
  const file = formData.get('file');

  if (!accountId) {
    return { ok: false, error: 'Select a client account before importing.' };
  }

  if (!(file instanceof File) || file.size === 0) {
    return { ok: false, error: 'Choose a valid Google Ads CSV file to upload.' };
  }

  const { data: account, error: accountError } = await supabase
    .from('accounts')
    .select('id, name, monthly_budget, target_cpa, target_roas')
    .eq('id', accountId)
    .single();

  if (accountError || !account) {
    return { ok: false, error: 'Selected client account could not be found.' };
  }

  let parsed;
  try {
    const rawText = await file.text();
    parsed = parseGoogleAdsCsv(rawText);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to parse CSV file.',
    };
  }

  if (parsed.rowCount === 0) {
    return {
      ok: false,
      error: 'No campaign or search term rows were found after skipping summary lines.',
    };
  }

  const findings = runGoogleAdsAudit(parsed, {
    accountName: account.name,
    monthlyBudget: Number(account.monthly_budget ?? 0),
    targetCpa: Number(account.target_cpa ?? 75),
    targetRoas: account.target_roas ? Number(account.target_roas) : null,
  });

  // 1. Create parent import record
  const { data: importRecord, error: importError } = await supabase
    .from('data_imports')
    .insert({
      account_id: account.id,
      report_type: parsed.reportType,
      file_name: file.name,
      report_title: parsed.reportTitle,
      date_range_label: parsed.dateRangeLabel,
      row_count: parsed.rowCount,
      total_impressions: parsed.totals.impressions,
      total_clicks: parsed.totals.clicks,
      total_cost: parsed.totals.cost,
      total_conversions: parsed.totals.conversions,
      total_conversion_value: parsed.totals.conversionValue,
      findings_count: findings.length,
      uploaded_by: user.id,
    })
    .select('id')
    .single();

  if (importError || !importRecord) {
    return {
      ok: false,
      error: `Failed to log import: ${importError?.message ?? 'Unknown error'}`,
    };
  }

  try {
    // 2. Insert granular metric rows
    if (parsed.reportType === 'campaigns') {
      const campaignRows = parsed.campaigns.map((c) => ({
        import_id: importRecord.id,
        account_id: account.id,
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
      await insertInChunks(supabase, 'campaign_metrics', campaignRows);
    } else {
      const searchTermRows = parsed.searchTerms.map((t) => ({
        import_id: importRecord.id,
        account_id: account.id,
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
      await insertInChunks(supabase, 'search_term_metrics', searchTermRows);
    }

    // 3. Save automated audit findings
    if (findings.length > 0) {
      const findingRows = findings.map((f) => ({
        import_id: importRecord.id,
        account_id: account.id,
        severity: f.severity,
        category: f.category,
        title: f.title,
        description: f.description,
        recommended_action: f.recommendedAction,
        entity_name: f.entityName,
        estimated_monthly_impact: f.estimatedMonthlyImpact,
        metric_value: f.metricValue,
      }));
      await insertInChunks(supabase, 'audit_findings', findingRows);
    }
  } catch (err) {
    await supabase.from('data_imports').delete().eq('id', importRecord.id);
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Database insert failed.',
    };
  }

  revalidatePath('/dashboard');
  revalidatePath('/upload');

  const criticalCount = findings.filter((f) => f.severity === 'critical').length;
  const warningCount = findings.filter((f) => f.severity === 'warning').length;
  const opportunityCount = findings.filter((f) => f.severity === 'opportunity').length;
  const estimatedImpact = Number(
    findings.reduce((sum, f) => sum + f.estimatedMonthlyImpact, 0).toFixed(2)
  );

  return {
    ok: true,
    summary: {
      importId: importRecord.id,
      accountId: account.id,
      accountName: account.name,
      reportType: parsed.reportType,
      fileName: file.name,
      rowCount: parsed.rowCount,
      skippedSummaryRows: parsed.skippedSummaryRows,
      totalCost: parsed.totals.cost,
      totalClicks: parsed.totals.clicks,
      totalConversions: parsed.totals.conversions,
      findingsCount: findings.length,
      criticalCount,
      warningCount,
      opportunityCount,
      estimatedImpact,
      topFindings: findings.slice(0, 6),
    },
  };
}