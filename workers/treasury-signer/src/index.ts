import { createTreasuryRuntime, runTreasuryBatch } from './engine';
import { BASE_SEPOLIA_CHAIN_ID, safeError, verifyRunSignature } from './policy';
import type { TreasuryEnv } from './types';

interface ScheduledEventLike {
  cron?: string;
  scheduledTime?: number;
}

const MAX_TRIGGER_BODY_BYTES = 1_024;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

function isEnabled(env: TreasuryEnv): boolean {
  return (env.TREASURY_WORKER_ENABLED ?? '').trim() === 'true';
}

function isPaused(env: TreasuryEnv): boolean {
  return (env.TREASURY_WORKER_PAUSE ?? '').trim() === '1';
}

async function authenticatedTrigger(request: Request, env: TreasuryEnv, body: string): Promise<Response | null> {
  const secret = (env.TREASURY_WORKER_HMAC_SECRET ?? '').trim();
  const verdict = await verifyRunSignature({
    secret,
    timestamp: request.headers.get('x-treasury-timestamp'),
    nonce: request.headers.get('x-treasury-nonce'),
    signature: request.headers.get('x-treasury-signature'),
    body,
  });
  if (!verdict.ok) return json(401, { error: 'unauthorized', reason: verdict.reason ?? 'invalid signature' });
  return null;
}

async function runOnce(env: TreasuryEnv): Promise<Response> {
  const runtime = createTreasuryRuntime(env);
  const results = await runTreasuryBatch(runtime);
  const outcomes = results.reduce<Record<string, number>>((acc, r) => {
    acc[r.outcome] = (acc[r.outcome] ?? 0) + 1;
    return acc;
  }, {});
  console.log(
    JSON.stringify({
      level: 'info',
      msg: 'treasury signer batch complete',
      workerId: runtime.workerId,
      intentCount: results.length,
      outcomes,
    })
  );
  return json(200, { ok: true, workerId: runtime.workerId, intentCount: results.length, outcomes, results });
}

export default {
  async fetch(request: Request, env: TreasuryEnv): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === 'GET' && url.pathname === '/health') {
      return json(200, {
        ok: true,
        service: 'crypto-fantasy-treasury-signer',
        chainId: BASE_SEPOLIA_CHAIN_ID,
        enabled: isEnabled(env),
        paused: isPaused(env),
        treasuryAddress: (env.TREASURY_ADDRESS ?? '').trim() || null,
        workerId: (env.TREASURY_WORKER_ID ?? 'treasury-signer-v1').trim(),
        requiredConfirmations: Number(env.REQUIRED_CONFIRMATIONS ?? '12'),
      });
    }

    if (url.pathname === '/run') {
      if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' });
      const body = await request.text();
      if (new TextEncoder().encode(body).byteLength > MAX_TRIGGER_BODY_BYTES) {
        return json(413, { error: 'payload_too_large' });
      }
      const authFailure = await authenticatedTrigger(request, env, body);
      if (authFailure) return authFailure;

      if (!isEnabled(env)) return json(409, { error: 'disabled', detail: 'TREASURY_WORKER_ENABLED is not "true".' });
      if (isPaused(env)) return json(409, { error: 'paused', detail: 'TREASURY_WORKER_PAUSE=1.' });

      try {
        return await runOnce(env);
      } catch (err) {
        const message = safeError(err);
        console.error(JSON.stringify({ level: 'error', msg: 'treasury signer run failed', error: message }));
        if (/Missing required configuration|must be|Invalid |malformed|does not match/i.test(message)) {
          return json(500, { error: 'configuration_error', detail: message });
        }
        return json(502, { error: 'run_failed', detail: message });
      }
    }

    return json(404, { error: 'not_found' });
  },

  async scheduled(_event: ScheduledEventLike, env: TreasuryEnv): Promise<void> {
    if (!isEnabled(env) || isPaused(env)) {
      console.log(JSON.stringify({ level: 'info', msg: 'treasury signer cron skipped', enabled: isEnabled(env), paused: isPaused(env) }));
      return;
    }
    try {
      await runOnce(env);
    } catch (err) {
      console.error(JSON.stringify({ level: 'error', msg: 'treasury signer cron failed', error: safeError(err) }));
    }
  },
};
