import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import CsvUploader, { type AccountOption } from '@/components/upload/CsvUploader';

export default async function UploadPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const [{ data: accountsData }, { data: recentImports }] = await Promise.all([
    supabase
      .from('accounts')
      .select('id, name, customer_id, monthly_budget, target_cpa, target_roas')
      .order('name', { ascending: true }),
    supabase
      .from('data_imports')
      .select(
        'id, account_id, report_type, file_name, row_count, total_cost, total_conversions, findings_count, created_at'
      )
      .order('created_at', { ascending: false })
      .limit(8),
  ]);

  const accounts: AccountOption[] = (accountsData ?? []).map((a) => ({
    id: a.id,
    name: a.name,
    customer_id: a.customer_id,
    monthly_budget: Number(a.monthly_budget ?? 0),
    target_cpa: Number(a.target_cpa ?? 75),
    target_roas: a.target_roas !== null ? Number(a.target_roas) : 3.0,
  }));

  const accountNameById = new Map(accounts.map((a) => [a.id, a.name]));

  return (
    <div className="space-y-8">
      {/* Page Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-dfy-blue">
            Data Ingestion &amp; Automated Audit
          </p>
          <h1 className="mt-1 text-2xl font-bold text-dfy-navy">
            Import Google Ads Report
          </h1>
          <p className="mt-1 text-sm text-dfy-muted">
            Upload a Campaigns or Search Terms CSV to log client metrics and automatically surface wasted spend, Lost IS bottlenecks, and keyword promotions.
          </p>
        </div>

        <Link
          href="/dashboard"
          className="text-xs font-semibold text-dfy-blue transition hover:text-dfy-navy"
        >
          ← Back to Accounts
        </Link>
      </div>

      {/* Main Uploader + Live Audit Results */}
      <CsvUploader initialAccounts={accounts} />

      {/* Recent Import History */}
      <section className="rounded-2xl border border-dfy-border bg-white shadow-sm overflow-hidden">
        <div className="border-b border-dfy-border bg-dfy-tint px-6 py-3.5">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-dfy-navy">
            Recent CSV Imports
          </h2>
        </div>

        {recentImports && recentImports.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-dfy-border bg-dfy-surface text-[11px] font-semibold uppercase tracking-wide text-dfy-subtle">
                  <th className="px-6 py-3">Client</th>
                  <th className="px-4 py-3">Report Type</th>
                  <th className="px-4 py-3">File</th>
                  <th className="px-4 py-3 text-right">Rows</th>
                  <th className="px-4 py-3 text-right">Spend</th>
                  <th className="px-4 py-3 text-right">Conv.</th>
                  <th className="px-6 py-3 text-right">Findings</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-dfy-border/70">
                {recentImports.map((imp) => (
                  <tr key={imp.id} className="hover:bg-dfy-surface/70">
                    <td className="px-6 py-3.5 font-semibold text-dfy-navy">
                      {accountNameById.get(imp.account_id) ?? 'Unknown Client'}
                    </td>
                    <td className="px-4 py-3.5">
                      <span className="rounded-full bg-dfy-tint px-2.5 py-0.5 text-xs font-medium text-dfy-navy">
                        {imp.report_type === 'campaigns' ? 'Campaigns' : 'Search Terms'}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-xs text-dfy-muted">{imp.file_name}</td>
                    <td className="px-4 py-3.5 text-right text-dfy-muted">
                      {imp.row_count.toLocaleString()}
                    </td>
                    <td className="px-4 py-3.5 text-right font-medium text-dfy-navy">
                      ${Number(imp.total_cost).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </td>
                    <td className="px-4 py-3.5 text-right text-dfy-navy">
                      {Number(imp.total_conversions).toLocaleString()}
                    </td>
                    <td className="px-6 py-3.5 text-right">
                      <span className="rounded-full bg-dfy-navy px-2.5 py-0.5 text-xs font-semibold text-dfy-sky">
                        {imp.findings_count}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="px-6 py-8 text-center text-sm text-dfy-muted">
            No reports imported yet. Drop a Google Ads Campaigns or Search Terms CSV above to run your first automated audit.
          </div>
        )}
      </section>
    </div>
  );
}