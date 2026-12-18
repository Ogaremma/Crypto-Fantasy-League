interface Env {
  APP_BASE_URL?: string;
  DEPOSIT_WATCHER_SECRET?: string;
}

interface DispatchResult {
  ok: boolean;
  status?: number;
  body?: unknown;
  error?: string;
}

function constantTimeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const bytesA = enc.encode(a);
  const bytesB = enc.encode(b);
  if (bytesA.length !== bytesB.length) return false;
  let diff = 0;
  for (let i = 0; i < bytesA.length; i++) {
    diff |= bytesA[i] ^ bytesB[i];
  }
  return diff === 0;
}

const worker = {
  async scheduled(_controller: unknown, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }) {
    ctx.waitUntil(run(env, false).then(result => {
      if (!result.ok) throw new Error(`Deposit watcher failed (${result.status ?? 'dispatch error'})`);
    }));
  },

  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/health') {
      return new Response('ok');
    }
    if (url.pathname === '/run') {
      const provided = req.headers.get('x-deposit-watcher-secret')?.trim();
      const expected = env.DEPOSIT_WATCHER_SECRET?.trim();
      if (!expected || !provided || !constantTimeEqual(provided, expected)) {
        return new Response(JSON.stringify({ ok: false, error: 'Unauthorized' }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        });
      }
      const modes = url.searchParams.getAll('dryRun');
      if (modes.length !== 1 || !['true', 'false'].includes(modes[0])) {
        return Response.json({ ok: false, error: 'Specify dryRun=true or dryRun=false.' }, { status: 400 });
      }
      const dryRun = modes[0] === 'true';
      const result = await run(env, dryRun);
      return new Response(JSON.stringify(result), {
        status: result.ok ? 200 : result.status ?? 502,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response('Not found', { status: 404 });
  },
};

async function run(env: Env, dryRun: boolean): Promise<DispatchResult> {
  if (!env.APP_BASE_URL || !env.DEPOSIT_WATCHER_SECRET) {
    const error = 'Missing APP_BASE_URL or DEPOSIT_WATCHER_SECRET';
    console.error('[DepositWatcherWorker][ERROR]', JSON.stringify({ error }));
    return { ok: false, error };
  }

  try {
    const endpoint = new URL('/api/internal/deposit-watcher', env.APP_BASE_URL).toString();
    const res = await fetch(endpoint, {
      method: 'POST',
      redirect: 'error',
      headers: {
        'x-deposit-watcher-secret': env.DEPOSIT_WATCHER_SECRET,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ dryRun }),
    });

    const text = await res.text();
    let body: unknown = text;
    try {
      body = JSON.parse(text);
    } catch {
      // keep raw text for diagnostics
    }

    if (!res.ok) {
      const level = res.status === 503 ? '[DepositWatcherWorker][ALERT]' : '[DepositWatcherWorker][ERROR]';
      console.error(level, JSON.stringify({ status: res.status, body }));
      return { ok: false, status: res.status, body };
    }

    console.log('[DepositWatcherWorker][OK]', JSON.stringify({ status: res.status, body }));
    return { ok: true, status: res.status, body };
  } catch (err) {
    const error = err instanceof Error ? err.message : 'Worker dispatch failed';
    console.error('[DepositWatcherWorker][ERROR]', JSON.stringify({ error }));
    return { ok: false, error };
  }
}

export default worker;
