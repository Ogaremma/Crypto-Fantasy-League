'use client';

import { useState } from 'react';
import { useFormState } from 'react-dom';
import { useRouter } from 'next/navigation';
import {
  cancelCustodialWithdrawalAction,
  requestCustodialWithdrawalAction,
  type WithdrawalRequestActionState,
} from './actions';
import { BASE_SEPOLIA_USDC_ADDRESS } from '@/lib/custodial-usdc';
import { formatUSDC, formatUtcTimestamp } from '@/lib/formatters';
import {
  confirmPendingAuthorizationOnce,
  enrollBrowserPasskey,
  signBroadcastAndPollParticipantTx,
  type ParticipantTxLifecycleStatus,
} from '@/lib/participant-wallet-client';

const initialState: WithdrawalRequestActionState = { ok: false, message: null, error: null };

function formatLedgerEntryLabel(entryType: string): string {
  switch (entryType) {
    case 'deposit_verified':
      return 'USDC Deposit';
    case 'competition_reserve':
      return 'Competition Entry Reserve';
    case 'competition_pool_transfer':
      return 'Competition Entry Confirmed';
    case 'prize_settlement':
      return 'Competition Prize';
    case 'competition_refund':
      return 'Competition Refund';
    case 'withdrawal_reserve':
      return 'Send / Withdrawal Reserved';
    case 'withdrawal_confirmed':
      return 'Send / Withdrawal Confirmed';
    case 'withdrawal_released':
      return 'Withdrawal Released';
    default:
      return entryType.replaceAll('_', ' ');
  }
}

