import crypto from 'node:crypto';
import {
  buildTurnkeyStamp,
  getTurnkeyConfig,
  normalizeTurnkeyPublicKey,
  parseTurnkeyP256ApiPrivateKey,
  resolveTurnkeyApiKeyPair,
} from '@backend/wallet/turnkey';

function makeP256() {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const privateHex = Buffer.from(ecdh.getPrivateKey()).toString('hex');
  const publicCompressedHex = Buffer.from(ecdh.getPublicKey(undefined, 'compressed')).toString('hex');
  const privateKey = crypto.createPrivateKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      d: Buffer.from(ecdh.getPrivateKey()).toString('base64url'),
      x: Buffer.from(ecdh.getPublicKey(undefined, 'uncompressed')).subarray(1, 33).toString('base64url'),
      y: Buffer.from(ecdh.getPublicKey(undefined, 'uncompressed')).subarray(33, 65).toString('base64url'),
    },
    format: 'jwk',
  });
  const publicKey = crypto.createPublicKey(privateKey);
  return { privateHex, publicCompressedHex, privateKey, publicKey };
}

describe('Turnkey API key parsing/stamping', () => {
  it('accepts raw 32-byte hex P-256 private key and derives matching compressed public key', () => {
    const k = makeP256();
    const parsed = parseTurnkeyP256ApiPrivateKey(k.privateHex);
    expect(parsed.publicKeyCompressedHex).toBe(k.publicCompressedHex);
    expect(parsed.privateKey.asymmetricKeyType).toBe('ec');
  });

  it('accepts 0x-prefixed raw hex private key', () => {
    const k = makeP256();
    const parsed = parseTurnkeyP256ApiPrivateKey(`0x${k.privateHex}`);
    expect(parsed.publicKeyCompressedHex).toBe(k.publicCompressedHex);
  });

  it('fails closed when configured public key does not match private key', () => {
    const a = makeP256();
    const b = makeP256();
    expect(() => resolveTurnkeyApiKeyPair({ apiPublicKey: a.publicCompressedHex, apiPrivateKey: b.privateHex })).toThrow(
      'TURNKEY_API_PUBLIC_KEY does not match TURNKEY_API_PRIVATE_KEY.'
    );
  });

  it('rejects invalid private key format', () => {
    expect(() => parseTurnkeyP256ApiPrivateKey('not-a-key')).toThrow(
      'TURNKEY_API_PRIVATE_KEY must be a PKCS8 PEM or 32-byte hex P-256 private key.'
    );
  });

  it('builds a Turnkey P-256 stamp over the exact payload with verifiable DER signature', () => {
    const k = makeP256();
    const payload = JSON.stringify({ organizationId: 'org_test', hello: 'world' });
    const stampB64 = buildTurnkeyStamp(payload, k.publicCompressedHex, k.privateHex);
    const stamp = JSON.parse(Buffer.from(stampB64, 'base64url').toString('utf8'));

    expect(stamp.publicKey).toBe(k.publicCompressedHex);
    expect(stamp.scheme).toBe('SIGNATURE_SCHEME_TK_API_P256');
    expect(typeof stamp.signature).toBe('string');
    expect(stamp.signature).toMatch(/^[a-f0-9]+$/);

    const ok = crypto.verify(
      'sha256',
      Buffer.from(payload, 'utf8'),
      k.publicKey,
      Buffer.from(stamp.signature, 'hex')
    );
    expect(ok).toBe(true);

    const bad = crypto.verify(
      'sha256',
      Buffer.from(`${payload} `, 'utf8'),
      k.publicKey,
      Buffer.from(stamp.signature, 'hex')
    );
    expect(bad).toBe(false);
  });

  it('strips surrounding quotes in getTurnkeyConfig and unescapes PEM newlines', () => {
    const k = makeP256();
    const pem = String(k.privateKey.export({ format: 'pem', type: 'pkcs8' }));
    const escapedPem = `"${pem.replace(/\n/g, '\\n')}"`;
    const cfg = getTurnkeyConfig({
      ...process.env,
      TURNKEY_ORGANIZATION_ID: '"org-quoted-1"',
      TURNKEY_API_PUBLIC_KEY: `"${k.publicCompressedHex}"`,
      TURNKEY_API_PRIVATE_KEY: escapedPem,
      TURNKEY_API_BASE_URL: '"https://api.turnkey.com/"',
    });
    expect(cfg).not.toBeNull();
    expect(cfg?.organizationId).toBe('org-quoted-1');
    expect(cfg?.baseUrl).toBe('https://api.turnkey.com');
    const resolved = resolveTurnkeyApiKeyPair({
      apiPublicKey: cfg!.apiPublicKey,
      apiPrivateKey: cfg!.apiPrivateKey,
    });
    expect(resolved.publicKeyCompressedHex).toBe(k.publicCompressedHex);
  });

  it('compresses a valid 65-byte uncompressed P-256 public key and rejects off-curve points', () => {
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.generateKeys();
    const uncompressedHex = Buffer.from(ecdh.getPublicKey(undefined, 'uncompressed')).toString('hex');
    const compressedHex = Buffer.from(ecdh.getPublicKey(undefined, 'compressed')).toString('hex');
    expect(normalizeTurnkeyPublicKey(`0x${uncompressedHex}`)).toBe(compressedHex);

    const bogusOffCurve = `04${'ff'.repeat(64)}`;
    expect(() => normalizeTurnkeyPublicKey(bogusOffCurve)).toThrow(
      'TURNKEY_API_PUBLIC_KEY must be a compressed P-256 hex public key.'
    );
  });

  it('parses SEC1 EC PRIVATE KEY PEM with escaped newlines', () => {
    const k = makeP256();
    const sec1Pem = String(k.privateKey.export({ format: 'pem', type: 'sec1' }));
    const escapedSec1 = `"${sec1Pem.replace(/\n/g, '\\n')}"`;
    const parsed = parseTurnkeyP256ApiPrivateKey(escapedSec1);
    expect(parsed.publicKeyCompressedHex).toBe(k.publicCompressedHex);
  });
});
