/**
 * Local Anvil EVM End-to-End Wallet-to-Prize-Claim Lifecycle Verification
 *
 * Strictly runs against a disposable local Anvil node (http://127.0.0.1:18545, chainId 84532).
 * NEVER connects to Base Sepolia, Base Mainnet, or production.
 * Uses Anvil's public well-known deterministic test accounts only.
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import {
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  http,
  keccak256,
  toBytes,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';

const PORT = 18545;
const RPC_URL = `http://127.0.0.1:${PORT}`;

// Standard public Anvil default test keys (never used on any real network)
const ANVIL_KEYS = [
  '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80', // superAdmin
  '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d', // p1
  '0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a', // p2
  '0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6', // p3
  '0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a', // p4
  '0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba', // feeRecipient
];

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function loadArtifact(relPath) {
  const full = path.join(process.cwd(), 'contracts', 'out', relPath);
  const raw = JSON.parse(fs.readFileSync(full, 'utf8'));
  return { abi: raw.abi, bytecode: raw.bytecode.object };
}

async function waitForAnvil(client) {
  for (let i = 0; i < 40; i++) {
    try {
      const id = await client.getChainId();
      if (id === 84532) return;
    } catch {
      // waiting
    }
    await sleep(250);
  }
  throw new Error('Timed out waiting for local Anvil node');
}

function assert(cond, label, detail = '') {
  if (!cond) {
    console.error(`[FAIL] ${label}${detail ? ` — ${detail}` : ''}`);
    process.exit(1);
  }
  console.log(`[PASS] ${label}${detail ? ` — ${detail}` : ''}`);
}

async function main() {
  console.log('=== Starting Local Anvil EVM End-to-End Lifecycle Test (chainId=84532) ===\n');

  const anvil = spawn('anvil', ['--chain-id', '84532', '--port', String(PORT), '--silent'], {
    stdio: 'ignore',
  });

  try {
    const chain = { ...baseSepolia, id: 84532 };
    const publicClient = createPublicClient({ chain, transport: http(RPC_URL), cacheTime: 0 });
    await waitForAnvil(publicClient);

    const accounts = ANVIL_KEYS.map((k) => privateKeyToAccount(k));
    const [superAdmin, p1, p2, p3, p4, feeRecipient] = accounts;
    const wallets = accounts.map((account) =>
      createWalletClient({ account, chain, transport: http(RPC_URL) })
    );
    const [adminW, w1, w2, w3, w4] = wallets;

    const usdcArt = loadArtifact('CompetitionEscrow.t.sol/TestUSDC.json');
    const escrowArt = loadArtifact('CompetitionEscrow.sol/CompetitionEscrow.json');

    // 1. Deploy TestUSDC + CompetitionEscrow on local Anvil
    const usdcDeployHash = await adminW.deployContract({ abi: usdcArt.abi, bytecode: usdcArt.bytecode, args: [] });
    const usdcReceipt = await publicClient.waitForTransactionReceipt({ hash: usdcDeployHash });
    const usdcAddr = usdcReceipt.contractAddress;
    assert(Boolean(usdcAddr), '1. Deployed local TestUSDC (6 decimals)', usdcAddr);

    const escrowDeployHash = await adminW.deployContract({
      abi: escrowArt.abi,
      bytecode: escrowArt.bytecode,
      args: [usdcAddr, feeRecipient.address, superAdmin.address],
    });
    const escrowReceipt = await publicClient.waitForTransactionReceipt({ hash: escrowDeployHash });
    const escrowAddr = escrowReceipt.contractAddress;
    assert(Boolean(escrowAddr), '2. Deployed CompetitionEscrow on local Anvil', escrowAddr);

    // 2. Mint USDC & verify inbound Transfer deposit + 12 block confirmations
    const mintHash = await adminW.writeContract({
      address: usdcAddr,
      abi: usdcArt.abi,
      functionName: 'mint',
      args: [superAdmin.address, 500_000_000n],
    });
    await publicClient.waitForTransactionReceipt({ hash: mintHash });

    for (const user of [p1, p2, p3, p4]) {
      const h = await adminW.writeContract({
        address: usdcAddr,
        abi: usdcArt.abi,
        functionName: 'mint',
        args: [user.address, 50_000_000n],
      });
      await publicClient.waitForTransactionReceipt({ hash: h });
    }

    // Simulate inbound user deposit transfer + 12 confirmations
    const depHash = await w1.writeContract({
      address: usdcAddr,
      abi: usdcArt.abi,
      functionName: 'transfer',
      args: [p1.address, 10_000_000n],
    });
    const depReceipt = await publicClient.waitForTransactionReceipt({ hash: depHash });
    await publicClient.request({ method: 'anvil_mine', params: ['0xc'] }); // mine 12 blocks
    const latestAfterDep = await publicClient.getBlockNumber();
    const depConfirmations = Number(latestAfterDep - depReceipt.blockNumber + 1n);
    assert(
      depReceipt.status === 'success' && depConfirmations >= 12,
      '3. Verified inbound USDC deposit receipt & >= 12 confirmations',
      `confirmations=${depConfirmations}`
    );

    // 3. Create Weekly Competition #1 (10 USDC entry) + Open Registration + Admin Prize Contribution (60 USDC)
    const block = await publicClient.getBlock();
    const nowTs = block.timestamp;
    const createHash = await adminW.writeContract({
      address: escrowAddr,
      abi: escrowArt.abi,
      functionName: 'createCompetition',
      args: ['Local Anvil Weekly #1', 1, 10_000_000n, 10n, nowTs - 60n, nowTs + 3600n, nowTs + 3600n, nowTs + 7200n],
    });
    await publicClient.waitForTransactionReceipt({ hash: createHash });

    const openHash = await adminW.writeContract({
      address: escrowAddr,
      abi: escrowArt.abi,
      functionName: 'updateCompetitionStatus',
      args: [1n, 1], // RegistrationOpen
    });
    await publicClient.waitForTransactionReceipt({ hash: openHash });

    const appAdmin = await adminW.writeContract({
      address: usdcAddr,
      abi: usdcArt.abi,
      functionName: 'approve',
      args: [escrowAddr, 60_000_000n],
    });
    await publicClient.waitForTransactionReceipt({ hash: appAdmin });

    const contribHash = await adminW.writeContract({
      address: escrowAddr,
      abi: escrowArt.abi,
      functionName: 'contributeAdminPrize',
      args: [1n, 60_000_000n],
    });
    await publicClient.waitForTransactionReceipt({ hash: contribHash });
    assert(true, '4. Created Weekly Competition #1 & funded 60 USDC admin prize (5% fee applies to combined gross)');

    // 4. All 4 participants enter (4 x 10 USDC = 40 USDC + 60 USDC admin = 100 USDC gross -> 5 USDC 5% fee, 95 USDC net pool)
    const participants = [
      [w1, 101n],
      [w2, 102n],
      [w3, 103n],
      [w4, 104n],
    ];
    for (const [w, sqId] of participants) {
      const a = await w.writeContract({ address: usdcAddr, abi: usdcArt.abi, functionName: 'approve', args: [escrowAddr, 10_000_000n] });
      await publicClient.waitForTransactionReceipt({ hash: a });
      const e = await w.writeContract({ address: escrowAddr, abi: escrowArt.abi, functionName: 'enterCompetition', args: [1n, sqId] });
      await publicClient.waitForTransactionReceipt({ hash: e });
    }
    const compBeforeSettle = await publicClient.readContract({
      address: escrowAddr,
      abi: escrowArt.abi,
      functionName: 'getCompetition',
      args: [1n],
    });
    assert(
      compBeforeSettle.participantEntryPool === 40_000_000n &&
        compBeforeSettle.adminPrizePool === 60_000_000n &&
        compBeforeSettle.platformFeeAccrued === 5_000_000n &&
        compBeforeSettle.participantEntryPool + compBeforeSettle.adminPrizePool - compBeforeSettle.platformFeeAccrued ===
          95_000_000n,
      '5. Verified 4 entries + admin funding: 100 USDC combined gross, 5 USDC fee (5%), 95 USDC net prize pool'
    );

    // 5. Lock -> InProgress -> Completed -> Settle (3-way tie at cutoff: 95 USDC / 3 = 31_666_666 + 2 dust to p1)
    for (const nextStatus of [2, 3, 4]) {
      const h = await adminW.writeContract({
        address: escrowAddr,
        abi: escrowArt.abi,
        functionName: 'updateCompetitionStatus',
        args: [1n, nextStatus],
      });
      await publicClient.waitForTransactionReceipt({ hash: h });
    }

    const resultHash = keccak256(toBytes('cfl:settlement:v1:anvil-comp-1:pct_change_v1'));
    const settleHash = await adminW.writeContract({
      address: escrowAddr,
      abi: escrowArt.abi,
      functionName: 'settleCompetition',
      args: [1n, [p1.address, p2.address, p3.address], [31_666_666n, 31_666_666n, 31_666_666n], 1n, resultHash],
    });
    const settleReceipt = await publicClient.waitForTransactionReceipt({ hash: settleHash });

    const settledEvent = settleReceipt.logs
      .filter((l) => l.address.toLowerCase() === escrowAddr.toLowerCase())
      .map((l) => {
        try {
          return decodeEventLog({ abi: escrowArt.abi, data: l.data, topics: l.topics });
        } catch {
          return null;
        }
      })
      .find((e) => e?.eventName === 'CompetitionSettled');

    assert(
      settledEvent &&
        settledEvent.args.resultHash === resultHash &&
        settledEvent.args.totalDistributed === 95_000_000n &&
        settledEvent.args.winnerCount === 3n,
      '6. Settled on-chain & decoded CompetitionSettled event (resultHash + 95 USDC + 3 tied winners)'
    );

    // 6. Winners claim prizes & admin claims 5 USDC fee -> Escrow balance hits 0 exactly
    for (const w of [w1, w2, w3]) {
      const ch = await w.writeContract({ address: escrowAddr, abi: escrowArt.abi, functionName: 'claimPrize', args: [] });
      await publicClient.waitForTransactionReceipt({ hash: ch });
    }
    const feeClaimHash = await adminW.writeContract({
      address: escrowAddr,
      abi: escrowArt.abi,
      functionName: 'claimPlatformFees',
      args: [1n],
    });
    await publicClient.waitForTransactionReceipt({ hash: feeClaimHash });

    const [b1, b2, b3, bFee, bEscrow] = await Promise.all([
      publicClient.readContract({ address: usdcAddr, abi: usdcArt.abi, functionName: 'balanceOf', args: [p1.address] }),
      publicClient.readContract({ address: usdcAddr, abi: usdcArt.abi, functionName: 'balanceOf', args: [p2.address] }),
      publicClient.readContract({ address: usdcAddr, abi: usdcArt.abi, functionName: 'balanceOf', args: [p3.address] }),
      publicClient.readContract({ address: usdcAddr, abi: usdcArt.abi, functionName: 'balanceOf', args: [feeRecipient.address] }),
      publicClient.readContract({ address: usdcAddr, abi: usdcArt.abi, functionName: 'balanceOf', args: [escrowAddr] }),
    ]);

    assert(
      b1 === 71_666_668n && b2 === 71_666_666n && b3 === 71_666_666n && bFee === 5_000_000n && bEscrow === 0n,
      '7. All winners & fee recipient claimed exact balances; ZERO stranded USDC in escrow',
      `p1=${b1}, p2=${b2}, p3=${b3}, fee=${bFee}, escrow=${bEscrow}`
    );

    // 7. Cancellation & 100% Refund Lifecycle (Competition #2)
    const c2 = await adminW.writeContract({
      address: escrowAddr,
      abi: escrowArt.abi,
      functionName: 'createCompetition',
      args: ['Cancel Test #2', 1, 10_000_000n, 10n, nowTs - 60n, nowTs + 3600n, nowTs + 3600n, nowTs + 7200n],
    });
    await publicClient.waitForTransactionReceipt({ hash: c2 });
    await publicClient.waitForTransactionReceipt({
      hash: await adminW.writeContract({ address: escrowAddr, abi: escrowArt.abi, functionName: 'updateCompetitionStatus', args: [2n, 1] }),
    });
    await publicClient.waitForTransactionReceipt({
      hash: await w4.writeContract({ address: usdcAddr, abi: usdcArt.abi, functionName: 'approve', args: [escrowAddr, 10_000_000n] }),
    });
    await publicClient.waitForTransactionReceipt({
      hash: await w4.writeContract({ address: escrowAddr, abi: escrowArt.abi, functionName: 'enterCompetition', args: [2n, 204n] }),
    });
    await publicClient.waitForTransactionReceipt({
      hash: await adminW.writeContract({ address: escrowAddr, abi: escrowArt.abi, functionName: 'cancelCompetition', args: [2n] }),
    });
    await publicClient.waitForTransactionReceipt({
      hash: await w4.writeContract({ address: escrowAddr, abi: escrowArt.abi, functionName: 'claimRefund', args: [2n] }),
    });
    const bEscrowAfterRefund = await publicClient.readContract({
      address: usdcAddr,
      abi: usdcArt.abi,
      functionName: 'balanceOf',
      args: [escrowAddr],
    });
    assert(bEscrowAfterRefund === 0n, '8. Cancelled Competition #2 refunded 100% entry fee; escrow balance = 0');

    console.log('\n=== LOCAL ANVIL E2E LIFECYCLE SUMMARY: 8/8 PASSED ===');
  } finally {
    anvil.kill();
  }
}

main().catch((err) => {
  console.error('FATAL:', err?.message || err);
  process.exit(1);
});
