import { NextResponse } from 'next/server';
import { isSupabaseConfigured } from '@/lib/config';
import { getCurrentUser } from '@backend/auth/guards';
import { getWalletProviderState } from '@backend/wallet/provider';
import { ensureWalletRecord } from '@backend/wallet/service';

export async function GET() {
  const provider = getWalletProviderState();
  return NextResponse.json({
    provider: provider.provider,
    configured: provider.configured,
    missing: provider.missing,
  });
}

export async function POST() {
  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { error: 'Supabase is not configured.' },
      { status: 503 }
    );
  }

  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  const provider = getWalletProviderState();

  if (!provider.configured) {
    const wallet = await ensureWalletRecord(user.id, 'not_configured');
    return NextResponse.json(
      {
        status: 'not_configured',
        wallet,
        message:
          'Embedded wallet provisioning is not configured. Set the Privy environment variables and complete the Supabase asymmetric JWT + Privy custom auth setup.',
      },
      { status: 503 }
    );
  }

  // We deliberately stop here rather than inventing an address or creating a
  // second, unlinked Privy identity. The supported integration must be wired
  // with the server-side Privy credentials and verified JWT exchange.
  return NextResponse.json(
    {
      status: 'integration_pending',
      message:
        'Privy credentials are present, but the server-side custom-auth wallet exchange has not been enabled for this deployment. See docs/privy-integration.md.',
    },
    { status: 501 }
  );
}
