/** Opt-in browser check for the disposable competition in recovery-local-winner-verification. */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chromium } from '@playwright/test';
import { totp } from './recovery-local-totp.mjs';

export async function verifyApprovalForm({db, local, comp, users, sql, previousBatch, cleanupUsers}) {
  assert(['localhost','127.0.0.1'].includes(new URL(local.API_URL).hostname));
  const base = 'http://127.0.0.1:3199';
  const env = {
    ...process.env, NEXT_PUBLIC_APP_URL:base, NEXT_PUBLIC_SUPABASE_URL:local.API_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:local.ANON_KEY, NEXT_PUBLIC_SUPABASE_ANON_KEY:local.ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY:local.SERVICE_ROLE_KEY, NEXT_PUBLIC_CHAIN_ID:'84532',
    NEXT_PUBLIC_ENABLE_MAINNET:'false', DEPOSIT_WATCHER_ENABLED:'false', SIGNING_CONTROL_PLANE_ALLOW_LOCAL:'false',
    // GoTrue enforces CAPTCHA in the local stack. Only it should redeem the token.
    NEXT_PUBLIC_TURNSTILE_SITE_KEY:'1x00000000000000000000AA', TURNSTILE_SECRET_KEY:'',
    NEXT_PUBLIC_GOOGLE_OAUTH_ENABLED:'false', NEXT_PUBLIC_DEMO_MODE:'false', WALLET_HD_XPUB:'', IN_APP_WALLET_PROVIDER:'',
  };
  delete env.VERCEL;
  delete env.VERCEL_ENV;
  const next = 'node_modules/next/dist/bin/next';
  if (process.env.RECOVERY_SKIP_BUILD !== '1') {
    const build = spawnSync(process.execPath,[next,'build'],{env,stdio:'ignore',timeout:600000});
    assert.equal(build.status,0,'Local browser build failed');
  }
  const server = spawn(process.execPath,[next,'start','-p','3199','-H','127.0.0.1'],{env,stdio:'ignore'});
  let browser, adminId;
  try {
    for (let i=0; i<60; i++) {
      assert.equal(server.exitCode,null,'Local approval server exited');
      if (await fetch(`${base}/help`,{signal:AbortSignal.timeout(3000)}).then(r=>r.ok).catch(()=>false)) break;
      await new Promise(resolve=>setTimeout(resolve,500));
    }
    const password = `${randomUUID()}Aa1!`;
    const admin = await db.auth.admin.createUser({email:`approval-${comp}@example.test`,password,email_confirm:true});
    assert.ifError(admin.error);
    adminId = admin.data.user.id;
    cleanupUsers.push(adminId);
    sql(`UPDATE public.profiles SET onboarding_completed=true, role='admin', status='active', username='approval_${comp.slice(0,8)}' WHERE id='${adminId}'`);
    browser=await chromium.launch({headless:true});
    const page=await browser.newPage();
    page.setDefaultTimeout(45000);
    await page.goto(`${base}/login?next=%2Fadmin%2Fcompetitions`);
    await page.locator('input[type=email]').fill(admin.data.user.email);
    await page.locator('input[type=password]').fill(password);
    await page.waitForFunction(()=>!!document.querySelector('input[name="cf-turnstile-response"]')?.value);
    await page.locator('button[type=submit]').click();
    await page.waitForURL('**/admin/competitions');
    const form = page.locator('form').filter({has:page.locator(`input[name="payout_${users[0]}"]`)});
    const submit = async () => {
      await form.waitFor({state:'attached'});
      if (!await form.isVisible()) await form.locator('..').locator('summary').click();
      assert.equal(await form.locator('input[name=winnerUserIds]:enabled').count(),2);
      assert.equal(await form.locator('input[name=winnerUserIds]:disabled').count(),2);
      for (const [i,value] of ['31.000001','25.999999'].entries()) {
        await form.locator(`input[value="${users[i]}"]`).check();
        await form.locator(`input[name="payout_${users[i]}"]`).fill(value);
      }
      const [response]=await Promise.all([
        page.waitForResponse(r=>r.request().method()==='POST' && new URL(r.url()).pathname==='/admin/competitions'),
        form.getByRole('button',{name:'Approve winners'}).click(),
      ]);
      assert([303,307].includes(response.status()),`Approval HTTP ${response.status()}`);
      return decodeURIComponent(response.headers()['x-action-redirect']??'');
    };
    assert.match(await submit(),/settings.*two-factor/);
    const prior=await db.from('competition_winner_approvals').select('approval_batch_id').eq('competition_id',comp).eq('status','approved');
    assert.ifError(prior.error);assert.equal(prior.data.length,2);assert(prior.data.every(row=>row.approval_batch_id===previousBatch));
    await page.goto(`${base}/settings`);
    await page.getByRole('button',{name:'Set up authenticator app'}).click();
    const key=await page.locator('details:has(+ div #mfa-code) code').textContent();
    await page.locator('#mfa-code').fill(totp(key));
    await page.getByRole('button',{name:'Verify and enable'}).click();
    await page.getByText('Two-factor authentication is now enabled for this account.').waitFor();
    await page.goto(`${base}/admin/competitions`);
    assert.match(await submit(),/Approved 2 winner/);
    console.log('PASS financial admin approval denied at aal1, prior batch retained, allowed after TOTP enrollment');
    const saved=await db.from('competition_winner_approvals').select('*').eq('competition_id',comp).eq('status','approved').order('rank');
    assert.ifError(saved.error);
    assert.deepEqual(saved.data.map(r=>[r.user_id,String(r.amount_base_units)]),[[users[0],'31000001'],[users[1],'25999999']]);
    assert.notEqual(saved.data[0].approval_batch_id,previousBatch);
    const audit=await db.from('admin_audit_logs').select('details').eq('target_id',comp).eq('actor_id',adminId).eq('action','competition.winners_approved').single();
    assert.ifError(audit.error);
    assert.equal(audit.data.details.approval_batch_id,saved.data[0].approval_batch_id);
    assert.deepEqual(audit.data.details.amounts_base_units,['31000001','25999999']);
    console.log('PASS Chromium ranked approval, persisted amounts, replacement batch and audit record');
    return {ok:true, plan:{amounts:[31000001n,25999999n], resultHash:audit.data.details.result_hash}};
  } finally {
    await browser?.close();
    server.kill();
  }
}
