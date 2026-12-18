interface Env {
  APP_BASE_URL?: string; // e.g. https://<deployment>/ or http://localhost:3000
  MARKET_AUTOMATION_SECRET?: string;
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
    ctx.waitUntil(run(env).then(result => {
      if (!result.ok) throw new Error(`Market automation failed (${result.status ?? 'dispatch error'})`);
    }));
  },

  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/health') return new Response('ok');
    if (url.pathname === '/run') {
      const secret = req.headers.get('x-market-automation-secret')?.trim();
      const expected = env.MARKET_AUTOMATION_SECRET?.trim();
      if (!expected || !secret || !constantTimeEqual(secret, expected)) {
        return new Response('Unauthorized', { status: 401 });
      }
      const result = await run(env);
      return new Response(JSON.stringify(result), { status: result.ok ? 200 : result.status ?? 502, headers: { 'content-type': 'application/json' } });
    }
    return new Response('Not found', { status: 404 });
  }
};

async function run(env: Env): Promise<{ ok: boolean; status?: number; body?: unknown; error?: string }> {
  if (!env.APP_BASE_URL || !env.MARKET_AUTOMATION_SECRET) {
    return { ok: false, error: 'Missing APP_BASE_URL or MARKET_AUTOMATION_SECRET' };
  }
  const endpoint = new URL('/api/internal/market-automation', env.APP_BASE_URL).toString();
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      redirect: 'error',
      headers: {
        'x-market-automation-secret': env.MARKET_AUTOMATION_SECRET,
        'content-type': 'application/json',
      },
    });
    const text = await res.text();
    let body: unknown = text;
    try { body = JSON.parse(text); } catch { /* keep text */ }
    if (!res.ok) {
      return { ok: false, status: res.status, body };
    }
    return { ok: true, status: res.status, body };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Worker dispatch failed' };
  }
}

export default worker;
