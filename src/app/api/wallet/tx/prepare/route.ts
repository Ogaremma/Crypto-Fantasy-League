import { NextResponse } from 'next/server';
import { getCurrentProfile, getCurrentUser } from '@backend/auth/guards';
import { getSupabaseServerClient } from '@backend/supabase/server';
import { prepareParticipantTxAuthorization, type PrepareTxInput } from '@backend/wallet/tx-authorization';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function parseOperation(raw: unknown): PrepareTxInput | null {
  if (!raw || typeof raw !== 'object') return null;
  const op = raw as Record<string, unknown>;
  switch (op.kind) {
    case 'approveEntry':
    case 'enter':
    case 'claim':
    case 'refund':
      return typeof op.competitionId === 'string' ? { kind: op.kind, competitionId: op.competitionId } : null;
    case 'claimAggregate':
      return { kind: 'claimAggregate' };
    case 'withdraw':
      return typeof op.withdrawalId === 'string' ? { kind: 'withdraw', withdrawalId: op.withdrawalId } : null;
    default:
      return null;
  }
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  if (!user.email_confirmed_at) {
    return NextResponse.json({ error: 'Verify your email before signing transactions.' }, { status: 403 });
  }
  const profile = await getCurrentProfile();
  if (!profile || profile.status !== 'active') {
    return NextResponse.json({ error: 'Account is not active.' }, { status: 403 });
  }
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const operation = parseOperation(body?.operation);
  const passkeyId = typeof body?.passkeyId === 'string' ? body.passkeyId : '';
  if (!operation || !passkeyId) {
    return NextResponse.json({ error: 'Valid passkeyId and operation are required.' }, { status: 400 });
  }

  let mfaAal2 = false;
  if (operation.kind === 'withdraw') {
    const supabase = await getSupabaseServerClient();
    const { data: aal, error: aalErr } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    mfaAal2 = !aalErr && aal?.currentLevel === 'aal2' && aal.nextLevel === 'aal2';
  }

  const res = await prepareParticipantTxAuthorization({
    userId: user.id,
    passkeyId,
    mfaAal2,
    operation,
  });
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status });
  return NextResponse.json(res);
}
