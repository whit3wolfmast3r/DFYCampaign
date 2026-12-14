'use server';

import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { auditCampaigns, auditSearchTerms } from '@/lib/audit/engine';
import type { ParsedCampaignRow, ParsedSearchTermRow } from '@/lib/parsers/googleAdsCsv';

export async function updateFindingStatus(
  findingId: string,
  accountId: string,
  status: 'open' | 'resolved' | 'dismissed'
): Promise<{ ok: boolean; error?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { ok: false, error: 'Session expired. Please sign in again.' };
  }

  const { error } = await supabase
    .from('audit_findings')
    .update({ status })
    .eq('id', findingId)
    .eq('account_id', accountId);

  if (error) {
    return { ok: false, error: error.message };
  }

  revalidatePath('/dashboard');
  revalidatePath(`/dashboard/${accountId}`);
  return { ok: true };
}

export async function updateAccountBenchmarks(
  accountId: string,
  formData: FormData
): Promise<{ ok: boolean; error?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { ok: false, error: 'Session expired. Please sign in again.' };
  }

  const monthlyBudget = Number.parseFloat(String(formData.get('monthly_budget') ?? '0'));
  const targetCpa = Number.parseFloat(String(formData.get('target_cpa') ?? '75'));
  const targetRoas = Number.parseFloat(String(formData.get('target_roas') ?? '3'));

  if (!Number.isFinite(monthlyBudget) || monthlyBudget < 0) {
    return { ok: false, error: 'Monthly budget must be 0 or greater.' };
  }
  if (!Number.isFinite(targetCpa) || targetCpa <= 0) {
    return { ok: false, error: 'Target CPA must be greater than 0.' };
  }
  if (!Number.isFinite(targetRoas) || targetRoas <= 0) {
    return { ok: false, error: 'Target ROAS must be greater than 0.' };
  }

  const { error } = await supabase
    .from('accounts')
    .update({
      monthly_budget: monthlyBudget,
      target_cpa: targetCpa,
      target_roas: targetRoas,
    })
    .eq('id', accountId);

  if (error) {
    return { ok: false, error: error.message };
  }

  revalidatePath('/dashboard');
  revalidatePath(`/dashboard/${accountId}`);
  return { ok: true };
}

