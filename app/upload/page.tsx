import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import CsvUploader from '@/components/upload/CsvUploader';
import type { UploadAccountOption } from '@/app/upload/actions';

export default async function UploadPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const { data } = await supabase
    .from('accounts')
    .select('id, name, customer_id, monthly_budget, target_cpa, target_roas')
    .order('name', { ascending: true });

  const initialAccounts: UploadAccountOption[] = (data ?? []).map((a) => ({
    id: a.id,
    name: a.name,
    customer_id: a.customer_id ?? '',
    monthly_budget: Number(a.monthly_budget ?? 3000),
    target_cpa: Number(a.target_cpa ?? 75),
    target_roas: Number(a.target_roas ?? 3),
  }));

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wider text-dfy-blue">
          Google Ads Ingestion Engine
        </p>
        <h1 className="mt-1 text-2xl font-bold text-dfy-navy">
          Import Client or MCC Reports
        </h1>
        <p className="mt-1 text-sm text-dfy-muted">
          Drop a single-client CSV or a multi-account MCC export (with Account Name &amp; Customer ID) to parse, auto-route clients, and run audits in one shot.
        </p>
      </div>

      <CsvUploader initialAccounts={initialAccounts} />
    </div>
  );
}