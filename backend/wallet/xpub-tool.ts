import { HDKey } from 'viem/accounts';
import { mnemonicToSeedSync, validateMnemonic } from '@scure/bip39';
import { wordlist as englishWordlist } from '@scure/bip39/wordlists/english';
import {
  assertPublicExtendedKeyOnly,
  deriveBaseAddressFromXpub,
  type DerivedDepositAddress,
} from './xpub';

/**
 * Account-level BIP-44 path whose child public keys become per-user deposit
 * addresses. Non-hardened indexes are derived from the exported xpub at runtime.
 */
export const HD_ACCOUNT_DERIVATION_PATH = "m/44'/60'/0'/0";

const EVM_ADDRESS_PATTERN = /^0x[a-fA-F0-9]{40}$/;

/**
 * Normalizes user-entered mnemonic whitespace without validating it.
 * Kept separate so tests can exercise normalization without a mnemonic fixture.
 */
export function normalizeMnemonic(input: string): string {
  return input.normalize('NFKD').trim().toLowerCase().split(/\s+/).join(' ');
}

/**
 * Derives the PUBLIC account-level extended key at m/44'/60'/0'/0 from a BIP-39
 * seed. Private key material never leaves this function: the returned value is
 * the public xpub only, and both HD nodes have their private data wiped.
 */
export function deriveAccountXpubFromSeed(seed: Uint8Array): string {
  if (!(seed instanceof Uint8Array) || seed.length < 16) {
    throw new Error('A valid BIP-39 seed is required.');
  }

  const root = HDKey.fromMasterSeed(seed);
  const account = root.derive(HD_ACCOUNT_DERIVATION_PATH);
  try {
    const xpub = account.publicExtendedKey;
    if (!xpub || /^(xprv|tprv|yprv|zprv)/i.test(xpub)) {
      throw new Error('Failed to derive a public-only account extended key.');
    }
    return xpub;
  } finally {
    account.wipePrivateData();
    root.wipePrivateData();
  }
}

/**
 * Validates and converts a mnemonic into the public account-level xpub.
 * The mnemonic is validated against the English BIP-39 wordlist and the derived
 * seed buffer is zeroed before returning. No secret is logged or persisted.
 */
export function deriveAccountXpubFromMnemonic(mnemonic: string, passphrase = ''): string {
  const normalized = normalizeMnemonic(mnemonic);
  if (!validateMnemonic(normalized, englishWordlist)) {
    throw new Error('Invalid BIP-39 mnemonic (English wordlist).');
  }

  const seed = mnemonicToSeedSync(normalized, passphrase);
  try {
    return deriveAccountXpubFromSeed(seed);
  } finally {
    seed.fill(0);
  }
}

export interface StagingXpubValidation {
  xpub: string;
  index0: `0x${string}`;
  index1: `0x${string}`;
}

/**
 * Validates a staging xpub with the SAME production derivation code used by the
 * wallet service:
 *  - rejects xprv/tprv and any extended key containing private key material;
 *  - proves indexes 0 and 1 each produce a valid, distinct Ethereum address.
 */
export function validateStagingXpub(xpub: string): StagingXpubValidation {
  const trimmed = xpub.trim();

  // Throws SECURITY VIOLATION for private extended keys before any derivation.
  assertPublicExtendedKeyOnly(trimmed);

  const first: DerivedDepositAddress = deriveBaseAddressFromXpub(trimmed, 0);
  const second: DerivedDepositAddress = deriveBaseAddressFromXpub(trimmed, 1);

  for (const derived of [first, second]) {
    if (!EVM_ADDRESS_PATTERN.test(derived.address)) {
      throw new Error(`Derived an invalid Ethereum address at ${derived.derivationPath}.`);
    }
  }

  if (first.address.toLowerCase() === second.address.toLowerCase()) {
    throw new Error('Derivation indexes 0 and 1 produced the same address.');
  }

  return { xpub: trimmed, index0: first.address, index1: second.address };
}

/**
 * Line-preserving upsert for a single KEY=value entry. Every other line,
 * comment, ordering, and line-ending style is left untouched.
 */
export function upsertEnvValue(content: string, key: string, value: string): string {
  if (!/^[A-Z0-9_]+$/.test(key)) {
    throw new Error('Invalid environment variable name.');
  }
  if (/[\r\n]/.test(value)) {
    throw new Error('Environment variable values must not contain newlines.');
  }

  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const line = `${key}=${value}`;
  const matcher = new RegExp(`^\\s*${key}\\s*=`);
  const lines = content.split(/\r?\n/);
  let replaced = false;

  const updated = lines.map((current) => {
    if (matcher.test(current)) {
      replaced = true;
      return line;
    }
    return current;
  });

  if (!replaced) {
    if (updated.length > 0 && updated[updated.length - 1] === '' && content.length > 0) {
      updated.splice(updated.length - 1, 0, line);
    } else {
      updated.push(line);
    }
  }

  return updated.join(eol);
}
