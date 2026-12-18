/** Process-only LOCAL Supabase credentials for the isolated Phase 3/4 tests. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
const status=spawnSync('cmd.exe',['/d','/s','/c','npx supabase status -o json'],{encoding:'utf8',timeout:120000});
assert.equal(status.status,0,'Local Supabase must be healthy');
const local=JSON.parse(status.stdout);
assert(['127.0.0.1','localhost'].includes(new URL(local.API_URL).hostname),'Hosted database refused');
const env={...process.env,SUPABASE_URL:local.API_URL,NEXT_PUBLIC_SUPABASE_URL:local.API_URL,SUPABASE_SERVICE_ROLE_KEY:local.SERVICE_ROLE_KEY,NEXT_PUBLIC_SUPABASE_ANON_KEY:local.ANON_KEY};
for(const name of ['phase3-anvil-worker-smoke','phase4-anvil-control-plane-smoke']) {
  const run=spawnSync('cmd.exe',['/d','/s','/c',`npx --yes tsx scripts/${name}.mjs`],{env,encoding:'utf8',timeout:240000});
  const sanitize=s=>s.split(local.SERVICE_ROLE_KEY).join('[REDACTED]').split(local.ANON_KEY).join('[REDACTED]');
  console.log(sanitize(run.stdout));
  if(run.status!==0)console.log(sanitize(run.stderr));
  assert.equal(run.status,0,`${name} failed`);
}
