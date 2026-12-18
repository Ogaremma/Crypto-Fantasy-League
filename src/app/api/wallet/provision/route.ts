import { NextResponse } from 'next/server';
import { isSupabaseConfigured } from '@/lib/config';
import { getCurrentProfile, getCurrentUser } from '@backend/auth/guards';
import { getWalletProviderState } from '@backend/wallet/provider';
import { provisionInAppWalletForUser } from '@backend/wallet/service';

export async function GET() {
  const provider = getWalletProviderState();
  return NextResponse.json({
    provider: provider.provider,
    configured: provider.configured,
    signingEnabled: provider.signingEnabled,
    chainId: provider.chainId,
    externalWalletConnectRequired: provider.externalWalletConnectRequired,
    swapsSupported: provider.swapsSupported,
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
  if (!user.email_confirmed_at) {
    return NextResponse.json({ error: 'Verify your email before provisioning a wallet.' }, { status: 403 });
  }

  const profile = await getCurrentProfile();
  if (!profile || profile.status !== 'active') {
    return NextResponse.json({ error: 'Account is not active.' }, { status: 403 });
  }

  const result = await provisionInAppWalletForUser(user.id);

  if (result.status === 'ready') {
    return NextResponse.json({
      status: 'ready',
      chainId: result.chainId,
      provider: result.provider,
      address: result.address,
      wallet: result.wallet,
      message: result.message,
    });
  }

  if (result.status === 'not_configured') {
    return NextResponse.json(
      {
        status: 'not_configured',
        chainId: result.chainId,
        provider: result.provider,
        wallet: result.wallet,
        message: result.message,
      },
      { status: 503 }
    );
  }

  if (result.status === 'integration_pending') {
    return NextResponse.json(
      {
        status: 'integration_pending',
        chainId: result.chainId,
        provider: result.provider,
        message: result.message,
      },
      { status: 501 }
    );
  }

  return NextResponse.json(
    {
      status: 'error',
      message: result.message,
    },
    { status: 500 }
  );
}
