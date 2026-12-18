import { loadWorkerConfig } from './config';
import { LocalDevSignerAdapter } from './local-dev-signer';
import { SupabaseWorkerStore } from './intent-store-worker';
import { runWorkerLoop } from './runner';

async function main() {
  const config = loadWorkerConfig(process.env);
  const signer = new LocalDevSignerAdapter(process.env);
  const store = new SupabaseWorkerStore();
  const signal = { stop: false };
  process.on('SIGINT', () => { signal.stop = true; });
  process.on('SIGTERM', () => { signal.stop = true; });
  await runWorkerLoop({ config, store, signer }, signal);
}

main().catch((err) => {
  const msg = err instanceof Error ? err.message : String(err);
  console.error(JSON.stringify({ level: 'error', msg: 'worker fatal', error: msg.replace(/0x[a-fA-F0-9]{64}/g, '[REDACTED_HEX]') }));
  process.exit(1);
});
