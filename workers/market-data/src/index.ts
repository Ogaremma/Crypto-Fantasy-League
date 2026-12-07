interface Env {
  APP_BASE_URL?: string; // e.g. https://<deployment>/ or http://localhost:3000
  MARKET_AUTOMATION_SECRET?: string;
}

const worker = {
  async scheduled(_controller: unknown, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }) {
    ctx.waitUntil(run(env));
  },

  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/health') return new Response('ok');
    if (url.pathname === '/run') {
      const secret = req.headers.get('x-market-automation-secret');
      if (!env.MARKET_AUTOMATION_SECRET || !secret || secret !== env.MARKET_AUTOMATION_SECRET) {
        return new Response('Unauthorized', { status: 401 });
      }
      const result = await run(env);
      return new Response(JSON.stringify(result), { headers: { 'content-type': 'application/json' } });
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