export async function rerunAccountAudit(
  accountId: string
): Promise<{ ok: boolean; findingsCount?: number; error?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { ok: false, error: 'Session expired. Please sign in again.' };
  }

  const [{ data: account, error: accErr }, { data: importsData, error: impErr }] =
    await Promise.all([
      supabase
        .from('accounts')
        .select('id, name, monthly_budget, target_cpa, target_roas')
        .eq('id', accountId)
        .single(),
      supabase
        .from('data_imports')
        .select('id, report_type, total_cost, created_at')
        .eq('account_id', accountId)
        .order('created_at', { ascending: false }),
    ]);

  if (accErr || !account) {
    return { ok: false, error: accErr?.message ?? 'Client account not found.' };
  }
  if (impErr) {
    return { ok: false, error: impErr.message };
  }

  const imports = importsData ?? [];
  const latestCampaignImport = imports.find((i) => i.report_type === 'campaigns');
  const latestSearchTermImport = imports.find((i) => i.report_type === 'search_terms');

  if (!latestCampaignImport && !latestSearchTermImport) {
    return { ok: false, error: 'No CSV imports found to audit yet.' };
  }

  const [campaignsRes, searchTermsRes] = await Promise.all([
    latestCampaignImport
      ? supabase
          .from('campaign_metrics')
          .select(
            'campaign_name, campaign_status, campaign_type, impressions, clicks, ctr, avg_cpc, cost, conversions, cost_per_conversion, conversion_rate, conversion_value, roas, search_impr_share, search_lost_is_budget, search_lost_is_rank'
          )
          .eq('import_id', latestCampaignImport.id)
      : Promise.resolve({ data: [] }),
    latestSearchTermImport
      ? supabase
          .from('search_term_metrics')
          .select(
            'search_term, match_type, added_excluded, campaign_name, ad_group_name, impressions, clicks, ctr, avg_cpc, cost, conversions, cost_per_conversion, conversion_rate, conversion_value'
          )
          .eq('import_id', latestSearchTermImport.id)
      : Promise.resolve({ data: [] }),
  ]);

  const ctx = {
    accountName: account.name,
    monthlyBudget: Number(account.monthly_budget ?? 0),
    targetCpa: Number(account.target_cpa ?? 75),
    targetRoas: account.target_roas !== null ? Number(account.target_roas) : 3.0,
  };

  const parsedCampaigns: ParsedCampaignRow[] = (campaignsRes.data ?? []).map((c) => ({
    campaignName: c.campaign_name,
    campaignStatus: c.campaign_status ?? 'Unknown',
    campaignType: c.campaign_type ?? 'Unknown',
    impressions: Number(c.impressions ?? 0),
    clicks: Number(c.clicks ?? 0),
    ctr: Number(c.ctr ?? 0),
    avgCpc: Number(c.avg_cpc ?? 0),
    cost: Number(c.cost ?? 0),
    conversions: Number(c.conversions ?? 0),
    costPerConversion: c.cost_per_conversion !== null ? Number(c.cost_per_conversion) : null,
    conversionRate: Number(c.conversion_rate ?? 0),
    conversionValue: Number(c.conversion_value ?? 0),
    roas: c.roas !== null ? Number(c.roas) : null,
    searchImprShare: c.search_impr_share !== null ? Number(c.search_impr_share) : null,
    searchLostIsBudget: c.search_lost_is_budget !== null ? Number(c.search_lost_is_budget) : null,
    searchLostIsRank: c.search_lost_is_rank !== null ? Number(c.search_lost_is_rank) : null,
  }));

  const parsedTerms: ParsedSearchTermRow[] = (searchTermsRes.data ?? []).map((t) => ({
    searchTerm: t.search_term,
    matchType: t.match_type ?? 'Unknown',
    addedExcluded: t.added_excluded ?? 'None',
    campaignName: t.campaign_name ?? 'Unknown Campaign',
    adGroupName:
      !t.ad_group_name || t.ad_group_name === 'Unknown Ad Group' ? '' : t.ad_group_name,
    impressions: Number(t.impressions ?? 0),
    clicks: Number(t.clicks ?? 0),
    ctr: Number(t.ctr ?? 0),
    avgCpc: Number(t.avg_cpc ?? 0),
    cost: Number(t.cost ?? 0),
    conversions: Number(t.conversions ?? 0),
    costPerConversion: t.cost_per_conversion !== null ? Number(t.cost_per_conversion) : null,
    conversionRate: Number(t.conversion_rate ?? 0),
    conversionValue: Number(t.conversion_value ?? 0),
  }));

  const campaignFindings = latestCampaignImport
    ? auditCampaigns(parsedCampaigns, ctx, Number(latestCampaignImport.total_cost ?? 0))
    : [];

  const searchTermFindings = latestSearchTermImport
    ? auditSearchTerms(parsedTerms, ctx)
    : [];

  // Replace only open findings so resolved/dismissed history stays intact
  const { error: deleteErr } = await supabase
    .from('audit_findings')
    .delete()
    .eq('account_id', accountId)
    .eq('status', 'open');

  if (deleteErr) {
    return { ok: false, error: deleteErr.message };
  }

  const rowsToInsert = [
    ...campaignFindings.map((f) => ({
      account_id: accountId,
      import_id: latestCampaignImport!.id,
      severity: f.severity,
      category: f.category,
      title: f.title,
      description: f.description,
      recommended_action: f.recommendedAction,
      entity_name: f.entityName,
      estimated_monthly_impact: f.estimatedMonthlyImpact,
      metric_value: f.metricValue,
      status: 'open' as const,
    })),
    ...searchTermFindings.map((f) => ({
      account_id: accountId,
      import_id: latestSearchTermImport!.id,
      severity: f.severity,
      category: f.category,
      title: f.title,
      description: f.description,
      recommended_action: f.recommendedAction,
      entity_name: f.entityName,
      estimated_monthly_impact: f.estimatedMonthlyImpact,
      metric_value: f.metricValue,
      status: 'open' as const,
    })),
  ];

  if (rowsToInsert.length > 0) {
    const { error: insertErr } = await supabase.from('audit_findings').insert(rowsToInsert);
    if (insertErr) {
      return { ok: false, error: insertErr.message };
    }
  }

  await Promise.all([
    latestCampaignImport
      ? supabase
          .from('data_imports')
          .update({ findings_count: campaignFindings.length })
          .eq('id', latestCampaignImport.id)
      : Promise.resolve(),
    latestSearchTermImport
      ? supabase
          .from('data_imports')
          .update({ findings_count: searchTermFindings.length })
          .eq('id', latestSearchTermImport.id)
      : Promise.resolve(),
  ]);

  revalidatePath('/dashboard');
  revalidatePath(`/dashboard/${accountId}`);

  return { ok: true, findingsCount: rowsToInsert.length };
}