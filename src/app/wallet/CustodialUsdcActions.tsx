'use client';

import { useState } from 'react';
import { useFormState } from 'react-dom';
import {
  cancelCustodialWithdrawalAction,
  requestCustodialWithdrawalAction,
  type WithdrawalRequestActionState,
} from './actions';
import { BASE_SEPOLIA_USDC_ADDRESS } from '@/lib/custodial-usdc';
import { formatUSDC, formatUtcTimestamp } from '@/lib/formatters';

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
  availableBaseUnitsStr,
  withdrawals,
  transactions = [],
  prizeClaims = [],
}: {
  schemaAvailable: boolean;
  depositAddress: string | null;
  availableBaseUnitsStr: string;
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
  const [copied, setCopied] = useState(false);
  const [state, formAction] = useFormState(requestCustodialWithdrawalAction, initialState);
  const [cancelState, cancelAction] = useFormState(cancelCustodialWithdrawalAction, initialState);

  const handleCopy = async () => {
    if (!depositAddress || typeof navigator === 'undefined') return;
    try {
      await navigator.clipboard.writeText(depositAddress);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <div className="space-y-4">
      <div className="card-glass p-4 sm:p-5 text-xs leading-relaxed text-[var(--color-text-secondary)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-semibold text-[var(--color-text-primary)]">
            Deposit Base Sepolia USDC (No MetaMask Connection Needed)
          </p>
          {depositAddress ? (
            <button type="button" onClick={handleCopy} className="btn-outline btn-sm">
              {copied ? 'Copied' : 'Copy Address'}
            </button>
          ) : null}
        </div>
        <p className="mt-1.5">
          {depositAddress ? (
            <>
              Receive-only address for native Base Sepolia USDC (<span className="font-mono">{BASE_SEPOLIA_USDC_ADDRESS}</span>){' '}
              <span className="font-mono font-semibold text-[var(--color-text-primary)]">{depositAddress}</span>.
              Signing is disabled. Wait for deposit monitoring and withdrawal support before sending funds.
            </>
          ) : (
            <>
              Deposit addresses and automated withdrawals are currently disabled while free-entry competitions run.
              Native Base Sepolia USDC contract: <span className="font-mono">{BASE_SEPOLIA_USDC_ADDRESS}</span> (Chain
              ID 84532).
            </>
          )}
        </p>
      </div>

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
            <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--color-text-tertiary)]">
              Competition Prize Claims &amp; Credit Status
            </h4>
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
                          <form action={cancelAction}>
                            <input type="hidden" name="withdrawalId" value={w.id} />
                            <button type="submit" className="text-xs font-medium text-[var(--color-accent)] hover:underline">
                              Cancel &amp; Release
                            </button>
                          </form>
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
