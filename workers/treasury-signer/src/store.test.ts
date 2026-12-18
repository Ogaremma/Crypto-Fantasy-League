/**
 * @jest-environment node
 */
import { PostgrestStore } from './store';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
}

function mockFetch(responses: Array<() => Response>) {
  const calls: Call[] = [];
  const impl: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({
      url,
      method: (init?.method ?? 'GET').toUpperCase(),
      headers: (init?.headers as Record<string, string>) ?? {},
      body: typeof init?.body === 'string' ? init.body : undefined,
    });
    const next = responses.shift();
    if (!next) throw new Error('Unexpected fetch call');
    return next();
  };
  return { impl, calls };
}

describe('PostgrestStore', () => {
  it('claims intents through the SECURITY DEFINER RPC with service credentials', async () => {
    const { impl, calls } = mockFetch([() => jsonResponse([{ id: 'i1' }])]);
    const store = new PostgrestStore('https://example.supabase.co', 'service-key', impl);
    const rows = await store.claimBatch('worker-1', 3, 45);
    expect(rows).toEqual([{ id: 'i1' }]);
    expect(calls[0].url).toBe('https://example.supabase.co/rest/v1/rpc/claim_chain_tx_intents');
    expect(calls[0].headers.Authorization).toBe('Bearer service-key');
    expect(JSON.parse(calls[0].body!)).toEqual({
      p_worker_id: 'worker-1',
      p_limit: 3,
      p_lease_seconds: 45,
    });
  });

  it('stops before broadcast if atomic reservation binding is unavailable', async () => {
    const { impl, calls } = mockFetch([
      () =>
        jsonResponse(
          { message: 'column "submission_fingerprint" of relation "chain_tx_intents" does not exist' },
          400
        ),
    ]);
    const store = new PostgrestStore('https://example.supabase.co', 'k', impl);
    await expect(store.bindTransfer('i1', {
      workerId: 'worker-1', recipient: '0x2222222222222222222222222222222222222222', amount: 1000000n,
      txHash: '0xabc',
      signerAddress: '0x1111111111111111111111111111111111111111',
      submissionFingerprint: '84532:0x1:1',
    })).rejects.toThrow(/submission_fingerprint/);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toMatch(/rpc\/bind_treasury_transfer$/);
  });

  it('downgrades retryable_failed to pending when the status enum predates it', async () => {
    const { impl, calls } = mockFetch([
      () =>
        jsonResponse(
          { message: 'new row for relation "chain_tx_intents" violates check constraint "chain_tx_intents_status_check"' },
          400
        ),
      () => jsonResponse([{ id: 'i1', status: 'pending' }]),
    ]);
    const store = new PostgrestStore('https://example.supabase.co', 'k', impl);
    await store.markRetryableFailure('i1', { code: 'X', message: 'boom' });
    expect(JSON.parse(calls[1].body!).status).toBe('pending');
  });

  it('surfaces non-recoverable RPC errors', async () => {
    const { impl } = mockFetch([() => jsonResponse({ message: 'permission denied' }, 403)]);
    const store = new PostgrestStore('https://example.supabase.co', 'k', impl);
    await expect(store.claimBatch('worker-1', 1, 30)).rejects.toThrow(/permission denied/);
  });

  it('finalizes and releases withdrawals through ledger RPCs', async () => {
    const { impl, calls } = mockFetch([() => jsonResponse({}), () => jsonResponse({})]);
    const store = new PostgrestStore('https://example.supabase.co', 'k', impl);
    await store.finalizeWithdrawal('w1', '0xdeadbeef');
    await store.releaseWithdrawal('w1', 'reverted');
    expect(calls[0].url).toBe('https://example.supabase.co/rest/v1/rpc/confirm_usdc_withdrawal');
    expect(JSON.parse(calls[0].body!)).toEqual({ p_withdrawal_id: 'w1', p_tx_hash: '0xdeadbeef' });
    expect(calls[1].url).toBe('https://example.supabase.co/rest/v1/rpc/release_usdc_withdrawal_reservation');
  });
});
