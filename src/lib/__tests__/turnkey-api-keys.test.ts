import crypto from 'node:crypto';
import { buildTurnkeyStamp, parseTurnkeyP256ApiPrivateKey, resolveTurnkeyApiKeyPair } from '@backend/wallet/turnkey';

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
});
