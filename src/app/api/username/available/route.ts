import { NextResponse, type NextRequest } from 'next/server';
import { isSupabaseConfigured } from '@/lib/config';
import { getSupabaseServerClient } from '@backend/supabase/server';
import { usernameSchema } from '@shared/auth/validation';
import { rateLimit } from '@backend/auth/rate-limit';

export async function GET(request: NextRequest) {
  const username = request.nextUrl.searchParams.get('u') ?? '';
  const ip =
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip') ||
    'unknown';

  const limiter = rateLimit(`username-check:${ip}`, 60, 60_000);
  if (!limiter.allowed) {
    return NextResponse.json(
      { available: false, error: 'Too many checks. Please wait a moment.' },
      { status: 429, headers: { 'Retry-After': String(limiter.retryAfterSeconds) } }
    );
  }

  const parsed = usernameSchema.safeParse(username);
  if (!parsed.success) {
    return NextResponse.json({
      available: false,
      reason: 'invalid',
      message: parsed.error.issues[0]?.message ?? 'Invalid username.',
    });
  }

  // In demo mode there is no auth database. This is clearly reported as demo.
  if (!isSupabaseConfigured()) {
    return NextResponse.json({ available: true, demo: true });
  }

  try {
    const supabase = await getSupabaseServerClient();
    const { data, error } = await supabase.rpc('is_username_available', {
      candidate: parsed.data,
    });

    if (error) {
      return NextResponse.json(
        { available: false, error: 'Username check is temporarily unavailable.' },
        { status: 503 }
      );
    }

    return NextResponse.json({ available: Boolean(data) });
  } catch {
    return NextResponse.json(
      { available: false, error: 'Username check is temporarily unavailable.' },
      { status: 503 }
    );
  }
}
