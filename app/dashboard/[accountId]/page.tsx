import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import ClientAuditWorkspace, {
  type AuditFindingItem,
  type CampaignMetricItem,
  type ImportHistoryItem,
  type SearchTermMetricItem,
} from '@/components/dashboard/ClientAuditWorkspace';

function formatMoney(val: number, decimals = 2): string {
  return `$${val.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

export default async function ClientAuditPage({
  params,
}: {
  params: Promise<{ accountId: string }>;
}) {
  const { accountId } = await params;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const [{ data: account }, { data: importsData }, { data: findingsData }] = await Promise.all([
    supabase
      .from('accounts')
      .select('id, name, customer_id, monthly_budget, target_cpa, target_roas')
      .eq('id', accountId)
      .single(),
    supabase
      .from('data_imports')
      .select(
        'id, report_type, file_name, date_range_label, row_count, total_impressions, total_clicks, total_cost, total_conversions, total_conversion_value, findings_count, created_at'
      )
      .eq('account_id', accountId)
      .order('created_at', { ascending: false }),
    supabase
      .from('audit_findings')
      .select(
        'id, severity, category, title, description, recommended_action, entity_name, estimated_monthly_impact, metric_value, status, created_at'
      )
      .eq('account_id', accountId)
      .order('created_at', { ascending: false }),
  ]);

  if (!account) {
    notFound();
  }

  const imports = (importsData ?? []).map((imp) => ({
    ...imp,
    total_cost: Number(imp.total_cost ?? 0),
    total_conversions: Number(imp.total_conversions ?? 0),
    total_conversion_value: Number(imp.total_conversion_value ?? 0),
  })) as (ImportHistoryItem & {
    total_impressions: number;
    total_clicks: number;
    total_conversion_value: number;
  })[];

  const latestCampaignImport = imports.find((i) => i.report_type === 'campaigns');
  const latestSearchTermImport = imports.find((i) => i.report_type === 'search_terms');

  const [campaignsRes, searchTermsRes] = await Promise.all([
    latestCampaignImport
      ? supabase
          .from('campaign_metrics')
          .select(
            'id, campaign_name, campaign_status, campaign_type, impressions, clicks, ctr, avg_cpc, cost, conversions, cost_per_conversion, conversion_rate, conversion_value, roas, search_impr_share, search_lost_is_budget, search_lost_is_rank'
          )
          .eq('import_id', latestCampaignImport.id)
      : Promise.resolve({ data: [] }),
    latestSearchTermImport
      ? supabase
          .from('search_term_metrics')
          .select(
            'id, search_term, match_type, added_excluded, campaign_name, ad_group_name, impressions, clicks, ctr, avg_cpc, cost, conversions, cost_per_conversion, conversion_rate, conversion_value'
          )
          .eq('import_id', latestSearchTermImport.id)
      : Promise.resolve({ data: [] }),
  ]);

  const campaigns: CampaignMetricItem[] = (campaignsRes.data ?? []).map((c) => ({
    ...c,
    ctr: Number(c.ctr ?? 0),
    avg_cpc: Number(c.avg_cpc ?? 0),
    cost: Number(c.cost ?? 0),
    conversions: Number(c.conversions ?? 0),
    cost_per_conversion: c.cost_per_conversion !== null ? Number(c.cost_per_conversion) : null,
    conversion_rate: Number(c.conversion_rate ?? 0),
    conversion_value: Number(c.conversion_value ?? 0),
    roas: c.roas !== null ? Number(c.roas) : null,
    search_impr_share: c.search_impr_share !== null ? Number(c.search_impr_share) : null,
    search_lost_is_budget: c.search_lost_is_budget !== null ? Number(c.search_lost_is_budget) : null,
    search_lost_is_rank: c.search_lost_is_rank !== null ? Number(c.search_lost_is_rank) : null,
  }));

  const searchTerms: SearchTermMetricItem[] = (searchTermsRes.data ?? []).map((t) => ({
    ...t,
    ctr: Number(t.ctr ?? 0),
    avg_cpc: Number(t.avg_cpc ?? 0),
    cost: Number(t.cost ?? 0),
    conversions: Number(t.conversions ?? 0),
    cost_per_conversion: t.cost_per_conversion !== null ? Number(t.cost_per_conversion) : null,
    conversion_rate: Number(t.conversion_rate ?? 0),
    conversion_value: Number(t.conversion_value ?? 0),
  }));

  const findings: AuditFindingItem[] = (findingsData ?? []).map((f) => ({
    ...f,
    estimated_monthly_impact: Number(f.estimated_monthly_impact ?? 0),
  })) as AuditFindingItem[];

  const monthlyBudget = Number(account.monthly_budget ?? 0);
  const targetCpa = Number(account.target_cpa ?? 75);
  const targetRoas = Number(account.target_roas ?? 3.0);

  const primaryImport = latestCampaignImport ?? latestSearchTermImport;
  const spend = primaryImport ? primaryImport.total_cost : 0;
  const clicks = primaryImport ? Number(primaryImport.total_clicks ?? 0) : 0;
  const conversions = primaryImport ? primaryImport.total_conversions : 0;
  const convValue = primaryImport ? primaryImport.total_conversion_value : 0;

  const actualCpa = conversions > 0 ? spend / conversions : null;
  const cvr = clicks > 0 ? (conversions / clicks) * 100 : 0;
  const roas = spend > 0 && convValue > 0 ? convValue / spend : null;
  const pacingPct = monthlyBudget > 0 ? Math.round((spend / monthlyBudget) * 100) : 0;

  const openFindings = findings.filter((f) => f.status === 'open');
  const openImpact = openFindings.reduce((sum, f) => sum + f.estimated_monthly_impact, 0);

  return (
    <div className="space-y-8">
      {/* Client Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <Link
            href="/dashboard"
            className="text-xs font-semibold text-dfy-blue transition hover:text-dfy-navy"
          >
            ← Back to All Accounts
          </Link>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold text-dfy-navy">{account.name}</h1>
            <span className="rounded-full bg-dfy-tint px-3 py-0.5 text-xs font-semibold text-dfy-navy border border-dfy-border">
              CID {account.customer_id}
            </span>
          </div>
          <p className="mt-1 text-xs text-dfy-muted">
            {primaryImport?.date_range_label
              ? `Latest report window: ${primaryImport.date_range_label}`
              : 'Upload a Campaigns and Search Terms CSV to populate all optimization tables.'}
          </p>
        </div>

        <Link
          href="/upload"
          className="inline-flex items-center justify-center rounded-xl bg-dfy-blue px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-dfy-blue-hover"
        >
          + Upload Fresh CSV
        </Link>
      </div>

      {/* Client KPI Summary Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-2xl border border-dfy-border bg-white p-4 shadow-sm">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-dfy-subtle">
            Spend / Budget
          </p>
          <p className="mt-1.5 text-xl font-bold text-dfy-navy">{formatMoney(spend)}</p>
          <p className="mt-1 text-xs text-dfy-muted">
            {pacingPct}% of {formatMoney(monthlyBudget, 0)}
          </p>
        </div>

        <div className="rounded-2xl border border-dfy-border bg-white p-4 shadow-sm">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-dfy-subtle">
            Conversions &amp; CVR
          </p>
          <p className="mt-1.5 text-xl font-bold text-dfy-navy">
            {conversions.toLocaleString()}
          </p>
          <p className="mt-1 text-xs text-dfy-muted">
            {cvr.toFixed(2)}% CVR · {clicks.toLocaleString()} clicks
          </p>
        </div>

        <div className="rounded-2xl border border-dfy-border bg-white p-4 shadow-sm">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-dfy-subtle">
            Actual CPA
          </p>
          <p
            className={`mt-1.5 text-xl font-bold ${
              actualCpa !== null && actualCpa > targetCpa * 1.15
                ? 'text-red-600'
                : actualCpa !== null && actualCpa <= targetCpa
                  ? 'text-emerald-700'
                  : 'text-dfy-navy'
            }`}
          >
            {actualCpa !== null ? formatMoney(actualCpa) : '—'}
          </p>
          <p className="mt-1 text-xs text-dfy-muted">Target: {formatMoney(targetCpa)}</p>
        </div>

        <div className="rounded-2xl border border-dfy-border bg-white p-4 shadow-sm">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-dfy-subtle">
            Blended ROAS
          </p>
          <p className="mt-1.5 text-xl font-bold text-dfy-navy">
            {roas !== null ? `${roas.toFixed(2)}x` : '—'}
          </p>
          <p className="mt-1 text-xs text-dfy-muted">Target: {targetRoas.toFixed(1)}x</p>
        </div>

        <div className="rounded-2xl border border-dfy-navy-mid bg-dfy-navy p-4 text-white shadow-sm">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-dfy-sky">
            Open Impact
          </p>
          <p className="mt-1.5 text-xl font-bold text-white">{formatMoney(openImpact)}</p>
          <p className="mt-1 text-xs text-dfy-sky/80">
            {openFindings.length} open {openFindings.length === 1 ? 'action' : 'actions'}
          </p>
        </div>
      </div>

      {/* Interactive Tabs Workspace */}
      <ClientAuditWorkspace
        accountId={account.id}
        accountName={account.name}
        monthlyBudget={monthlyBudget}
        targetCpa={targetCpa}
        targetRoas={targetRoas}
        initialFindings={findings}
        campaigns={campaigns}
        searchTerms={searchTerms}
        imports={imports}
      />
    </div>
  );
}