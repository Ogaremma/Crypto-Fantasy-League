import { HDKey } from 'viem/accounts';
import {
  HD_ACCOUNT_DERIVATION_PATH,
  deriveAccountXpubFromSeed,
  upsertEnvValue,
  validateStagingXpub,
} from '@backend/wallet/xpub-tool';
import {
  assertPublicExtendedKeyOnly,
  deriveBaseAddressFromXpub,
} from '@backend/wallet/xpub';

// Deterministic non-secret test seed. No mnemonic or private key fixture lives in this file.
const TEST_SEED = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
const EVM_ADDRESS = /^0x[a-fA-F0-9]{40}$/;

describe('Local WALLET_HD_XPUB helper', () => {
  it('derives an account-level public xpub and distinct valid addresses at indexes 0 and 1', () => {
    const xpub = deriveAccountXpubFromSeed(TEST_SEED);

    expect(xpub).toMatch(/^xpub/);
    expect(xpub).not.toMatch(/^(xprv|tprv)/);

    const validation = validateStagingXpub(xpub);

    expect(validation.xpub).toBe(xpub);
    expect(validation.index0).toMatch(EVM_ADDRESS);
    expect(validation.index1).toMatch(EVM_ADDRESS);
    expect(validation.index0.toLowerCase()).not.toBe(validation.index1.toLowerCase());

    // Cross-check against the production derivation path used by the wallet service.
    expect(validation.index0).toBe(deriveBaseAddressFromXpub(xpub, 0).address);
    expect(validation.index1).toBe(deriveBaseAddressFromXpub(xpub, 1).address);
    expect(deriveBaseAddressFromXpub(xpub, 0).derivationPath).toBe(`${HD_ACCOUNT_DERIVATION_PATH}/0`);
    expect(deriveBaseAddressFromXpub(xpub, 1).derivationPath).toBe(`${HD_ACCOUNT_DERIVATION_PATH}/1`);
  });

  it('rejects private extended keys (xprv/tprv) before deriving any address', () => {
    const root = HDKey.fromMasterSeed(TEST_SEED);
    const account = root.derive(HD_ACCOUNT_DERIVATION_PATH);
    const xprv = account.privateExtendedKey;

    try {
      expect(xprv).toMatch(/^xprv/);
      expect(() => assertPublicExtendedKeyOnly(xprv)).toThrow(/SECURITY VIOLATION/);
      expect(() => validateStagingXpub(xprv)).toThrow(/SECURITY VIOLATION/);
      expect(() => validateStagingXpub(`tprv${'0'.repeat(107)}`)).toThrow(/SECURITY VIOLATION/);
    } finally {
      account.wipePrivateData();
      root.wipePrivateData();
    }
  });

  it('updates only WALLET_HD_XPUB and preserves every other env line', () => {
    const xpub = deriveAccountXpubFromSeed(TEST_SEED);
    const original = [
      '# local staging config',
      'NEXT_PUBLIC_CHAIN_ID=84532',
      '',
      '# wallet',
      'WALLET_HD_XPUB=',
      'IN_APP_WALLET_PROVIDER=hd_xpub_ledger',
      'SUPABASE_URL=http://127.0.0.1:54321',
      '',
    ].join('\n');

    const updated = upsertEnvValue(original, 'WALLET_HD_XPUB', xpub);

    expect(updated).toBe(original.replace('WALLET_HD_XPUB=', `WALLET_HD_XPUB=${xpub}`));
    expect(updated).toContain('NEXT_PUBLIC_CHAIN_ID=84532');
    expect(updated).toContain('IN_APP_WALLET_PROVIDER=hd_xpub_ledger');
    expect(updated).toContain('SUPABASE_URL=http://127.0.0.1:54321');
    expect(updated).toContain('# local staging config');
  });

  it('appends WALLET_HD_XPUB when absent and preserves CRLF line endings', () => {
    const updated = upsertEnvValue('A=1\r\nB=2\r\n', 'WALLET_HD_XPUB', 'xpubTESTVALUE');

    expect(updated).toBe('A=1\r\nB=2\r\nWALLET_HD_XPUB=xpubTESTVALUE\r\n');
    expect(updated.split('\r\n').filter((line) => line.startsWith('A='))).toHaveLength(1);
    expect(updated.split('\r\n').filter((line) => line.startsWith('B='))).toHaveLength(1);
  });
});
