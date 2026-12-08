/**
 * Phase 4 Local PostgreSQL Integration Test Suite
 *
 * Strictly targets LOCAL Supabase (127.0.0.1:54321 / 127.0.0.1:54322).
 * Refuses to run against any non-local URL. Never prints keys or secrets.
 */

import { execSync } from 'node:child_process';
import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

function loadLocalSupabaseConfig() {
  const raw = execSync('npx supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const jsonStart = raw.indexOf('{');
  if (jsonStart === -1) throw new Error('Could not parse npx supabase status -o json output');
  const parsed = JSON.parse(raw.slice(jsonStart));
  const url = parsed.API_URL;
  const anonKey = parsed.ANON_KEY || parsed.PUBLISHABLE_KEY;
  const serviceKey = parsed.SERVICE_ROLE_KEY || parsed.SECRET_KEY;

  if (!url || !url.startsWith('http://127.0.0.1:')) {
    throw new Error(`Refusing to run against non-local Supabase URL: ${url}`);
  }
  if (!anonKey || !serviceKey) {
    throw new Error('Missing local Supabase anon or service_role key from local status.');
  }
  return { url, anonKey, serviceKey };
}

const { url: SUPABASE_URL, anonKey: ANON_KEY, serviceKey: SERVICE_KEY } = loadLocalSupabaseConfig();

const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const anonClient = createClient(SUPABASE_URL, ANON_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const runId = crypto.randomUUID().slice(0, 8);
const password = 'TestPassword123!';
const results = [];
const createdUserIds = [];
const createdCoinIds = [];
const createdCompetitionIds = [];

function check(section, name, passed, detail = '') {
  results.push({ section, name, passed, detail });
  const tag = passed ? 'PASS' : 'FAIL';
  console.log(`[${tag}] (${section}) ${name}${detail ? ` — ${detail}` : ''}`);
}

async function createAuthedUser(tag, role = 'user') {
  const email = `p4-${tag}-${runId}@test.local`;
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error || !data?.user) throw new Error(`createUser(${tag}) failed: ${error?.message}`);
  createdUserIds.push(data.user.id);

  // Ensure profile exists and set desired role via service role
  const { error: profErr } = await admin.from('profiles').upsert({
    id: data.user.id,
    username: `p4_${tag}_${runId}`.slice(0, 20),
    display_name: `Phase4 ${tag}`,
    role,
    status: 'active',
  });
  if (profErr) throw new Error(`profile upsert(${tag}) failed: ${profErr.message}`);

  const client = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { error: signInErr } = await client.auth.signInWithPassword({ email, password });
  if (signInErr) throw new Error(`signIn(${tag}) failed: ${signInErr.message}`);
  return { id: data.user.id, email, client };
}

async function main() {
  console.log(`=== Phase 4 Local PostgreSQL Integration Tests (run=${runId}, target=${SUPABASE_URL}) ===\n`);

  const userA = await createAuthedUser('ua', 'user');
  const userB = await createAuthedUser('ub', 'user');
  const adminUser = await createAuthedUser('adm', 'admin');

  // Enable dev test catalogue flag for test coins
  await admin.from('app_runtime_flags').upsert({
    key: 'draft_test_catalogue_enabled',
    bool_value: true,
    description: 'Phase 4 local test run',
  });

  // Seed 22 disposable test coins (21 cheap @ 20 FP + 1 expensive @ 250 FP)
  const categories = ['L1', 'L2', 'DeFi', 'Gaming', 'RWA'];
  const coinPayloads = Array.from({ length: 22 }, (_, i) => ({
    symbol: `P4C${i + 1}_${runId.slice(0, 3).toUpperCase()}`,
    name: `Phase4 Coin ${i + 1} ${runId}`,
    category: categories[i % categories.length],
    coingecko_id: `p4-coin-${i + 1}-${runId}`,
    fp_price: i === 0 ? 250 : i === 1 ? 220 : i === 2 ? 210 : i === 3 ? 200 : 20,
    is_active: true,
    is_test: true,
    price_provider: 'coingecko',
    price_provider_id: `p4-coin-${i + 1}-${runId}`,
  }));
  const { data: coins, error: coinsErr } = await admin.from('coins').insert(coinPayloads).select('id,symbol,fp_price');
  if (coinsErr || !coins || coins.length < 22) {
    throw new Error(`Failed to seed test coins: ${coinsErr?.message}`);
  }
  createdCoinIds.push(...coins.map((c) => c.id));

  // =========================================================================
  // SECTION 3: FP WALLET & LEDGER
  // =========================================================================
  const { data: w1, error: w1Err } = await userA.client.rpc('get_my_fp_wallet');
  check(
    'FP Wallet',
    'First-time user receives exactly 700 FP with starting_grant ledger entry including userId',
    !w1Err &&
      w1?.balance === 700 &&
      Array.isArray(w1?.entries) &&
      w1.entries.length === 1 &&
      w1.entries[0].entryType === 'starting_grant' &&
      w1.entries[0].delta === 700 &&
      w1.entries[0].userId === userA.id,
    w1Err?.message || `balance=${w1?.balance}, entries=${w1?.entries?.length}, entryUserId=${w1?.entries?.[0]?.userId}`
  );

  // Repeated wallet initialization
  await admin.rpc('ensure_fp_wallet', { p_user_id: userA.id });
  const { data: w2, error: w2Err } = await userA.client.rpc('get_my_fp_wallet');
  check(
    'FP Wallet',
    'Repeated wallet initialization does not grant another 700 FP',
    !w2Err && w2?.balance === 700 && w2?.entries?.length === 1,
    w2Err?.message || `balance=${w2?.balance}, entries=${w2?.entries?.length}`
  );

  // Valid FP earning (+120 -> 820)
  const earnKey = `p4-earn:${runId}`;
  const { data: earnRow, error: earnErr } = await admin.rpc('apply_fp_ledger_entry', {
    p_user_id: userA.id,
    p_entry_type: 'earned',
    p_delta: 120,
    p_reason: 'Weekly streak reward',
    p_idempotency_key: earnKey,
  });
  check(
    'FP Wallet',
    'Valid FP earnings increase balance (700 -> 820)',
    !earnErr && earnRow?.balance_after === 820 && earnRow?.delta === 120,
    earnErr?.message || `balance_after=${earnRow?.balance_after}`
  );

  // Duplicate idempotency key does not apply twice
  const { data: earnDup, error: earnDupErr } = await admin.rpc('apply_fp_ledger_entry', {
    p_user_id: userA.id,
    p_entry_type: 'earned',
    p_delta: 120,
    p_reason: 'Weekly streak reward replay',
    p_idempotency_key: earnKey,
  });
  check(
    'FP Wallet',
    'Duplicate idempotency key replays existing row without double-crediting',
    !earnDupErr && earnDup?.id === earnRow?.id && earnDup?.balance_after === 820,
    earnDupErr?.message || `idMatch=${earnDup?.id === earnRow?.id}, bal=${earnDup?.balance_after}`
  );

  // Valid FP loss (-50 -> 770)
  const { data: lossRow, error: lossErr } = await admin.rpc('apply_fp_ledger_entry', {
    p_user_id: userA.id,
    p_entry_type: 'lost',
    p_delta: -50,
    p_reason: 'Penalty adjustment',
    p_idempotency_key: `p4-loss:${runId}`,
  });
  check(
    'FP Wallet',
    'Valid FP losses reduce balance (820 -> 770)',
    !lossErr && lossRow?.balance_after === 770,
    lossErr?.message || `balance_after=${lossRow?.balance_after}`
  );

  // Spending cannot produce negative balance (-1000 rejected)
  const { error: negSpendErr } = await admin.rpc('apply_fp_ledger_entry', {
    p_user_id: userA.id,
    p_entry_type: 'spent',
    p_delta: -1000,
    p_reason: 'Overspend attempt',
    p_idempotency_key: `p4-overspend:${runId}`,
  });
  check(
    'FP Wallet',
    'Spending cannot produce a negative balance',
    Boolean(negSpendErr) && /Insufficient FP balance/i.test(negSpendErr.message),
    negSpendErr?.message || 'unexpected success'
  );

  // Concurrent FP transactions (10 distinct +10 credits + 5 duplicate +25 credits => +125 total => 770 -> 895)
  const dupConcurrentKey = `p4-conc-dup:${runId}`;
  const concurrentCalls = [
    ...Array.from({ length: 10 }, (_, i) =>
      admin.rpc('apply_fp_ledger_entry', {
        p_user_id: userA.id,
        p_entry_type: 'earned',
        p_delta: 10,
        p_reason: `Concurrent credit ${i}`,
        p_idempotency_key: `p4-conc-${i}:${runId}`,
      })
    ),
    ...Array.from({ length: 5 }, () =>
      admin.rpc('apply_fp_ledger_entry', {
        p_user_id: userA.id,
        p_entry_type: 'earned',
        p_delta: 25,
        p_reason: 'Concurrent idempotent credit',
        p_idempotency_key: dupConcurrentKey,
      })
    ),
  ];
  const concResults = await Promise.all(concurrentCalls);
  const concErrors = concResults.filter((r) => r.error);
  const { data: wAfterConc } = await userA.client.rpc('get_my_fp_wallet');
  const ledgerSum = (wAfterConc?.entries || []).reduce((acc, e) => acc + Number(e.delta), 0);
  check(
    'FP Wallet',
    'Concurrent transactions preserve exact balance (770 + 100 + 25 = 895) and match ledger sum',
    concErrors.length === 0 && wAfterConc?.balance === 895 && ledgerSum === 895,
    `errors=${concErrors.length}, balance=${wAfterConc?.balance}, ledgerSum=${ledgerSum}`
  );

  // Self-award blocked (admin cannot award FP to self)
  const { error: selfAwardErr } = await admin.rpc('admin_award_fp', {
    p_administrator_id: adminUser.id,
    p_recipient_id: adminUser.id,
    p_amount: 100,
    p_reason: 'Self award test',
    p_idempotency_key: `p4-self-award:${runId}`,
  });
  check(
    'FP Wallet',
    'Administrators cannot award FP to themselves',
    Boolean(selfAwardErr) && /cannot award FP to themselves/i.test(selfAwardErr.message),
    selfAwardErr?.message || 'unexpected success'
  );

  // Ordinary user actor rejected in admin_award_fp even via service_role
  const { error: nonAdminActorErr } = await admin.rpc('admin_award_fp', {
    p_administrator_id: userA.id,
    p_recipient_id: userB.id,
    p_amount: 100,
    p_reason: 'Non-admin actor test',
    p_idempotency_key: `p4-nonadmin-actor:${runId}`,
  });
  check(
    'FP Wallet',
    'Ordinary user cannot act as administrator in admin_award_fp',
    Boolean(nonAdminActorErr) && /not an authorized administrator/i.test(nonAdminActorErr.message),
    nonAdminActorErr?.message || 'unexpected success'
  );

  // Authorized admin reward succeeds and records immutable ledger entry
  const { data: awardRow, error: awardErr } = await admin.rpc('admin_award_fp', {
    p_administrator_id: adminUser.id,
    p_recipient_id: userB.id,
    p_amount: 300,
    p_reason: 'Tournament milestone reward',
    p_idempotency_key: `p4-award-b:${runId}`,
  });
  check(
    'FP Wallet',
    'Authorized admin reward creates immutable ledger record (700 -> 1000 FP)',
    !awardErr &&
      awardRow?.actor_id === adminUser.id &&
      awardRow?.user_id === userB.id &&
      awardRow?.delta === 300 &&
      awardRow?.balance_after === 1000 &&
      awardRow?.reason === 'Tournament milestone reward' &&
      Boolean(awardRow?.created_at),
    awardErr?.message || `bal=${awardRow?.balance_after}, actor=${awardRow?.actor_id}`
  );

  // =========================================================================
  // SECTION 4: SQUAD PERSISTENCE
  // =========================================================================
  // Reset userA to a fresh userC with exact 700 FP for crisp budget boundary checks
  const userC = await createAuthedUser('uc', 'user');

  // Save squad with starters (coins[0]=250, coins[1]=220) and substitute (coins[4]=20) => 490 FP <= 700 FP
  const { data: savedSq, error: savedSqErr } = await userC.client.rpc('save_draft_squad', {
    p_squad_id: null,
    p_name: 'Phase4 Squad',
    p_captain_coin_id: coins[0].id,
    p_coin_ids: [coins[0].id, coins[1].id, coins[4].id],
    p_substitute_coin_ids: [coins[4].id],
  });
  const { data: loadedSq, error: loadedSqErr } = await userC.client.rpc('get_my_draft_squad');
  const subCoin = (loadedSq?.coins || []).find((c) => c.coinId === coins[4].id);
  const capCoin = (loadedSq?.coins || []).find((c) => c.coinId === coins[0].id);
  check(
    'Squad Persistence',
    'Save & reload squad with starters, substitutes, and captain persists roles accurately',
    !savedSqErr &&
      !loadedSqErr &&
      loadedSq?.totalFP === 490 &&
      capCoin?.isCaptain === true &&
      capCoin?.role === 'starter' &&
      subCoin?.isCaptain === false &&
      subCoin?.role === 'substitute',
    savedSqErr?.message || loadedSqErr?.message || `totalFP=${loadedSq?.totalFP}, subRole=${subCoin?.role}`
  );

  // Substitute cannot be captain
  const { error: subCapErr } = await userC.client.rpc('save_draft_squad', {
    p_squad_id: loadedSq?.id ?? null,
    p_name: 'Bad Cap',
    p_captain_coin_id: coins[4].id,
    p_coin_ids: [coins[0].id, coins[4].id],
    p_substitute_coin_ids: [coins[4].id],
  });
  check(
    'Squad Persistence',
    'Substitute cannot be captain',
    Boolean(subCapErr) && /Captain must be a starting character/i.test(subCapErr.message),
    subCapErr?.message || 'unexpected success'
  );

  // Duplicate coins rejected
  const { error: dupCoinErr } = await userC.client.rpc('save_draft_squad', {
    p_squad_id: loadedSq?.id ?? null,
    p_name: 'Dup Coins',
    p_captain_coin_id: coins[0].id,
    p_coin_ids: [coins[0].id, coins[0].id],
    p_substitute_coin_ids: [],
  });
  check(
    'Squad Persistence',
    'Duplicate coins are rejected',
    Boolean(dupCoinErr) && /Duplicate coins/i.test(dupCoinErr.message),
    dupCoinErr?.message || 'unexpected success'
  );

  // Empty starting lineup rejected (all coins as substitutes)
  const { error: noStartErr } = await userC.client.rpc('save_draft_squad', {
    p_squad_id: loadedSq?.id ?? null,
    p_name: 'No Starters',
    p_captain_coin_id: coins[0].id,
    p_coin_ids: [coins[0].id, coins[4].id],
    p_substitute_coin_ids: [coins[0].id, coins[4].id],
  });
  check(
    'Squad Persistence',
    'Empty starting lineup is rejected',
    Boolean(noStartErr),
    noStartErr?.message || 'unexpected success'
  );

  // >20 characters rejected (21 coins)
  const coins21 = coins.slice(1, 22).map((c) => c.id);
  const { error: max20Err } = await userC.client.rpc('save_draft_squad', {
    p_squad_id: loadedSq?.id ?? null,
    p_name: 'Too Many',
    p_captain_coin_id: coins21[0],
    p_coin_ids: coins21,
    p_substitute_coin_ids: [],
  });
  check(
    'Squad Persistence',
    'More than 20 characters are rejected',
    Boolean(max20Err) && /between 1 and 20/i.test(max20Err.message),
    max20Err?.message || 'unexpected success'
  );

  // Over-budget squad rejected (250 + 220 + 210 + 200 = 880 > 700 FP)
  const { error: overBudgetErr } = await userC.client.rpc('save_draft_squad', {
    p_squad_id: loadedSq?.id ?? null,
    p_name: 'Over Budget',
    p_captain_coin_id: coins[0].id,
    p_coin_ids: [coins[0].id, coins[1].id, coins[2].id, coins[3].id],
    p_substitute_coin_ids: [],
  });
  check(
    'Squad Persistence',
    'Over-budget squad (880 > 700 FP) is rejected',
    Boolean(overBudgetErr) && /exceeds FP budget/i.test(overBudgetErr.message),
    overBudgetErr?.message || 'unexpected success'
  );

  // Backwards-compatible 4-arg caller (existing valid squads remain usable)
  const { data: legacySave, error: legacyErr } = await userB.client.rpc('save_draft_squad', {
    p_squad_id: null,
    p_name: 'Legacy 4-arg Squad',
    p_captain_coin_id: coins[0].id,
    p_coin_ids: [coins[0].id, coins[1].id],
  });
  const { data: legacyLoaded } = await userB.client.rpc('get_my_draft_squad');
  check(
    'Squad Persistence',
    'Legacy 4-arg save_draft_squad caller works and defaults roles to starter',
    !legacyErr &&
      Array.isArray(legacySave) &&
      legacySave.length === 1 &&
      (legacyLoaded?.coins || []).every((c) => c.role === 'starter'),
    legacyErr?.message || `coinCount=${legacyLoaded?.coins?.length}`
  );

  // =========================================================================
  // SECTION 5: COMPETITION BEHAVIOUR
  // =========================================================================
  const now = Date.now();
  const iso = (offsetMs) => new Date(now + offsetMs).toISOString();

  const { data: freeComp, error: freeCompErr } = await admin
    .from('competitions')
    .insert({
      name: `Phase4 Weekly Free ${runId}`,
      frequency: 'weekly',
      status: 'registration_open',
      entry_fee: '0',
      max_participants: 100,
      registration_opens_at: iso(-3600_000),
      registration_closes_at: iso(3600_000),
      competition_starts_at: iso(7200_000),
      competition_ends_at: iso(7 * 86400_000),
      is_published: true,
    })
    .select('id,frequency,scoring_version')
    .single();
  if (freeCompErr || !freeComp) throw new Error(`Create freeComp failed: ${freeCompErr?.message}`);
  createdCompetitionIds.push(freeComp.id);

  check(
    'Competition',
    'Weekly competition defaults scoring_version to pct_change_v1',
    freeComp.frequency === 'weekly' && freeComp.scoring_version === 'pct_change_v1',
    `frequency=${freeComp.frequency}, scoring_version=${freeComp.scoring_version}`
  );

  // Join free competition as userC (who has starter + substitute + captain)
  const { data: joinC, error: joinCErr } = await userC.client.rpc('join_competition', {
    p_competition_id: freeComp.id,
  });
  const { data: myEntryC, error: myEntryCErr } = await userC.client.rpc('get_my_competition_entry', {
    p_competition_id: freeComp.id,
  });
  const snapCoins = myEntryC?.squad?.coins || [];
  const snapSub = snapCoins.find((c) => c.coinId === coins[4].id);
  const snapCap = snapCoins.find((c) => c.coinId === coins[0].id);
  check(
    'Competition',
    'Join free competition creates immutable snapshot with salaries, roles, and captain',
    !joinCErr &&
      !myEntryCErr &&
      joinC?.financiallyConfirmed === false &&
      myEntryC?.squad?.isSnapshot === true &&
      snapCap?.isCaptain === true &&
      snapCap?.role === 'starter' &&
      snapCap?.fpPriceSnapshot === 250 &&
      snapSub?.role === 'substitute' &&
      snapSub?.fpPriceSnapshot === 20,
    joinCErr?.message || myEntryCErr?.message || `coins=${snapCoins.length}, subRole=${snapSub?.role}`
  );

  // Opponent selections hidden before lock (userB cannot read userC's snapshot squad or squad_coins via RLS)
  const { data: oppSquads } = await userB.client.from('squads').select('id').eq('id', joinC.squadId);
  const { data: oppSquadCoins } = await userB.client.from('squad_coins').select('coin_id').eq('squad_id', joinC.squadId);
  check(
    'Competition',
    'Blind draft privacy: opponent cannot read locked squad or squad_coins via RLS',
    (oppSquads || []).length === 0 && (oppSquadCoins || []).length === 0,
    `squadsVisible=${oppSquads?.length}, squadCoinsVisible=${oppSquadCoins?.length}`
  );

  // Locked snapshot cannot be modified via save_draft_squad or direct UPDATE/DELETE
  const { error: editSnapRpcErr } = await userC.client.rpc('save_draft_squad', {
    p_squad_id: joinC.squadId,
    p_name: 'Tampered Snapshot',
    p_captain_coin_id: coins[0].id,
    p_coin_ids: [coins[0].id],
    p_substitute_coin_ids: [],
  });
  const { error: directSnapUpdErr } = await admin
    .from('squads')
    .update({ name: 'Tampered' })
    .eq('id', joinC.squadId);
  const { error: directSnapCoinDelErr } = await admin
    .from('squad_coins')
    .delete()
    .eq('squad_id', joinC.squadId);
  check(
    'Competition',
    'Locked competition snapshot is immutable (blocked in RPC and DB triggers)',
    Boolean(editSnapRpcErr) && Boolean(directSnapUpdErr) && Boolean(directSnapCoinDelErr),
    `rpc=${editSnapRpcErr?.message}; upd=${directSnapUpdErr?.message}; del=${directSnapCoinDelErr?.message}`
  );

  // Paid competition entry remains disabled
  const { data: paidComp, error: paidCompErr } = await admin
    .from('competitions')
    .insert({
      name: `Phase4 Weekly Paid ${runId}`,
      frequency: 'weekly',
      status: 'registration_open',
      entry_fee: '10000000',
      max_participants: 100,
      registration_opens_at: iso(-3600_000),
      registration_closes_at: iso(3600_000),
      competition_starts_at: iso(7200_000),
      competition_ends_at: iso(7 * 86400_000),
      is_published: true,
    })
    .select('id')
    .single();
  if (paidCompErr || !paidComp) throw new Error(`Create paidComp failed: ${paidCompErr?.message}`);
  createdCompetitionIds.push(paidComp.id);

  const { error: paidJoinErr } = await userC.client.rpc('join_competition', {
    p_competition_id: paidComp.id,
  });
  check(
    'Competition',
    'Paid USDC competition entry remains disabled',
    Boolean(paidJoinErr) && /Paid USDC entry is disabled/i.test(paidJoinErr.message),
    paidJoinErr?.message || 'unexpected success'
  );

  // =========================================================================
  // SECTION 6: SECURITY & RLS
  // =========================================================================
  // Other user cannot read private FP wallet or FP ledger
  const { data: bReadsAWallet } = await userB.client.from('fp_wallets').select('*').eq('user_id', userA.id);
  const { data: bReadsALedger } = await userB.client.from('fp_ledger').select('*').eq('user_id', userA.id);
  const { data: anonReadsAWallet } = await anonClient.from('fp_wallets').select('*').eq('user_id', userA.id);
  check(
    'Security',
    'Other users and anon cannot read another user FP wallet or ledger',
    (bReadsAWallet || []).length === 0 && (bReadsALedger || []).length === 0 && (anonReadsAWallet || []).length === 0,
    `bWallet=${bReadsAWallet?.length}, bLedger=${bReadsALedger?.length}, anonWallet=${anonReadsAWallet?.length}`
  );

  // Users and even service_role cannot UPDATE or DELETE fp_ledger rows (append-only trigger)
  const { error: userLedgerInsErr } = await userA.client.from('fp_ledger').insert({
    user_id: userA.id,
    entry_type: 'earned',
    delta: 999,
    balance_after: 9999,
    reason: 'Illegal direct insert',
    idempotency_key: `illegal:${runId}`,
  });
  const { error: srvLedgerUpdErr } = await admin
    .from('fp_ledger')
    .update({ delta: 999999 })
    .eq('id', earnRow.id);
  const { error: srvLedgerDelErr } = await admin
    .from('fp_ledger')
    .delete()
    .eq('id', earnRow.id);
  check(
    'Security',
    'fp_ledger is append-only (user INSERT blocked by RLS; UPDATE/DELETE blocked by trigger)',
    Boolean(userLedgerInsErr) &&
      Boolean(srvLedgerUpdErr) && /append-only/i.test(srvLedgerUpdErr.message) &&
      Boolean(srvLedgerDelErr) && /append-only/i.test(srvLedgerDelErr.message),
    `ins=${userLedgerInsErr?.message}; upd=${srvLedgerUpdErr?.message}; del=${srvLedgerDelErr?.message}`
  );

  // Service-role-only RPCs reject anon and authenticated users
  const protectedRpcs = [
    ['ensure_fp_wallet', { p_user_id: userA.id }],
    [
      'apply_fp_ledger_entry',
      {
        p_user_id: userA.id,
        p_entry_type: 'earned',
        p_delta: 50,
        p_reason: 'Unauthorized call',
        p_idempotency_key: `unauth-apply:${runId}`,
      },
    ],
    [
      'admin_award_fp',
      {
        p_administrator_id: adminUser.id,
        p_recipient_id: userA.id,
        p_amount: 50,
        p_reason: 'Unauthorized call',
        p_idempotency_key: `unauth-award:${runId}`,
      },
    ],
  ];
  for (const [fn, args] of protectedRpcs) {
    const { error: anonErr } = await anonClient.rpc(fn, args);
    const { error: userErr } = await userA.client.rpc(fn, args);
    const { error: admClientErr } = await adminUser.client.rpc(fn, args);
    check(
      'Security',
      `Service-role-only RPC ${fn} rejects anon, user, and authenticated admin JWT`,
      Boolean(anonErr) && Boolean(userErr) && Boolean(admClientErr),
      `anon=${Boolean(anonErr)}, user=${Boolean(userErr)}, adminJwt=${Boolean(admClientErr)}`
    );
  }

  // Ordinary user and ordinary admin cannot escalate to super_admin via profiles UPDATE
  const { error: userEscErr } = await userA.client.from('profiles').update({ role: 'super_admin' }).eq('id', userA.id);
  const { data: userAAfter } = await admin.from('profiles').select('role').eq('id', userA.id).single();
  const { error: admEscErr } = await adminUser.client.from('profiles').update({ role: 'super_admin' }).eq('id', userA.id);
  const { data: userAAfterAdm } = await admin.from('profiles').select('role').eq('id', userA.id).single();
  check(
    'Security',
    'Ordinary user and ordinary admin cannot grant super_admin privileges',
    userAAfter?.role === 'user' && userAAfterAdm?.role === 'user',
    `userEscErr=${userEscErr?.message || 'rls_0_rows'}, admEscErr=${admEscErr?.message || 'rls_0_rows'}, finalRole=${userAAfterAdm?.role}`
  );

  // =========================================================================
  // SECTION 7: CLEANUP (ONLY DISPOSABLE TEST RECORDS FROM THIS RUN)
  // =========================================================================
  console.log('\n--- Cleaning up disposable test records ---');
  let cleanupNotes = [];
  for (const compId of createdCompetitionIds) {
    const { error: delCompErr } = await admin.from('competitions').delete().eq('id', compId);
    if (delCompErr) cleanupNotes.push(`competition ${compId}: ${delCompErr.message}`);
  }
  for (const uid of createdUserIds) {
    // Delete draft squads first (snapshots are intentionally immutable)
    await admin.from('squads').delete().eq('user_id', uid).is('competition_id', null).eq('is_snapshot', false);
  }
  for (const coinId of createdCoinIds) {
    const { error: delCoinErr } = await admin.from('coins').delete().eq('id', coinId);
    if (delCoinErr) cleanupNotes.push(`coin ${coinId} retained (referenced by immutable snapshot): ${delCoinErr.message}`);
  }
  for (const uid of createdUserIds) {
    const { error: delUserErr } = await admin.auth.admin.deleteUser(uid);
    if (delUserErr) cleanupNotes.push(`user ${uid} retained (protected by append-only fp_ledger/snapshot trigger): ${delUserErr.message}`);
  }
  if (cleanupNotes.length > 0) {
    console.log(`Cleanup notes (${cleanupNotes.length} immutable-protected items):`);
    for (const note of cleanupNotes.slice(0, 5)) console.log(`  - ${note}`);
  } else {
    console.log('All disposable test records cleaned up cleanly.');
  }

  const passed = results.filter((r) => r.passed).length;
  const failed = results.filter((r) => !r.passed).length;
  console.log(`\n=== SUMMARY: ${passed}/${results.length} passed, ${failed} failed ===`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error('FATAL:', err.message || err);
  process.exit(1);
});