export function CustodialUsdcActions({
  schemaAvailable,
  depositAddress,
  walletProvisionStatus = null,
  walletProvisionMessage = null,
  availableBaseUnitsStr,
  depositVerificationEnabled = false,
  passkeyEnrollmentEnabled = false,
  participantTxEnabled = false,
  initialPasskeys = [],
  withdrawals,
  transactions = [],
  prizeClaims = [],
}: {
  schemaAvailable: boolean;
  depositAddress: string | null;
  walletProvisionStatus?: 'ready' | 'not_configured' | 'integration_pending' | 'error' | null;
  walletProvisionMessage?: string | null;
  availableBaseUnitsStr: string;
  depositVerificationEnabled?: boolean;
  passkeyEnrollmentEnabled?: boolean;
  participantTxEnabled?: boolean;
  initialPasskeys?: Array<{
    id: string;
    credentialId: string;
    rpId: string;
    authenticatorName: string;
    transports: string[];
    createdAt: string;
  }>;
  withdrawals: Array<{
    id: string;
    destinationAddress: string;
    amountBaseUnitsStr: string;
    status: string;
    txHash: string | null;
    failureReason: string | null;
    createdAt: string;
  }>;
  prizeClaims?: Array<{
    id: string;
    competitionId: string;
    competitionName: string | null;
    amountBaseUnitsStr: string;
    status: string;
    creditStatus: string;
    claimTxHash: string | null;
    claimedAt: string | null;
    creditedAt: string | null;
    creditError: string | null;
  }>;
  transactions?: Array<{
    id: string;
    entryType: string;
    direction: 'debit' | 'credit';
    amountBaseUnitsStr: string;
    balanceAfterBaseUnitsStr: string;
    competitionId: string | null;
    txHash: string | null;
    createdAt: string;
  }>;
}) {
  const router = useRouter();
  const [copied, setCopied] = useState(false);
  const [provisionedAddress, setProvisionedAddress] = useState<string | null>(depositAddress);
  const [provisionState, setProvisionState] = useState<{ status: ParticipantTxLifecycleStatus; message: string | null }>({
    status: walletProvisionStatus === 'error' ? 'failed' : 'idle',
    message: walletProvisionMessage,
  });
  const effectiveDepositAddress = depositAddress ?? provisionedAddress;
  const [state, formAction] = useFormState(requestCustodialWithdrawalAction, initialState);
  const [cancelState, cancelAction] = useFormState(cancelCustodialWithdrawalAction, initialState);

  const [passkeys, setPasskeys] = useState(initialPasskeys);
  const [passkeyLabel, setPasskeyLabel] = useState('My Base Sepolia Passkey');
  const [passkeyState, setPasskeyState] = useState<{ status: ParticipantTxLifecycleStatus; message: string | null }>({
    status: 'idle',
    message: null,
  });

  const [depositTxHash, setDepositTxHash] = useState('');
  const [depositState, setDepositState] = useState<{ status: ParticipantTxLifecycleStatus; message: string | null }>({
    status: 'idle',
    message: null,
  });

  const [txState, setTxState] = useState<{
    status: ParticipantTxLifecycleStatus;
    message: string | null;
    txHash: string | null;
    authorizationId: string | null;
  }>({ status: 'idle', message: null, txHash: null, authorizationId: null });

  const activePasskeyId = passkeys[0]?.id ?? null;

  const handleCopy = async () => {
    if (!effectiveDepositAddress || typeof navigator === 'undefined') return;
    try {
      await navigator.clipboard.writeText(effectiveDepositAddress);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleProvisionWallet = async () => {
    setProvisionState({ status: 'pending', message: 'Provisioning Base Sepolia in-app wallet...' });
    try {
      const res = await fetch('/api/wallet/provision', { method: 'POST' });
      const json = await res.json().catch(() => null);
      if (!res.ok || json?.status !== 'ready' || !json?.address) {
        setProvisionState({
          status: 'failed',
          message: json?.message || json?.error || 'Wallet provisioning did not complete. Please retry.',
        });
        return;
      }
      setProvisionedAddress(String(json.address));
      setProvisionState({ status: 'confirmed', message: 'Base Sepolia in-app wallet is ready.' });
      router.refresh();
    } catch (err) {
      setProvisionState({
        status: 'failed',
        message: err instanceof Error ? err.message : 'Wallet provisioning failed.',
      });
    }
  };

  const handleEnrollPasskey = async () => {
    setPasskeyState({ status: 'pending', message: 'Waiting for browser passkey prompt...' });
    try {
      const created = await enrollBrowserPasskey(passkeyLabel.trim() || 'CFL Base Sepolia Passkey');
      setPasskeys((prev) => [created, ...prev]);
      setPasskeyState({ status: 'confirmed', message: `Passkey "${created.authenticatorName}" registered for Base Sepolia approvals.` });
      router.refresh();
    } catch (err) {
      setPasskeyState({
        status: 'failed',
        message: err instanceof Error ? err.message : 'Passkey registration failed.',
      });
    }
  };

  const handleVerifyDeposit = async (e: React.FormEvent) => {
    e.preventDefault();
    const hash = depositTxHash.trim();
    if (!/^0x[a-fA-F0-9]{64}$/.test(hash)) {
      setDepositState({ status: 'failed', message: 'Enter a valid 0x Base Sepolia transaction hash (66 characters).' });
      return;
    }
    setDepositState({ status: 'pending', message: 'Verifying native Base Sepolia USDC transfer (>=12 confirmations)...' });
    try {
      const res = await fetch('/api/wallet/deposits/verify', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ txHash: hash }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        setDepositState({ status: 'failed', message: json?.error || 'Deposit could not be verified yet.' });
        return;
      }
      setDepositState({
        status: 'confirmed',
        message: `Deposit verified and credited (${json.creditedCount} transfer).`,
      });
      setDepositTxHash('');
      router.refresh();
    } catch (err) {
      setDepositState({
        status: 'failed',
        message: err instanceof Error ? err.message : 'Deposit verification failed.',
      });
    }
  };

  const runParticipantTx = async (
    operation:
      | { kind: 'withdraw'; withdrawalId: string }
      | { kind: 'claim'; competitionId: string }
      | { kind: 'claimAggregate' }
  ) => {
    if (!activePasskeyId) {
      setTxState({ status: 'failed', message: 'Register a passkey before signing transactions.', txHash: null, authorizationId: null });
      return;
    }
    setTxState({ status: 'pending', message: 'Preparing transaction...', txHash: null, authorizationId: null });
    try {
      const result = await signBroadcastAndPollParticipantTx({
        passkeyId: activePasskeyId,
        operation,
        onUpdate: (u) =>
          setTxState((prev) => ({
            status: u.status,
            message: u.message,
            txHash: u.txHash ?? prev.txHash,
            authorizationId: prev.authorizationId,
          })),
      });
      setTxState({
        status: result.status,
        txHash: result.txHash,
        authorizationId: result.authorizationId,
        message:
          result.status === 'confirmed'
            ? `Confirmed on Base Sepolia (${result.confirmations}/${result.required} confirmations).`
            : `Pending finality (${result.confirmations}/${result.required} confirmations). Use Refresh Status below.`,
      });
      router.refresh();
    } catch (err) {
      setTxState((prev) => ({
        status: 'failed',
        txHash: prev.txHash,
        authorizationId: prev.authorizationId,
        message: err instanceof Error ? err.message : 'Transaction failed.',
      }));
    }
  };

  const handleRecheckPendingTx = async () => {
    if (!txState.authorizationId) return;
    setTxState((prev) => ({ ...prev, status: 'pending', message: 'Checking Base Sepolia confirmations...' }));
    try {
      const res = await confirmPendingAuthorizationOnce(txState.authorizationId);
      setTxState({
        status: res.status,
        txHash: res.txHash,
        authorizationId: txState.authorizationId,
        message:
          res.status === 'confirmed'
            ? `Confirmed on Base Sepolia (${res.confirmations}/${res.required} confirmations).`
            : `Still pending (${res.confirmations}/${res.required} confirmations).`,
      });
      if (res.status === 'confirmed') router.refresh();
    } catch (err) {
      setTxState((prev) => ({
        ...prev,
        status: 'failed',
        message: err instanceof Error ? err.message : 'Confirmation check failed.',
      }));
    }
  };

  const claimablePrizes = prizeClaims.filter((c) => c.status === 'claimable');

  return (
    <div className="space-y-4">
      <div className="card-glass p-4 sm:p-5 text-xs leading-relaxed text-[var(--color-text-secondary)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-semibold text-[var(--color-text-primary)]">
            Deposit Base Sepolia USDC (No MetaMask Connection Needed)
          </p>
          {effectiveDepositAddress ? (
            <button type="button" onClick={handleCopy} className="btn-outline btn-sm">
              {copied ? 'Copied' : 'Copy Address'}
            </button>
          ) : schemaAvailable ? (
            <button
              type="button"
              onClick={handleProvisionWallet}
              disabled={provisionState.status === 'pending'}
              className="btn-outline btn-sm"
            >
              {provisionState.status === 'pending'
                ? 'Provisioning...'
                : walletProvisionStatus === 'error' || provisionState.status === 'failed'
                  ? 'Retry Wallet Provisioning'
                  : 'Provision In-App Wallet'}
            </button>
          ) : null}
        </div>
        <p className="mt-1.5">
          {effectiveDepositAddress ? (
            <>
              Base Sepolia native USDC address (<span className="font-mono">{BASE_SEPOLIA_USDC_ADDRESS}</span>):{' '}
              <span className="font-mono font-semibold text-[var(--color-text-primary)] break-all">{effectiveDepositAddress}</span>.
              {depositVerificationEnabled
                ? ' Deposits credit automatically after 12 Base Sepolia confirmations, or paste a confirmed tx hash below to verify immediately.'
                : ' Signing and automatic deposit verification remain disabled until enabled for Base Sepolia testing.'}
            </>
          ) : (
            <>
              {provisionState.message ||
                'In-app Base Sepolia deposit address is not provisioned yet.'}{' '}
              Native Base Sepolia USDC contract: <span className="font-mono">{BASE_SEPOLIA_USDC_ADDRESS}</span> (Chain
              ID 84532).
            </>
          )}
        </p>
        {effectiveDepositAddress && depositVerificationEnabled ? (
          <form onSubmit={handleVerifyDeposit} className="mt-3 flex flex-col gap-2 border-t border-[var(--color-border)] pt-3 sm:flex-row">
            <input
              value={depositTxHash}
              onChange={(e) => setDepositTxHash(e.target.value)}
              placeholder="Paste Base Sepolia USDC deposit tx hash (0x...)"
              className="input flex-1 text-xs font-mono"
              disabled={depositState.status === 'pending'}
            />
            <button
              type="submit"
              disabled={depositState.status === 'pending'}
              className="btn-outline btn-sm shrink-0"
            >
              {depositState.status === 'pending' ? 'Verifying...' : 'Verify Deposit'}
            </button>
          </form>
        ) : null}
        {depositState.status !== 'idle' && depositState.message ? (
          <p
            className={`mt-2 text-xs ${
              depositState.status === 'confirmed'
                ? 'text-[var(--color-positive)]'
                : depositState.status === 'failed'
                  ? 'text-[var(--color-negative)]'
                  : 'text-[var(--color-warning)]'
            }`}
          >
            Status: <span className="uppercase font-semibold">{depositState.status}</span> — {depositState.message}
          </p>
        ) : null}
      </div>

      {effectiveDepositAddress ? (
        <div className="card-glass p-4 sm:p-5 text-xs leading-relaxed text-[var(--color-text-secondary)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-semibold text-[var(--color-text-primary)]">
                Turnkey Passkey Signing (Base Sepolia)
              </p>
              <p className="mt-0.5 text-[var(--color-text-muted)]">
                Private keys never enter the app or database. Register a device passkey to approve USDC escrow entries, prize claims, and withdrawals.
              </p>
            </div>
            <span className={passkeys.length > 0 ? 'badge-success' : 'badge-default'}>
              {passkeys.length > 0 ? `${passkeys.length} Passkey Active` : 'No Passkey Registered'}
            </span>
          </div>
          {passkeyEnrollmentEnabled ? (
            <div className="mt-3 flex flex-col gap-2 sm:flex-row">
              <input
                value={passkeyLabel}
                onChange={(e) => setPasskeyLabel(e.target.value)}
                placeholder="Passkey device label"
                className="input flex-1 text-xs"
                disabled={passkeyState.status === 'pending'}
              />
              <button
                type="button"
                onClick={handleEnrollPasskey}
                disabled={passkeyState.status === 'pending'}
                className="btn-outline btn-sm shrink-0"
              >
                {passkeyState.status === 'pending' ? 'Registering...' : 'Register Passkey'}
              </button>
            </div>
          ) : (
            <p className="mt-2 text-[var(--color-text-muted)]">
              Passkey enrollment is currently disabled on this environment.
            </p>
          )}
          {passkeyState.status !== 'idle' && passkeyState.message ? (
            <p
              className={`mt-2 text-xs ${
                passkeyState.status === 'confirmed'
                  ? 'text-[var(--color-positive)]'
                  : passkeyState.status === 'failed'
                    ? 'text-[var(--color-negative)]'
                    : 'text-[var(--color-warning)]'
              }`}
            >
              Status: <span className="uppercase font-semibold">{passkeyState.status}</span> — {passkeyState.message}
            </p>
          ) : null}
          {passkeys.length > 0 ? (
            <ul className="mt-2 space-y-1 text-[11px] text-[var(--color-text-muted)]">
              {passkeys.map((pk) => (
                <li key={pk.id} className="font-mono">
                  {pk.authenticatorName} · RP: {pk.rpId} · {formatUtcTimestamp(pk.createdAt)}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {txState.status !== 'idle' && txState.message ? (
        <div
          className={`card-glass p-4 text-xs ${
            txState.status === 'confirmed'
              ? 'border-[var(--color-positive)] text-[var(--color-positive)]'
              : txState.status === 'failed'
                ? 'border-[var(--color-negative)] text-[var(--color-negative)]'
                : 'border-[var(--color-warning)] text-[var(--color-warning)]'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="font-semibold uppercase">Transaction {txState.status}:</span> {txState.message}
              {txState.txHash ? (
                <>
                  {' '}
                  <a
                    href={`https://sepolia.basescan.org/tx/${txState.txHash}`}
                    target="_blank"
                    rel="noreferrer"
                    className="font-mono underline"
                  >
                    {txState.txHash.slice(0, 10)}…
                  </a>
                </>
              ) : null}
            </div>
            {txState.status === 'pending' && txState.authorizationId ? (
              <button type="button" onClick={handleRecheckPendingTx} className="btn-outline btn-sm">
                Refresh Status
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {schemaAvailable ? (
        <div className="card-glass p-4 sm:p-5">
          <h3 className="text-sm font-semibold text-[var(--color-text-primary)]">
            Send / Withdraw Base Sepolia USDC
          </h3>
          <p className="mt-1 text-xs text-[var(--color-text-muted)]">
            Send USDC from your in-app wallet to any external Base Sepolia address. Requires MFA (AAL2) and reserves
            your available balance atomically. Automated on-chain signing remains disabled (fail-closed) until an
            approved KMS/enclave signing worker is active. Token swaps are not supported.
          </p>
          <form action={formAction} className="mt-3 grid gap-3 sm:grid-cols-3">
            <input
              name="destinationAddress"
              placeholder="Base Sepolia 0x... destination"
              className="input text-xs font-mono sm:col-span-2"
              required
              disabled={BigInt(availableBaseUnitsStr || '0') <= 0n}
            />
            <input
              name="amountUsdc"
              placeholder="Amount (USDC)"
              inputMode="decimal"
              className="input text-xs font-mono"
              required
              disabled={BigInt(availableBaseUnitsStr || '0') <= 0n}
            />
            <div className="sm:col-span-3 flex flex-wrap items-center justify-between gap-2">
              <button
                type="submit"
                disabled={BigInt(availableBaseUnitsStr || '0') <= 0n}
                className="btn-outline btn-sm disabled:cursor-not-allowed disabled:opacity-50"
              >
                Send / Reserve Withdrawal
              </button>
              {state.error ? <span className="text-xs text-[var(--color-negative)]">{state.error}</span> : null}
              {state.message ? <span className="text-xs text-[var(--color-positive)]">{state.message}</span> : null}
            </div>
          </form>

          <div className="mt-4 overflow-x-auto border-t border-[var(--color-border)] pt-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-[var(--color-text-tertiary)]">
                Competition Prize Claims &amp; Credit Status
              </h4>
              {participantTxEnabled && activePasskeyId && claimablePrizes.length > 0 ? (
                <button
                  type="button"
                  disabled={txState.status === 'pending'}
                  onClick={() =>
                    runParticipantTx(
                      claimablePrizes.length > 1
                        ? { kind: 'claimAggregate' }
                        : { kind: 'claim', competitionId: claimablePrizes[0].competitionId }
                    )
                  }
                  className="btn-outline btn-sm"
                >
                  {claimablePrizes.length > 1 ? 'Claim All Prizes (Passkey)' : 'Claim Prize (Passkey)'}
                </button>
              ) : null}
            </div>
            {prizeClaims.length === 0 ? (
              <p className="py-3 text-xs text-[var(--color-text-muted)]">
                No competition prize allocations recorded yet.
              </p>
            ) : (
              <table className="w-full min-w-[540px] text-xs">
                <thead>
                  <tr className="border-b border-[var(--color-border)] text-left text-[var(--color-text-tertiary)]">
                    <th className="py-2 pr-3">Competition</th>
                    <th className="py-2 pr-3 text-right">Prize</th>
                    <th className="py-2 pr-3">On-chain Claim</th>
                    <th className="py-2 pr-3">USDC Credit</th>
                    <th className="py-2">BaseScan Tx</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border)]">
                  {prizeClaims.map((claim) => {
                    const creditLabel =
                      claim.creditStatus === 'credited'
                        ? 'Credited to in-app balance'
                        : claim.creditStatus === 'failed'
                          ? 'Credit failed — admin re-verify can retry'
                          : claim.status === 'claimed'
                            ? 'Awaiting credit'
                            : 'Claim on-chain to receive';
                    const tone =
                      claim.creditStatus === 'credited'
                        ? 'text-[var(--color-positive)]'
                        : claim.creditStatus === 'failed'
                          ? 'text-[var(--color-negative)]'
                          : 'text-[var(--color-text-secondary)]';
                    return (
                      <tr key={claim.id}>
                        <td className="py-2 pr-3 text-[var(--color-text-primary)]">
                          {claim.competitionName ?? claim.competitionId.slice(0, 8)}
                          {claim.claimedAt ? (
                            <div className="text-[10px] text-[var(--color-text-muted)]">
                              claimed {formatUtcTimestamp(claim.claimedAt)}
                            </div>
                          ) : null}
                        </td>
                        <td className="py-2 pr-3 text-right font-mono text-[var(--color-text-primary)]">
                          {formatUSDC(BigInt(claim.amountBaseUnitsStr))} USDC
                        </td>
                        <td className="py-2 pr-3 text-[var(--color-text-secondary)]">
                          {claim.status === 'claimed' ? 'Claimed' : 'Claimable'}
                        </td>
                        <td className={`py-2 pr-3 ${tone}`} title={claim.creditError ?? undefined}>
                          {creditLabel}
                          {claim.creditedAt ? (
                            <div className="text-[10px] text-[var(--color-text-muted)]">
                              {formatUtcTimestamp(claim.creditedAt)}
                            </div>
                          ) : null}
                        </td>
                        <td className="py-2 font-mono text-[var(--color-text-secondary)]">
                          {claim.claimTxHash ? (
                            <a
                              href={`https://sepolia.basescan.org/tx/${claim.claimTxHash}`}
                              target="_blank"
                              rel="noreferrer"
                              className="underline hover:text-[var(--color-text-primary)]"
                            >
                              {claim.claimTxHash.slice(0, 10)}…
                            </a>
                          ) : (
                            '—'
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>

          {withdrawals.length > 0 ? (
          <div className="mt-4 overflow-x-auto border-t border-[var(--color-border)] pt-4">
              <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--color-text-tertiary)]">
                External Send &amp; Withdrawal Requests
              </h4>
              {cancelState.error ? <p className="mb-2 text-xs text-[var(--color-negative)]">{cancelState.error}</p> : null}
              {cancelState.message ? <p className="mb-2 text-xs text-[var(--color-positive)]">{cancelState.message}</p> : null}
              <table className="w-full min-w-[540px] text-xs">
                <thead>
                  <tr className="border-b border-[var(--color-border)] text-left text-[var(--color-text-tertiary)]">
                    <th className="py-2 pr-3">When</th>
                    <th className="py-2 pr-3">Destination</th>
                    <th className="py-2 pr-3 text-right">Amount</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border)]">
                  {withdrawals.map((w) => (
                    <tr key={w.id}>
                      <td className="py-2 pr-3 text-[var(--color-text-secondary)]">{formatUtcTimestamp(w.createdAt)}</td>
                      <td className="py-2 pr-3 font-mono text-[var(--color-text-secondary)]">
                        {w.destinationAddress.slice(0, 10)}…{w.destinationAddress.slice(-6)}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono">{formatUSDC(BigInt(w.amountBaseUnitsStr))} USDC</td>
                      <td className="py-2 pr-3 capitalize text-[var(--color-text-primary)]">{w.status.replaceAll('_', ' ')}</td>
                      <td className="py-2 text-right">
                        {w.status === 'signing_disabled' || w.status === 'queued' ? (
                          <div className="inline-flex items-center gap-3">
                            {participantTxEnabled && activePasskeyId && !w.txHash ? (
                              <button
                                type="button"
                                disabled={txState.status === 'pending'}
                                onClick={() => runParticipantTx({ kind: 'withdraw', withdrawalId: w.id })}
                                className="text-xs font-medium text-[var(--color-positive)] hover:underline"
                              >
                                Sign &amp; Send
                              </button>
                            ) : null}
                            <form action={cancelAction}>
                              <input type="hidden" name="withdrawalId" value={w.id} />
                              <button type="submit" className="text-xs font-medium text-[var(--color-accent)] hover:underline">
                                Cancel &amp; Release
                              </button>
                            </form>
                          </div>
                        ) : w.txHash ? (
                          <a
                            href={`https://sepolia.basescan.org/tx/${w.txHash}`}
                            target="_blank"
                            rel="noreferrer"
                            className="font-mono underline"
                          >
                            {w.txHash.slice(0, 10)}…
                          </a>
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          <div className="mt-4 overflow-x-auto border-t border-[var(--color-border)] pt-4">
            <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--color-text-tertiary)]">
              USDC Transaction History (Deposits, Entries, Prizes &amp; Withdrawals)
            </h4>
            {transactions.length === 0 ? (
              <p className="py-3 text-xs text-[var(--color-text-muted)]">
                No verified Base Sepolia USDC transactions recorded yet.
              </p>
            ) : (
              <table className="w-full min-w-[540px] text-xs">
                <thead>
                  <tr className="border-b border-[var(--color-border)] text-left text-[var(--color-text-tertiary)]">
                    <th className="py-2 pr-3">When</th>
                    <th className="py-2 pr-3">Activity</th>
                    <th className="py-2 pr-3 text-right">Amount</th>
                    <th className="py-2 pr-3 text-right">Balance After</th>
                    <th className="py-2">BaseScan Tx</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border)]">
                  {transactions.map((tx) => {
                    const isCredit = tx.direction === 'credit';
                    return (
                      <tr key={tx.id}>
                        <td className="py-2 pr-3 text-[var(--color-text-secondary)]">
                          {formatUtcTimestamp(tx.createdAt)}
                        </td>
                        <td className="py-2 pr-3 text-[var(--color-text-primary)]">
                          {formatLedgerEntryLabel(tx.entryType)}
                        </td>
                        <td
                          className={`py-2 pr-3 text-right font-mono ${
                            isCredit ? 'text-[var(--color-positive)]' : 'text-[var(--color-negative)]'
                          }`}
                        >
                          {isCredit ? '+' : '-'}
                          {formatUSDC(BigInt(tx.amountBaseUnitsStr))} USDC
                        </td>
                        <td className="py-2 pr-3 text-right font-mono text-[var(--color-text-primary)]">
                          {formatUSDC(BigInt(tx.balanceAfterBaseUnitsStr))} USDC
                        </td>
                        <td className="py-2 font-mono text-[var(--color-text-secondary)]">
                          {tx.txHash ? (
                            <a
                              href={`https://sepolia.basescan.org/tx/${tx.txHash}`}
                              target="_blank"
                              rel="noreferrer"
                              className="underline hover:text-[var(--color-text-primary)]"
                            >
                              {tx.txHash.slice(0, 10)}…
                            </a>
                          ) : (
                            '—'
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
