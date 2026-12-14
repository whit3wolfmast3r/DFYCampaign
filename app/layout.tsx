import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Poppins } from 'next/font/google';
import { createClient } from '@/lib/supabase/server';
import './globals.css';

const poppins = Poppins({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-poppins',
});

export const metadata: Metadata = {
  title: 'DFYCampaign | Google Ads Audit Hub',
  description: 'Internal Google Ads reporting, pacing, and audit hub for DFYCampaign.',
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  async function handleSignOut() {
    'use server';
    const supabase = await createClient();
    await supabase.auth.signOut();
    redirect('/login');
  }

  return (
    <html lang="en" className={poppins.variable}>
      <body className="min-h-screen bg-dfy-bg text-dfy-navy font-sans antialiased">
        {user && (
          <header className="bg-dfy-navy text-white border-b border-dfy-navy-mid shadow-sm">
            <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-6">
              <div className="flex items-center gap-8">
                <Link href="/dashboard" className="flex items-center gap-3">
                  <img
                    src="/dfy-logo-white.png"
                    alt="DFYCampaign"
                    className="h-8 w-auto"
                  />
                  <span className="rounded-full bg-dfy-navy-mid px-2.5 py-0.5 text-xs font-medium text-dfy-sky border border-dfy-navy-soft">
                    Ads Hub
                  </span>
                </Link>

                <nav className="flex items-center gap-6 text-sm font-medium">
                  <Link
                    href="/dashboard"
                    className="text-white/90 transition hover:text-dfy-sky"
                  >
                    Accounts
                  </Link>
                  <Link
                    href="/upload"
                    className="text-white/90 transition hover:text-dfy-sky"
                  >
                    Import Report
                  </Link>
                </nav>
              </div>

              <div className="flex items-center gap-4">
                <span className="hidden text-xs text-dfy-sky/80 sm:inline">
                  {user.email}
                </span>
                <form action={handleSignOut}>
                  <button
                    type="submit"
                    className="cursor-pointer rounded-lg border border-dfy-navy-soft bg-dfy-navy-mid px-3.5 py-1.5 text-xs font-medium text-white transition hover:border-dfy-sky hover:bg-dfy-navy-soft"
                  >
                    Sign out
                  </button>
                </form>
              </div>
            </div>
          </header>
        )}

        {user ? (
          <main className="mx-auto max-w-6xl px-6 py-8">{children}</main>
        ) : (
          children
        )}
      </body>
    </html>
  );
}