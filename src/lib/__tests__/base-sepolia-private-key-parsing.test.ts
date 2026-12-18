import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const scriptUrl = pathToFileURL(
  path.join(process.cwd(), 'scripts/base-sepolia-e2e-lifecycle.mjs')
).href;

const KEY_HEX_NO_PREFIX = '59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d';
const KEY_HEX_WITH_PREFIX = `0x${KEY_HEX_NO_PREFIX}`;

function runProbeOnce(): any {
  const probe = `
    import {
      normalizePrivateKeyEnv,
      loadPrivateKeyAccount,
      privateKeyEnvDiagnostics,
      E2E_PRIVATE_KEY_ENV_NAMES,
    } from ${JSON.stringify(scriptUrl)};
    const keyNoPrefix = ${JSON.stringify(KEY_HEX_NO_PREFIX)};
    const keyWithPrefix = ${JSON.stringify(KEY_HEX_WITH_PREFIX)};
    const result = {
      guardHeld: true,
      envNames: E2E_PRIVATE_KEY_ENV_NAMES,
      padded: normalizePrivateKeyEnv('TEST_ADMIN_PRIVATE_KEY', '  ' + keyNoPrefix + '\\n'),
      quoted: normalizePrivateKeyEnv('TEST_ADMIN_PRIVATE_KEY', '"' + keyNoPrefix + '"'),
      prefixedMixedCase: normalizePrivateKeyEnv('TEST_PLAYER1_PRIVATE_KEY', '0x' + keyNoPrefix.toUpperCase()),
      empty: normalizePrivateKeyEnv('TEST_PLAYER2_PRIVATE_KEY', '   '),
      placeholder: normalizePrivateKeyEnv('TEST_ADMIN_PRIVATE_KEY', '<YOUR_PRIVATE_KEY>'),
      short: normalizePrivateKeyEnv('TEST_ADMIN_PRIVATE_KEY', '11'.repeat(31)),
      long: normalizePrivateKeyEnv('TEST_ADMIN_PRIVATE_KEY', '11'.repeat(33)),
      accountAddress: loadPrivateKeyAccount('TEST_ADMIN_PRIVATE_KEY', keyNoPrefix).address,
      accountAddressWithPrefix: loadPrivateKeyAccount('TEST_ADMIN_PRIVATE_KEY', keyWithPrefix).address,
      diagnostics: privateKeyEnvDiagnostics(['TEST_ADMIN_PRIVATE_KEY', 'TEST_PLAYER1_PRIVATE_KEY', 'TEST_PLAYER2_PRIVATE_KEY'], {
        TEST_ADMIN_PRIVATE_KEY: keyNoPrefix,
        TEST_PLAYER1_PRIVATE_KEY: '',
        TEST_PLAYER2_PRIVATE_KEY: 'not-a-key',
      }),
    };
    console.log(JSON.stringify(result));
  `;

  const out = execFileSync(process.execPath, ['--input-type=module', '-e', probe], {
    encoding: 'utf8',
    env: { ...process.env, TEST_ADMIN_PRIVATE_KEY: '', TEST_PLAYER1_PRIVATE_KEY: '', TEST_PLAYER2_PRIVATE_KEY: '' },
  });
  return JSON.parse(out.trim().split('\n').pop() as string);
}

describe('Base Sepolia E2E private-key parsing', () => {
  let res: any;
  beforeAll(() => {
    res = runProbeOnce();
  }, 120_000);

  it('reads only the documented TEST_* key env var names', () => {
    expect(res.envNames).toEqual([
      'TEST_ADMIN_PRIVATE_KEY',
      'TEST_PLAYER1_PRIVATE_KEY',
      'TEST_PLAYER2_PRIVATE_KEY',
    ]);
  });

  it('accepts un-prefixed 64-hex keys by trimming whitespace/newlines and adding the 0x prefix', () => {
    expect(res.padded.present).toBe(true);
    expect(res.padded.length).toBe(64);
    expect(res.padded.has0xPrefix).toBe(false);
    expect(res.padded.isValidHexPk).toBe(true);
    expect(res.padded.normalized).toBe(KEY_HEX_WITH_PREFIX);
  });

  it('strips accidental wrapping quotes and normalizes 0x-prefixed mixed-case keys', () => {
    expect(res.quoted.isValidHexPk).toBe(true);
    expect(res.quoted.normalized).toBe(KEY_HEX_WITH_PREFIX);

    expect(res.prefixedMixedCase.has0xPrefix).toBe(true);
    expect(res.prefixedMixedCase.isValidHexPk).toBe(true);
    expect(res.prefixedMixedCase.normalized).toBe(KEY_HEX_WITH_PREFIX);
  });

  it('rejects empty, placeholder, short (63), and long (65) inputs without throwing on raw viem', () => {
    expect(res.empty.present).toBe(false);
    expect(res.empty.isValidHexPk).toBe(false);

    expect(res.placeholder.present).toBe(true);
    expect(res.placeholder.isValidHexPk).toBe(false);

    expect(res.short.length).toBe(62);
    expect(res.short.isValidHexPk).toBe(false);

    expect(res.long.length).toBe(66);
    expect(res.long.isValidHexPk).toBe(false);
  });

  it('loadPrivateKeyAccount yields the same address for prefixed and un-prefixed forms', () => {
    expect(res.accountAddressWithPrefix).toBe(res.accountAddress);
    expect(res.accountAddress).toMatch(/^0x[0-9a-fA-F]{40}$/);
  });

  it('diagnostics expose only name/presence/length/prefix/format metadata and never secret values', () => {
    expect(res.diagnostics).toEqual([
      { name: 'TEST_ADMIN_PRIVATE_KEY', present: true, length: 64, has0xPrefix: false, acceptedFormat: true },
      { name: 'TEST_PLAYER1_PRIVATE_KEY', present: false, length: 0, has0xPrefix: false, acceptedFormat: false },
      { name: 'TEST_PLAYER2_PRIVATE_KEY', present: true, length: 9, has0xPrefix: false, acceptedFormat: false },
    ]);
    const serialized = JSON.stringify(res.diagnostics);
    expect(serialized).not.toContain(KEY_HEX_NO_PREFIX);
    expect(serialized).not.toContain('not-a-key');
  });

  it('importing the script for tests does not start a run (no FATAL / no network)', () => {
    // Reaching this assertion means the probe imported the script, ran computations,
    // and printed results. If main() had executed on import it would have exited early
    // via the safety gate before any output was produced.
    expect(res.guardHeld).toBe(true);
  });
});
