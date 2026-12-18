import { isAddress, type Address, type Hex } from 'viem';
import { privateKeyToAccount, privateKeyToAddress } from 'viem/accounts';

export type LocalSignerRole = 'platform_treasury' | 'platform_escrow_admin' | 'user_participant';

export interface LocalSignerResolution {
  role: LocalSignerRole;
  address: Address;
  privateKey: Hex; // in-memory only; never persisted/logged
}

/**
 * LOCAL DEV ONLY signer adapter.
 * - Reads private keys ONLY from explicitly provided env vars.
 * - Intended for Anvil ephemeral accounts.
 * - Refuses to operate unless caller already passed local-only runtime guards.
 */
export class LocalDevSignerAdapter {
  readonly mode = 'local_dev_isolated' as const;

  constructor(private readonly env: NodeJS.ProcessEnv = process.env) {}

  getTreasuryAccount(): LocalSignerResolution {
    const pk = this.requirePk('SIGNING_WORKER_TREASURY_PRIVATE_KEY');
    return { role: 'platform_treasury', address: privateKeyToAddress(pk), privateKey: pk };
  }

  getEscrowAdminAccount(): LocalSignerResolution {
    const pk = this.requirePk('SIGNING_WORKER_ESCROW_ADMIN_PRIVATE_KEY');
    return { role: 'platform_escrow_admin', address: privateKeyToAddress(pk), privateKey: pk };
  }

  getParticipantAccount(address: string): LocalSignerResolution {
    if (!isAddress(address)) throw new Error('Invalid participant address.');
    // For local Anvil tests we map participant address -> private key via allowlisted env JSON.
    // Format: {"0xabc...":"0x...privatekey..."}
    const raw = this.env.SIGNING_WORKER_PARTICIPANT_KEYS_JSON?.trim();
    if (!raw) {
      throw new Error('Missing SIGNING_WORKER_PARTICIPANT_KEYS_JSON for participant signing (local-only).');
    }
    let parsed: Record<string, string>;
    try {
      parsed = JSON.parse(raw) as Record<string, string>;
    } catch {
      throw new Error('Invalid SIGNING_WORKER_PARTICIPANT_KEYS_JSON.');
    }
    const pk = parsed[address] || parsed[address.toLowerCase()] || parsed[address.toLowerCase() as keyof typeof parsed];
    if (!pk) throw new Error('No local participant key configured for address.');
    const normalized = this.normalizePk(pk);
    const derived = privateKeyToAddress(normalized).toLowerCase();
    if (derived !== address.toLowerCase()) {
      throw new Error('Configured participant key does not match expected address.');
    }
    return { role: 'user_participant', address: address as Address, privateKey: normalized };
  }

  resolveForIntent(signerRef: { kind: string; role?: string; expectedAddress?: string; userId?: string }): LocalSignerResolution {
    if (signerRef.kind === 'platform_treasury') return this.getTreasuryAccount();
    if (signerRef.kind === 'platform_escrow_admin') return this.getEscrowAdminAccount();
    if (signerRef.kind === 'user_participant') {
      if (!signerRef.expectedAddress) throw new Error('Participant signer requires expectedAddress.');
      return this.getParticipantAccount(signerRef.expectedAddress);
    }
    throw new Error('Unsupported signerRef kind.');
  }

  canSign(signerRef: { kind: string; expectedAddress?: string }): boolean {
    try {
      this.resolveForIntent(signerRef);
      return true;
    } catch {
      return false;
    }
  }

  private requirePk(name: string): Hex {
    const raw = this.env[name]?.trim();
    if (!raw) throw new Error(`Missing ${name} (local Anvil key required).`);
    return this.normalizePk(raw);
  }

  private normalizePk(raw: string): Hex {
    const pk = (raw.startsWith('0x') ? raw : `0x${raw}`) as Hex;
    if (!/^0x[a-fA-F0-9]{64}$/.test(pk)) throw new Error('Invalid local private key format.');
    // privateKeyToAccount validates; also ensures not zero key
    privateKeyToAccount(pk);
    if (/^0x0{64}$/i.test(pk)) throw new Error('Zero private key is not allowed.');
    return pk;
  }
}

export function redactWorkerError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg
    .replace(/0x[a-fA-F0-9]{64}/g, '[REDACTED_HEX]')
    .replace(/\b(private key|mnemonic|seed phrase|xprv|tprv)\b[^,;\n]*/gi, '[REDACTED_SECRET]')
    .slice(0, 300);
}
