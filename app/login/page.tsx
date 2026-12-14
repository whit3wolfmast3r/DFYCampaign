import { signIn } from './actions';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;

  return (
    <main className="flex min-h-screen items-center justify-center bg-neutral-50 p-6">
      <div className="w-full max-w-sm space-y-6 rounded-xl border border-neutral-200 bg-white p-8 shadow-sm">
        <div className="space-y-1 text-center">
          <div className="mx-auto mb-3 inline-flex rounded-lg bg-neutral-900 px-3 py-1 text-xs font-semibold tracking-wider text-white">
            DFYCAMPAIGN
          </div>
          <h1 className="text-xl font-semibold text-neutral-900">
            Google Ads Audit Hub
          </h1>
          <p className="text-sm text-neutral-500">
            Sign in with your DFYCampaign account
          </p>
        </div>

        {error && (
          <div className="rounded-lg bg-red-50 p-3 text-xs text-red-700">
            {error}
          </div>
        )}

        <form action={signIn} className="space-y-4">
          <label className="block space-y-1 text-sm">
            <span className="font-medium text-neutral-700">Email</span>
            <input
              name="email"
              type="email"
              required
              placeholder="you@dfycampaign.com"
              className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-neutral-900"
            />
          </label>

          <label className="block space-y-1 text-sm">
            <span className="font-medium text-neutral-700">Password</span>
            <input
              name="password"
              type="password"
              required
              className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-neutral-900"
            />
          </label>

          <button
            type="submit"
            className="w-full rounded-lg bg-neutral-900 py-2.5 text-sm font-medium text-white transition hover:bg-neutral-800"
          >
            Sign In
          </button>
        </form>
      </div>
    </main>
  );
}