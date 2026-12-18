import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const [, , envFileArg, command = 'dev'] = process.argv;
if (!envFileArg) {
  console.error('Usage: node scripts/run-next-with-env.mjs <env-file> [dev|build|start]');
  process.exit(1);
}
const envFile = path.resolve(process.cwd(), envFileArg);
if (!fs.existsSync(envFile)) {
  console.error(`Env file not found: ${envFile}`);
  process.exit(1);
}

function parseEnvFile(content) {
  const out = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1);
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

const fileEnv = parseEnvFile(fs.readFileSync(envFile, 'utf8'));
// Do not override already-set process env vars except when running in this explicit staging mode.
// For staging script we intentionally use the file as the source of truth for loaded keys.
const merged = { ...process.env, ...fileEnv };

const nextBin = path.resolve(process.cwd(), 'node_modules', 'next', 'dist', 'bin', 'next');
const args = [nextBin, command];
if (command === 'dev') args.push('-p', String(merged.PORT || 3000));

console.log(`[staging] using env file: ${path.basename(envFile)}`);
console.log(`[staging] SUPABASE_URL=${merged.NEXT_PUBLIC_SUPABASE_URL || '(unset)'}`);
console.log(`[staging] CHAIN_ID=${merged.NEXT_PUBLIC_CHAIN_ID || '(unset)'}`);
console.log(`[staging] RPC_URL=${merged.NEXT_PUBLIC_RPC_URL || '(unset)'}`);
console.log(`[staging] COMPETITION_ESCROW_ADDRESS=${merged.COMPETITION_ESCROW_ADDRESS || '(unset)'}`);
console.log(`[staging] ESCROW_DEPLOYMENT_BLOCK=${merged.ESCROW_DEPLOYMENT_BLOCK || '(unset)'}`);
console.log(`[staging] starting: next ${command}`);

const child = spawn(process.execPath, args, {
  stdio: 'inherit',
  env: merged,
  shell: false,
});
child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  process.exit(code ?? 1);
});
