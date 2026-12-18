import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';

jest.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: jest.fn(), push: jest.fn() }),
}));

jest.mock('../../components/app-header', () => ({
  AppHeader: () => <div data-testid="app-header" />,
}));

jest.mock('../../app/wallet/actions', () => ({
  requestCustodialWithdrawalAction: jest.fn(),
  cancelCustodialWithdrawalAction: jest.fn(),
}));

jest.mock('../../app/competitions/actions', () => ({
  joinCompetitionAction: jest.fn(),
  leaveCompetitionAction: jest.fn(),
}));

jest.mock('react-dom', () => {
  const actual = jest.requireActual('react-dom');
  return {
    ...actual,
    useFormState: (_fn: unknown, initial: unknown) => [initial, jest.fn()],
    useFormStatus: () => ({ pending: false }),
  };
});

jest.mock('../participant-wallet-client', () => ({
  enrollBrowserPasskey: jest.fn(),
  signBroadcastAndPollParticipantTx: jest.fn(),
  confirmPendingAuthorizationOnce: jest.fn(),
}));

import { CustodialUsdcActions } from '@/app/wallet/CustodialUsdcActions';
import CompetitionDetailClient from '@/app/competitions/[id]/CompetitionDetailClient';
import { enrollBrowserPasskey, signBroadcastAndPollParticipantTx } from '../participant-wallet-client';

const ADDR = '0x64089395c7c17A33F95f82Ed868Ba0210058E145';
const TX_HASH = ('0x' + 'a'.repeat(64)) as `0x${string}`;

const baseComp: any = {
  id: '11111111-2222-4333-8444-555555555555',
  name: 'Base Sepolia 1 USDC Test',
  description: 'Test competition',
  frequency: 'daily',
  status: 'registration_open',
  entry_fee: '1000000',
  max_participants: 10,
  current_participants: 0,
  registration_opens_at: new Date(Date.now() - 60_000).toISOString(),
  registration_closes_at: new Date(Date.now() + 3_600_000).toISOString(),
  competition_starts_at: new Date(Date.now() + 3_600_000).toISOString(),
  competition_ends_at: new Date(Date.now() + 7_200_000).toISOString(),
  prize_pool: '0',
  platform_fee: '0',
  escrow_competition_id: '3',
  is_published: true,
  published_at: new Date().toISOString(),
  is_finalized: false,
  is_settled: false,
  created_at: new Date().toISOString(),
};

const draftSquad: any = {
  id: 'sq-1',
  name: 'My 5-Tier Squad',
  totalFP: 480,
  coins: [
    { coinId: 'c1', category: 'L1', tier: 1, isCaptain: true, fpPriceSnapshot: 120 },
  ],
};

const coins: any[] = [{ id: 'c1', symbol: 'ETH', tier: 1, fpPrice: 120 }];

describe('Base Sepolia wallet & paid competition UI controls', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('Wallet displays deposit address, deposit verification controls, passkey registration, and failed/confirmed status', async () => {
    (enrollBrowserPasskey as jest.Mock).mockResolvedValueOnce({
      id: 'pk-1',
      credentialId: 'AQID',
      rpId: 'crypto-fantasy-league-ten.vercel.app',
      authenticatorName: 'My Base Sepolia Passkey',
      transports: ['AUTHENTICATOR_TRANSPORT_INTERNAL'],
      createdAt: new Date().toISOString(),
    });

    render(
      <CustodialUsdcActions
        schemaAvailable
        depositAddress={ADDR}
        availableBaseUnitsStr="1000000"
        depositVerificationEnabled
        passkeyEnrollmentEnabled
        participantTxEnabled
        initialPasskeys={[]}
        withdrawals={[]}
      />
    );

    expect(screen.getByText(ADDR)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Verify Deposit/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Register Passkey/i })).toBeInTheDocument();

    // Invalid deposit hash shows FAILED status immediately.
    fireEvent.change(screen.getByPlaceholderText(/Paste Base Sepolia USDC deposit tx hash/i), {
      target: { value: '0x123' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Verify Deposit/i }));
    expect(await screen.findByText(/failed/i)).toBeInTheDocument();

    // Registering passkey shows CONFIRMED status.
    fireEvent.click(screen.getByRole('button', { name: /Register Passkey/i }));
    expect(await screen.findByText(/1 Passkey Active/i)).toBeInTheDocument();
    expect(screen.getByText(/registered for Base Sepolia approvals/i)).toBeInTheDocument();
  });

  test('Paid competition entry button is disabled when confirmed USDC is insufficient', () => {
    render(
      <CompetitionDetailClient
        competition={baseComp}
        loadError={null}
        entries={[]}
        myEntry={null}
        authenticated
        hasReadySquad
        squadError={null}
        draftSquad={draftSquad}
        coins={coins}
        leaderboard={{ configured: true, entries: [], error: null, competitions: [], selectedCompetitionId: baseComp.id, isAdmin: false } as any}
        paidEntryEnabled
        participantTxEnabled
        availableUsdcBaseUnitsStr="500000"
        activePasskeyId="pk-1"
        walletAddress={ADDR}
      />
    );

    expect(screen.getByText(/Insufficient confirmed USDC/i)).toBeInTheDocument();
    const enterBtn = screen.getByRole('button', { name: /Enter Paid Competition/i });
    expect(enterBtn).toBeDisabled();
  });

  test('Paid competition entry connects to /paid-entry -> approveEntry -> enter and shows confirmed status', async () => {
    const fetchMock = jest.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({ ok: true, entryId: 'e-1', squadId: 's-1', stakeBaseUnits: '1000000', escrowCompetitionId: '3' }),
    });
    (globalThis as any).fetch = fetchMock;
    (signBroadcastAndPollParticipantTx as jest.Mock)
      .mockResolvedValueOnce({ authorizationId: 'a1', txHash: TX_HASH, status: 'confirmed', confirmations: 12, required: 12 })
      .mockResolvedValueOnce({ authorizationId: 'a2', txHash: TX_HASH, status: 'confirmed', confirmations: 12, required: 12 });

    render(
      <CompetitionDetailClient
        competition={baseComp}
        loadError={null}
        entries={[]}
        myEntry={null}
        authenticated
        hasReadySquad
        squadError={null}
        draftSquad={draftSquad}
        coins={coins}
        leaderboard={{ configured: true, entries: [], error: null, competitions: [], selectedCompetitionId: baseComp.id, isAdmin: false } as any}
        paidEntryEnabled
        participantTxEnabled
        availableUsdcBaseUnitsStr="1000000"
        activePasskeyId="pk-1"
        walletAddress={ADDR}
      />
    );

    const enterBtn = screen.getByRole('button', { name: /Enter Paid Competition/i });
    expect(enterBtn).toBeEnabled();
    fireEvent.click(enterBtn);

    expect(await screen.findByText(/Entry confirmed on Base Sepolia/i)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/competitions/${baseComp.id}/paid-entry`,
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ stakeBaseUnits: '1000000' }) })
    );
    expect(signBroadcastAndPollParticipantTx).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ passkeyId: 'pk-1', operation: { kind: 'approveEntry', competitionId: baseComp.id } })
    );
    expect(signBroadcastAndPollParticipantTx).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ passkeyId: 'pk-1', operation: { kind: 'enter', competitionId: baseComp.id } })
    );
  });
});
