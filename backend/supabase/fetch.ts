/** Bound database/auth HTTP calls while preserving cancellation from the caller. */
export const fetchSupabaseWithTimeout: typeof fetch = (input, options) => {
  const callerSignal = options?.signal ?? (input instanceof Request ? input.signal : undefined);
  const timeout = AbortSignal.timeout(12_000);
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (callerSignal?.aborted) abort();
  else callerSignal?.addEventListener('abort', abort, { once: true });
  timeout.addEventListener('abort', () => {
    callerSignal?.removeEventListener('abort', abort);
    controller.abort();
  }, { once: true });
  const signal = callerSignal ? controller.signal : timeout;
  return fetch(input, { ...options, signal });
};
