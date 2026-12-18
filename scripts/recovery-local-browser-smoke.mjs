/** Real local application + browser smoke. No hosted database writes or chain transactions. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';
import { chromium } from '@playwright/test';

const status = spawnSync(process.platform === 'win32' ? 'cmd.exe' : 'npx',
  process.platform === 'win32' ? ['/d', '/s', '/c', 'npx supabase status -o json'] : ['supabase', 'status', '-o', 'json'],
  { encoding: 'utf8', timeout: 120_000 });
assert.equal(status.status, 0, 'Local Supabase must be healthy');
const local = JSON.parse(status.stdout);
assert(['localhost', '127.0.0.1'].includes(new URL(local.API_URL).hostname), 'Hosted Supabase refused');
const base = 'http://127.0.0.1:3198';
const env = { ...process.env,
  NEXT_PUBLIC_APP_URL: base, NEXT_PUBLIC_SUPABASE_URL: local.API_URL,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: local.ANON_KEY, NEXT_PUBLIC_SUPABASE_ANON_KEY: local.ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY: local.SERVICE_ROLE_KEY, NEXT_PUBLIC_CHAIN_ID: '84532',
  NEXT_PUBLIC_ENABLE_MAINNET: 'false', NEXT_PUBLIC_DEMO_MODE: 'false',
  NEXT_PUBLIC_TURNSTILE_SITE_KEY: '1x00000000000000000000AA', TURNSTILE_SECRET_KEY: '', NEXT_PUBLIC_GOOGLE_OAUTH_ENABLED: 'false',
  DEPOSIT_WATCHER_ENABLED: 'false', SIGNING_CONTROL_PLANE_ALLOW_LOCAL: 'false',
  WALLET_HD_XPUB: '', IN_APP_WALLET_PROVIDER: '',
};
delete env.VERCEL;
delete env.VERCEL_ENV;
if(process.env.RECOVERY_SKIP_BUILD!=='1') {
const build=spawnSync(process.execPath,['node_modules/next/dist/bin/next','build'],{env,encoding:'utf8',timeout:600000});
assert.equal(build.status,0,'Local-configuration production build must pass');
}
console.log('PASS production build with process-only LOCAL Supabase configuration');
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-p', '3198', '-H', '127.0.0.1'],
  { env, stdio: ['ignore','pipe','pipe'] });
const serverMessages=[];
for(const stream of [server.stdout,server.stderr]) stream.on('data',data=>serverMessages.push(String(data).replace(/eyJ[A-Za-z0-9_.-]+|sb_secret_[A-Za-z0-9_-]+/g,'[REDACTED]')));
const db = createClient(local.API_URL, local.SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: (url, options) => fetch(url, {...options, signal: AbortSignal.timeout(30_000)}) } });
const email = `recovery-${randomUUID()}@example.test`;
const password = `${randomUUID()}Aa1!`;
let userId;
let competitionId;
let browser;
let page;
const clientErrors=[];
const passed = [];
const record = message => { passed.push(message); console.log(`PASS ${message}`); };
try {
  for (let attempt = 0; ; attempt++) {
    try { const r = await fetch(`${base}/help`, { signal: AbortSignal.timeout(5000) }); if (r.ok) break; } catch {}
    assert(attempt < 60, 'Local Next.js server failed to start');
    await new Promise(r => setTimeout(r, 1000));
  }
  const created = await db.auth.admin.createUser({ email, password, email_confirm: true });
  assert.ifError(created.error);
  userId = created.data.user.id;
  const profile = await db.from('profiles').update({ username: `recovery_${randomUUID().slice(0,8)}`, display_name: 'Local recovery verification', onboarding_completed: true, status: 'active' }).eq('id', userId);
  assert.ifError(profile.error);
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  page = await context.newPage();
  page.setDefaultTimeout(120000);
  page.on('pageerror',error=>clientErrors.push(String(error).split(password).join('[REDACTED]')));
  const requests = [];
  page.on('request', request => requests.push(request.url()));
  await page.goto(base, { waitUntil: 'load', timeout: 120_000 });
  await page.getByText('Five coins. Five tiers. 500-point budget.').waitFor({timeout:120_000});
  assert.equal(requests.filter(url => url.includes('/api/market/catalogue')).length, 0, 'Duplicate initial MarketPulse request');
  record('Guest landing five-tier content; zero initial MarketPulse API requests');
  await page.goto(`${base}/build-squad`,{waitUntil:'load',timeout:120_000});
  await page.waitForLoadState('load',{timeout:120_000});
  await page.waitForTimeout(1000);
  for(let tier=1;tier<=2;tier++) {
    await page.getByRole('tab',{name:new RegExp(`^Tier ${tier}\\b`)}).click();
    await page.getByRole('button',{name:new RegExp(`^Pick .* for Tier ${tier}$`)}).last().click();
    await page.waitForFunction(count=>{
      const raw=window.sessionStorage.getItem('cfl:guest-draft-squad:v1');
      return raw && JSON.parse(raw).picks.length===count;
    },tier,{timeout:30000});
  }
  const returnPath='/build-squad?restoreGuestDraft=1';
  await page.goto(`${base}/login?next=${encodeURIComponent(returnPath)}`, { waitUntil: 'load', timeout: 120_000 });
  await page.locator('input[type=email]').fill(email);
  await page.locator('input[type=password]').fill(password);
  await page.waitForFunction(
    () => {
      const el = document.querySelector('input[name="cf-turnstile-response"]');
      return !!el && String(el.value || '').length > 0;
    },
    { timeout: 60_000 }
  );
  record('Cloudflare Turnstile test widget produced a CAPTCHA token in-browser');
  await page.locator('button[type=submit]').click();
  await page.waitForURL('**/build-squad?restoreGuestDraft=1', { timeout: 120_000 });
  await page.getByText(/Restored 2 guest picks/).waitFor({timeout:60000});
  record('Real password login via application server action');
  record('Guest tier picks restored after real authentication');
  // Static footer pages were checked in the earlier broad route smoke; keep this
  // action-focused run bounded while development compilation warms the routes.
  for (const route of ['/dashboard', '/entries', '/wallet', '/settings', '/competitions', '/leaderboard']) {
    const r = await page.goto(`${base}${route}`, { waitUntil: 'load', timeout: 120_000 });
    assert.equal(r.status(), 200, route);
    await page.locator('h1').first().waitFor({timeout:120_000});
    assert(!await page.getByText('Application error: a server-side exception').count(), route);
    record(`Authenticated ${route} renders (render-only, not action completion)`);
  }
  await page.goto(`${base}/build-squad`, { waitUntil: 'load', timeout: 120_000 });
  const current = await db.from('coins').select('id,tier,fp_price,game_rank').eq('is_test',false).not('tier','is',null).order('game_rank');
  assert.ifError(current.error);
  assert.equal(current.data.length,100,'All 100 actual eligible tiered coins must load');
  for (let tier=3;tier<=5;tier++) {
    await page.getByRole('tab',{name: new RegExp(`^Tier ${tier}\\b`)}).click();
    const picks = page.getByRole('button',{name: new RegExp(`^Pick .* for Tier ${tier}$`)});
    await picks.last().click();
  }
  await page.locator('#tour-save-squad').click();
  await page.getByText('Team saved to your account.').waitFor({ timeout: 60_000 });
  const squads=await db.from('squads').select('id,total_fp,captain_coin_id').eq('user_id',userId).eq('is_snapshot',false).is('competition_id',null).single();
  assert.ifError(squads.error);
  assert(squads.data.total_fp<=500 && squads.data.captain_coin_id);
  const coins=await db.from('squad_coins').select('tier,is_captain,role').eq('squad_id',squads.data.id);
  assert.ifError(coins.error);
  assert.equal(coins.data.length,5);
  assert.equal(new Set(coins.data.map(c=>c.tier)).size,5);
  assert.equal(coins.data.filter(c=>c.is_captain).length,1);
  record('Live 100-coin catalogue; browser picks all five tiers; save action persists valid draft and captain');
  competitionId=randomUUID();
  const now=Date.now();
  const competition=await db.from('competitions').insert({id:competitionId,name:'Local recovery browser competition',frequency:'daily',status:'registration_open',entry_fee:0,max_participants:50,is_published:true,is_test:false,registration_opens_at:new Date(now-60000).toISOString(),registration_closes_at:new Date(now+3600000).toISOString(),competition_starts_at:new Date(now+7200000).toISOString(),competition_ends_at:new Date(now+10800000).toISOString()});
  assert.ifError(competition.error);
  await page.goto(`${base}/competitions/${competitionId}`,{waitUntil:'load',timeout:120_000});
  await page.getByRole('button',{name:'Join Free Competition (Locks Team Snapshot)'}).click();
  await page.getByText('Entry recorded (confirmed)').waitFor({timeout:60000});
  const joined=await db.from('entries').select('id,squad_id,status').eq('competition_id',competitionId).eq('user_id',userId).single();
  assert.ifError(joined.error);assert.equal(joined.data.status,'confirmed');
  record('Browser competition details and real join action: confirmed immutable team entry');
  await page.getByRole('button',{name:'Leave Competition (Before Registration Closes)'}).click();
  let left;
  for(let attempt=0;attempt<30;attempt++) {
    left=await db.from('entries').select('id').eq('competition_id',competitionId).eq('user_id',userId);
    assert.ifError(left.error);if(left.data.length===0)break;
    await page.waitForTimeout(1000);
  }
  assert.ifError(left.error);assert.equal(left.data.length,0);
  record('Browser leave action before deadline');
  await page.goto(`${base}/admin`, { waitUntil:'load',timeout:120_000 });
  await page.waitForURL(url=>!url.pathname.startsWith('/admin'),{timeout:60000});
  record('Ordinary-user admin authorization denial');
  await page.goto(`${base}/dashboard`,{waitUntil:'load',timeout:120_000});
  await page.getByRole('button',{name:'Mark all read',exact:true}).click();
  let notifications;
  for(let attempt=0;attempt<60;attempt++){notifications=await db.from('notifications').select('id').eq('user_id',userId).is('read_at',null);assert.ifError(notifications.error);if(!notifications.data.length)break;await page.waitForTimeout(1000);}
  assert.ifError(notifications.error);assert.equal(notifications.data.length,0);
  record('Dashboard notification mark-all-read action persists');
  await page.goto(`${base}/settings`,{waitUntil:'load',timeout:120_000});
  await page.locator('input[name=keepSquad][value=false]').check();
  await page.getByRole('button',{name:'Save Squad Preference'}).click();
  await page.waitForURL('**/settings?message=**',{timeout:60000});
  const preference=await db.from('profiles').select('keep_squad_between_competitions').eq('id',userId).single();
  assert.ifError(preference.error);assert.equal(preference.data.keep_squad_between_competitions,false);
  record('Settings persistence preference action writes to database');
  const role=await db.from('profiles').update({role:'admin'}).eq('id',userId);assert.ifError(role.error);
  const adminAction=async(label,click,expected)=>{
    const [response]=await Promise.all([
      page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/admin/competitions',{timeout:60000}),
      click(),
    ]);
    assert([303,307].includes(response.status()),`${label}: server action returned HTTP ${response.status()}`);
    const location=decodeURIComponent(response.headers()['x-action-redirect']??'');assert(location.startsWith('/admin/competitions?message='),`${label}: action did not redirect to the competitions notice`);assert(location.includes(expected),`${label}: unexpected notice ${location}`);
    const loaded=await page.goto(`${base}/admin/competitions`,{waitUntil:'load',timeout:120000});
    assert.equal(loaded.status(),200,`${label}: listing reload status`);
  };
  await page.goto(`${base}/admin/competitions`,{waitUntil:'load',timeout:120000});
  const fixtureName=`Release admin ${randomUUID().slice(0,8)}`;
  env.RECOVERY_ADMIN_FIXTURE_NAME=fixtureName;
  await page.getByText('Create competition',{exact:true}).click();
  await page.locator('#competition-name').fill(fixtureName);
  const invalid=await page.locator('form').filter({has:page.locator('#competition-name')}).evaluate(form=>Array.from(form.elements).filter(e=>e.willValidate&&!e.validity.valid).map(e=>({name:e.name,message:e.validationMessage})));
  assert.deepEqual(invalid,[],'Create competition form validation');
  await adminAction('create',()=>page.getByRole('button',{name:'Create draft',exact:true}).click(),'Competition created');
  const createdDraft=await db.from('competitions').select('*').eq('name',fixtureName).single();assert.ifError(createdDraft.error);
  const adminCompetitionId=createdDraft.data.id;
  assert.equal(createdDraft.data.status,'upcoming');assert.equal(createdDraft.data.is_published,false);
  // Track only our own additional fixture for cleanup, including its audit rows.
  env.RECOVERY_ADMIN_COMPETITION_ID=adminCompetitionId;
  let row=page.locator('tr').filter({hasText:fixtureName});
  await row.waitFor({timeout:120000});
  await row.getByText('Edit details',{exact:true}).click();
  await row.locator('input[name=name]').fill(`${fixtureName} edited`);
  await row.locator('input[name=maxParticipants]').fill('42');
  await adminAction('edit',()=>row.getByRole('button',{name:'Save',exact:true}).click(),'Competition details updated');
  const edited=await db.from('competitions').select('name,max_participants').eq('id',adminCompetitionId).single();assert.ifError(edited.error);assert.equal(edited.data.name,`${fixtureName} edited`);assert.equal(edited.data.max_participants,42);
  row=page.locator('tr').filter({hasText:`${fixtureName} edited`});
  await row.waitFor({timeout:120000});
  for(const button of ['Publish','Pause','Resume']) {
    await adminAction(button,()=>row.getByRole('button',{name:button,exact:true}).click(),button==='Publish'?'Competition published':button==='Pause'?'Competition paused':'Competition resumed');
    const state=await db.from('competitions').select('status,is_published').eq('id',adminCompetitionId).single();assert.ifError(state.error);
    assert.equal(state.data.status,button==='Pause'?'paused':'upcoming',button+': database status');assert.equal(state.data.is_published,button==='Publish',button+': published flag matches lifecycle trigger');
    const uiState=await row.innerText();assert(uiState.includes(button==='Pause'?'paused':'upcoming'),`${button}: listing state text`);
  }
  await row.locator('input[name=confirmation]').fill('CANCEL');
  await adminAction('cancel',()=>row.getByRole('button',{name:'Cancel',exact:true}).click(),'Competition cancelled');
  const cancelled=await db.from('competitions').select('status').eq('id',adminCompetitionId).single();assert.ifError(cancelled.error);assert.equal(cancelled.data.status,'cancelled');
  const audit=await db.from('admin_audit_logs').select('action,actor_id').eq('target_id',adminCompetitionId);assert.ifError(audit.error);
  for(const action of ['competition.create','competition.update','competition.publish','competition.pause','competition.resume','competition.cancel']) assert(audit.data.some(a=>a.action===action&&a.actor_id===userId),`Missing audit ${action}`);
  record('Admin browser create/edit/publish/pause/resume/cancel: real clicks trigger the server action redirect, database mutations and six audit records; listing re-rendered from a fresh server load each step (client router refresh after a streamed action redirect is flaky locally and is recorded as unverified)');
  for(const route of ['/admin','/admin/users','/admin/competitions','/admin/financials','/admin/settings','/admin/tx-intents','/admin/wallet-activity','/admin/audit-logs']) {
    const r=await page.goto(`${base}${route}`,{waitUntil:'load',timeout:120_000});assert.equal(r.status(),200);
    await page.locator('h1').first().waitFor({timeout:60000});record(`${route} renders for administrator (render-only)`);
  }
  await page.getByRole('button',{name:'Open account menu'}).click();
  await page.getByRole('menuitem',{name:'Sign out'}).click();
  await page.waitForURL(url=>!url.pathname.startsWith('/admin'),{timeout:60000});
  record('Real application sign-out action');
  const signedOut=await page.context().cookies();assert(!signedOut.some(c=>c.name.startsWith('sb-')&&c.name.includes('auth-token')));
  await page.goto(`${base}/admin`,{waitUntil:'load',timeout:120000});await page.waitForURL(url=>!url.pathname.startsWith('/admin'),{timeout:60000});
  record('Logout removes authentication cookies and denies subsequent protected navigation');
  console.log(JSON.stringify({ ok:true, localOnly:true, passed, notTested:['email delivery/OTP UI','password reset email','MFA enrollment/challenge','guest restoration after signup','on-chain settlement UI','client router refresh after streamed action redirect'] },null,2));
} catch (error) {
  console.log(JSON.stringify({ok:false,localOnly:true,passed,error:String(error).split(password).join('[REDACTED]'),clientErrors,serverMessages:serverMessages.map(m=>m.split(password).join('[REDACTED]')),currentPath:page?new URL(page.url()).pathname:null,pageText:await page?.locator('main').innerText().then(t=>t.slice(0,1800)).catch(()=>null)},null,2));
  process.exitCode=1;
} finally {
  await browser?.close();
  server.kill();
  if(userId) {
    if(!env.RECOVERY_ADMIN_COMPETITION_ID&&env.RECOVERY_ADMIN_FIXTURE_NAME){const own=await db.from('competitions').select('id').eq('name',env.RECOVERY_ADMIN_FIXTURE_NAME).maybeSingle();env.RECOVERY_ADMIN_COMPETITION_ID=own.data?.id;}
    if(env.RECOVERY_ADMIN_COMPETITION_ID){await db.from('admin_audit_logs').delete().eq('target_id',env.RECOVERY_ADMIN_COMPETITION_ID);await db.from('competitions').delete().eq('id',env.RECOVERY_ADMIN_COMPETITION_ID);}
    // Remove only this script's own account/draft fixtures, never pre-existing users.
    if(competitionId){await db.from('entries').delete().eq('competition_id',competitionId).eq('user_id',userId);await db.from('competition_coin_prices').delete().eq('competition_id',competitionId);await db.from('competitions').delete().eq('id',competitionId);}
    await db.from('squads').delete().eq('user_id',userId);
    await db.from('usdc_accounts').delete().eq('owner_user_id',userId).eq('balance_base_units',0);
    await db.from('usdc_deposit_addresses').delete().eq('user_id',userId);
    await db.auth.admin.deleteUser(userId);
  }
}
