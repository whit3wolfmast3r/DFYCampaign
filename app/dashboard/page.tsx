import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';

interface AccountRow {
  id: string;
  name: string;
  customer_id: string;
  monthly_budget: number | null;
  target_cpa: number | null;
  target_roas: number | null;
}

interface ImportRow {
  id: string;
  account_id: string;
  report_type: 'campaigns' | 'search_terms';
  date_range_label: string | null;
  total_cost: number;
  total_conversions: number;
  total_conversion_value: number;
  created_at: string;
}

interface FindingRow {
  id: string;
  account_id: string;
  severity: 'critical' | 'warning' | 'opportunity';
  category: string;
  title: string;
  entity_name: string;
  estimated_monthly_impact: number;
  metric_value: string | null;
  status: string;
}

function formatMoney(val: number, decimals = 2): string {
  return `$${val.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

export default async function DashboardPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const [
    { data: accountsData, error: accountsError },
    { data: importsData },
    { data: findingsData },
  ] = await Promise.all([
    supabase
      .from('accounts')
      .select('id, name, customer_id, monthly_budget, target_cpa, target_roas')
      .order('name', { ascending: true }),
    supabase
      .from('data_imports')
      .select(
        'id, account_id, report_type, date_range_label, total_cost, total_conversions, total_conversion_value, created_at'
      )
      .order('created_at', { ascending: false }),
    supabase
      .from('audit_findings')
      .select(
        'id, account_id, severity, category, title, entity_name, estimated_monthly_impact, metric_value, status'
      )
      .eq('status', 'open'),
  ]);

  const accounts = (accountsData ?? []) as AccountRow[];
  const imports = (importsData ?? []) as ImportRow[];
  const openFindings = (findingsData ?? []) as FindingRow[];

  // Pick each account's latest Campaigns import (fall back to latest Search Terms if none yet)
  const latestImportByAccount = new Map<string, ImportRow>();
  for (const imp of imports) {
    const existing = latestImportByAccount.get(imp.account_id);
    if (!existing) {
      latestImportByAccount.set(imp.account_id, imp);
    } else if (existing.report_type !== 'campaigns' && imp.report_type === 'campaigns') {
      latestImportByAccount.set(imp.account_id, imp);
    }
  }

  const findingsByAccount = new Map<string, FindingRow[]>();
  for (const f of openFindings) {
    const list = findingsByAccount.get(f.account_id) ?? [];
    list.push(f);
    findingsByAccount.set(f.account_id, list);
  }

  const accountNameById = new Map(accounts.map((a) => [a.id, a.name]));

  // Portfolio roll-up KPIs
  let portfolioBudget = 0;
  let portfolioSpend = 0;
  let portfolioConversions = 0;

  const enrichedAccounts = accounts.map((acc) => {
    const budget = Number(acc.monthly_budget ?? 0);
    const targetCpa = Number(acc.target_cpa ?? 75);
    const latest = latestImportByAccount.get(acc.id);
    const spend = latest ? Number(latest.total_cost ?? 0) : 0;
    const conversions = latest ? Number(latest.total_conversions ?? 0) : 0;
    const actualCpa = conversions > 0 ? spend / conversions : null;
    const pacingPct = budget > 0 ? Math.round((spend / budget) * 100) : 0;

    portfolioBudget += budget;
    portfolioSpend += spend;
    portfolioConversions += conversions;

    const accFindings = findingsByAccount.get(acc.id) ?? [];
    const critical = accFindings.filter((f) => f.severity === 'critical').length;
    const warning = accFindings.filter((f) => f.severity === 'warning').length;
    const opportunity = accFindings.filter((f) => f.severity === 'opportunity').length;
    const impact = accFindings.reduce(
      (sum, f) => sum + Number(f.estimated_monthly_impact ?? 0),
      0
    );

    return {
      ...acc,
      budget,
      targetCpa,
      spend,
      conversions,
      actualCpa,
      pacingPct,
      hasData: Boolean(latest),
      latestReportType: latest?.report_type ?? null,
      critical,
      warning,
      opportunity,
      impact,
    };
  });

  const totalCritical = openFindings.filter((f) => f.severity === 'critical').length;
  const totalWarning = openFindings.filter((f) => f.severity === 'warning').length;
  const totalOpportunity = openFindings.filter((f) => f.severity === 'opportunity').length;
  const totalImpact = openFindings.reduce(
    (sum, f) => sum + Number(f.estimated_monthly_impact ?? 0),
    0
  );

  const severityOrder = { critical: 0, warning: 1, opportunity: 2 };
  const topPriorityFindings = [...openFindings]
    .sort((a, b) => {
      if (severityOrder[a.severity] !== severityOrder[b.severity]) {
        return severityOrder[a.severity] - severityOrder[b.severity];
      }
      return Number(b.estimated_monthly_impact) - Number(a.estimated_monthly_impact);
    })
    .slice(0, 5);

  const portfolioPacing =
    portfolioBudget > 0 ? Math.round((portfolioSpend / portfolioBudget) * 100) : 0;

  return (
    <div className="space-y-8">
      {/* Header Row */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-dfy-blue">
            Portfolio Command Center
          </p>
          <h1 className="mt-1 text-2xl font-bold text-dfy-navy">
            DFYCampaign Client Accounts
          </h1>
          <p className="mt-1 text-sm text-dfy-muted">
            Monitor Google Ads spend pacing, CPA targets, and prioritized optimization leaks across every client.
          </p>
        </div>

        <Link
          href="/upload"
          className="inline-flex items-center justify-center rounded-xl bg-dfy-blue px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-dfy-blue-hover"
        >
          + Import CSV Report
        </Link>
      </div>

      {accountsError && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          Database error: {accountsError.message}
        </div>
      )}

      {/* Portfolio KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-dfy-border bg-white p-5 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wide text-dfy-subtle">
            Managed Monthly Budget
          </p>
          <p className="mt-2 text-2xl font-bold text-dfy-navy">
            {formatMoney(portfolioBudget, 0)}
          </p>
          <p className="mt-1 text-xs text-dfy-muted">
            Across {accounts.length} active client {accounts.length === 1 ? 'account' : 'accounts'}
          </p>
        </div>

        <div className="rounded-2xl border border-dfy-border bg-white p-5 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wide text-dfy-subtle">
            Latest Imported Spend
          </p>
          <p className="mt-2 text-2xl font-bold text-dfy-navy">
            {formatMoney(portfolioSpend)}
          </p>
          <p className="mt-1 text-xs text-dfy-muted">
            {portfolioPacing}% of monthly budget · {portfolioConversions.toLocaleString()} conv.
          </p>
        </div>

        <div className="rounded-2xl border border-dfy-border bg-white p-5 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wide text-dfy-subtle">
            Open Optimization Alerts
          </p>
          <div className="mt-2 flex items-baseline gap-2">
            <p className="text-2xl font-bold text-dfy-navy">{openFindings.length}</p>
            <span className="text-xs font-semibold text-red-600">
              {totalCritical} critical
            </span>
          </div>
          <p className="mt-1 text-xs text-dfy-muted">
            {totalWarning} warnings · {totalOpportunity} scale wins
          </p>
        </div>

        <div className="rounded-2xl border border-dfy-navy-mid bg-dfy-navy p-5 text-white shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wide text-dfy-sky">
            Est. Monthly Impact
          </p>
          <p className="mt-2 text-2xl font-bold text-white">
            {formatMoney(totalImpact)}
          </p>
          <p className="mt-1 text-xs text-dfy-sky/80">
            Recoverable waste &amp; budget scale upside
          </p>
        </div>
      </div>

      {/* Client Accounts Table */}
      <section className="overflow-hidden rounded-2xl border border-dfy-border bg-white shadow-sm">
        <div className="flex items-center justify-between border-b border-dfy-border bg-dfy-tint px-6 py-3.5">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-dfy-navy">
            Client Performance &amp; Audit Status
          </h2>
          <span className="text-xs text-dfy-muted">
            Click any client to inspect campaigns, search terms &amp; fixes
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-dfy-border bg-dfy-surface text-[11px] font-semibold uppercase tracking-wide text-dfy-subtle">
                <th className="px-6 py-3.5">Client Account</th>
                <th className="px-4 py-3.5">Budget Pacing</th>
                <th className="px-4 py-3.5 text-right">Imported Spend</th>
                <th className="px-4 py-3.5 text-right">Conv.</th>
                <th className="px-4 py-3.5 text-right">CPA / Target</th>
                <th className="px-4 py-3.5">Open Audit Alerts</th>
                <th className="px-6 py-3.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-dfy-border/70">
              {enrichedAccounts.map((acc) => {
                const cpaOverTarget =
                  acc.actualCpa !== null && acc.targetCpa > 0 && acc.actualCpa > acc.targetCpa * 1.15;
                const cpaHealthy =
                  acc.actualCpa !== null && acc.targetCpa > 0 && acc.actualCpa <= acc.targetCpa;

                return (
                  <tr key={acc.id} className="transition hover:bg-dfy-surface/80">
                    <td className="px-6 py-4">
                      <Link
                        href={`/dashboard/${acc.id}`}
                        className="font-semibold text-dfy-navy transition hover:text-dfy-blue"
                      >
                        {acc.name}
                      </Link>
                      <p className="mt-0.5 text-xs text-dfy-subtle">{acc.customer_id}</p>
                    </td>

                    <td className="px-4 py-4">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-dfy-navy">
                          {formatMoney(acc.budget, 0)}
                        </span>
                        <span className="text-dfy-subtle">{acc.pacingPct}%</span>
                      </div>
                      <div className="mt-1.5 h-1.5 w-28 overflow-hidden rounded-full bg-dfy-tint">
                        <div
                          className={`h-full rounded-full ${
                            acc.pacingPct > 105
                              ? 'bg-red-500'
                              : acc.pacingPct >= 75
                                ? 'bg-dfy-blue'
                                : 'bg-dfy-cyan'
                          }`}
                          style={{ width: `${Math.min(acc.pacingPct, 100)}%` }}
                        />
                      </div>
                    </td>

                    <td className="px-4 py-4 text-right font-semibold text-dfy-navy">
                      {formatMoney(acc.spend)}
                    </td>

                    <td className="px-4 py-4 text-right font-medium text-dfy-navy">
                      {acc.conversions.toLocaleString()}
                    </td>

                    <td className="px-4 py-4 text-right">
                      <span
                        className={`font-semibold ${
                          cpaOverTarget
                            ? 'text-red-600'
                            : cpaHealthy
                              ? 'text-emerald-700'
                              : 'text-dfy-navy'
                        }`}
                      >
                        {acc.actualCpa !== null ? formatMoney(acc.actualCpa) : '—'}
                      </span>
                      <p className="text-[11px] text-dfy-subtle">
                        Target {formatMoney(acc.targetCpa, 0)}
                      </p>
                    </td>

                    <td className="px-4 py-4">
                      {acc.critical + acc.warning + acc.opportunity > 0 ? (
                        <div className="flex flex-wrap gap-1.5">
                          {acc.critical > 0 && (
                            <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-[11px] font-semibold text-red-700">
                              {acc.critical} Critical
                            </span>
                          )}
                          {acc.warning > 0 && (
                            <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
                              {acc.warning} Warn
                            </span>
                          )}
                          {acc.opportunity > 0 && (
                            <span className="rounded-full bg-blue-100 px-2.5 py-0.5 text-[11px] font-semibold text-dfy-blue">
                              {acc.opportunity} Win
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-xs text-dfy-subtle">
                          {acc.hasData ? 'All clear' : 'Awaiting CSV'}
                        </span>
                      )}
                    </td>

                    <td className="px-6 py-4 text-right">
                      <Link
                        href={`/dashboard/${acc.id}`}
                        className="inline-flex items-center rounded-lg border border-dfy-border bg-white px-3 py-1.5 text-xs font-semibold text-dfy-navy transition hover:border-dfy-blue hover:text-dfy-blue"
                      >
                        Open Audit →
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Top Cross-Account Priority Findings */}
      {topPriorityFindings.length > 0 && (
        <section className="rounded-2xl border border-dfy-border bg-white p-6 shadow-sm">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-dfy-navy">
                Highest-Impact Actions Across All Accounts
              </h2>
              <p className="text-xs text-dfy-muted">
                Ranked by severity and estimated monthly dollar impact.
              </p>
            </div>
          </div>

          <div className="mt-4 divide-y divide-dfy-border/70">
            {topPriorityFindings.map((finding) => (
              <div
                key={finding.id}
                className="flex flex-col gap-2 py-3.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex items-start gap-3">
                  <span
                    className={`mt-0.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase ${
                      finding.severity === 'critical'
                        ? 'bg-red-100 text-red-700'
                        : finding.severity === 'warning'
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-blue-100 text-dfy-blue'
                    }`}
                  >
                    {finding.severity}
                  </span>
                  <div>
                    <p className="text-sm font-semibold text-dfy-navy">{finding.title}</p>
                    <p className="text-xs text-dfy-muted">
                      {accountNameById.get(finding.account_id) ?? 'Client'} ·{' '}
                      {finding.metric_value ?? finding.entity_name}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-4">
                  <span className="text-xs font-semibold text-dfy-navy">
                    {formatMoney(Number(finding.estimated_monthly_impact))} impact
                  </span>
                  <Link
                    href={`/dashboard/${finding.account_id}`}
                    className="text-xs font-semibold text-dfy-blue hover:text-dfy-navy"
                  >
                    Inspect →
                  </Link>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}