import { HDKey, publicKeyToAddress } from 'viem/accounts';

const SECP256K1_P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn;
const SECP256K1_SQRT_EXP = (SECP256K1_P + 1n) / 4n;

function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  let result = 1n;
  let b = ((base % mod) + mod) % mod;
  let e = exp;
  while (e > 0n) {
    if ((e & 1n) === 1n) {
      result = (result * b) % mod;
    }
    e >>= 1n;
    b = (b * b) % mod;
  }
  return result;
}

/**
 * Decompresses a 33-byte SEC1 compressed secp256k1 public key (0x02/0x03 || x)
 * into a 65-byte uncompressed public key (0x04 || x || y) using exact BigInt arithmetic.
 */
export function decompressSecp256k1PublicKey(compressed: Uint8Array): `0x${string}` {
  if (compressed.length !== 33) {
    throw new Error(`Expected 33-byte compressed secp256k1 public key, got ${compressed.length} bytes.`);
  }
  const prefix = compressed[0];
  if (prefix !== 0x02 && prefix !== 0x03) {
    throw new Error(`Invalid compressed public key prefix: 0x${prefix.toString(16)}.`);
  }

  let x = 0n;
  for (let i = 1; i < 33; i++) {
    x = (x << 8n) | BigInt(compressed[i]);
  }
  if (x >= SECP256K1_P) {
    throw new Error('Public key x-coordinate out of field range.');
  }

  const rhs = (modPow(x, 3n, SECP256K1_P) + 7n) % SECP256K1_P;
  let y = modPow(rhs, SECP256K1_SQRT_EXP, SECP256K1_P);
  if ((y * y) % SECP256K1_P !== rhs) {
    throw new Error('Compressed public key is not on secp256k1 curve.');
  }

  const wantsOdd = prefix === 0x03;
  if (((y & 1n) === 1n) !== wantsOdd) {
    y = SECP256K1_P - y;
  }

  const xHex = x.toString(16).padStart(64, '0');
  const yHex = y.toString(16).padStart(64, '0');
  return `0x04${xHex}${yHex}`;
}

export interface DerivedDepositAddress {
  address: `0x${string}`;
  derivationIndex: number;
  derivationPath: string;
}

/**
 * Validates that an extended key is strictly a PUBLIC extended key (xpub/tpub)
 * and NEVER contains private key material (xprv/tprv).
 */
export function assertPublicExtendedKeyOnly(extendedKey: string): HDKey {
  const trimmed = extendedKey.trim();
  if (/^(xprv|tprv|yprv|zprv)/i.test(trimmed)) {
    throw new Error('SECURITY VIOLATION: Private extended keys (xprv/tprv) are strictly forbidden in application config.');
  }
  const hd = HDKey.fromExtendedKey(trimmed);
  if (hd.privateKey !== null) {
    throw new Error('SECURITY VIOLATION: Extended key contains private key material; supply an xpub only.');
  }
  return hd;
}

/**
 * Deterministically derives a unique EVM/Base address for a non-hardened user index
 * from an account-level BIP-32 xpub (e.g. derived at m/44'/60'/0'/0).
 * Zero private keys exist in memory, Postgres, or Vercel.
 */
export function deriveBaseAddressFromXpub(
  xpub: string,
  index: number
): DerivedDepositAddress {
  if (!Number.isInteger(index) || index < 0 || index >= 0x80000000) {
    throw new Error(`Invalid non-hardened derivation index: ${index}.`);
  }
  const parent = assertPublicExtendedKeyOnly(xpub);
  const child = parent.deriveChild(index);
  if (!child.publicKey) {
    throw new Error(`Failed to derive public key at index ${index}.`);
  }
  const uncompressed = decompressSecp256k1PublicKey(child.publicKey);
  const address = publicKeyToAddress(uncompressed);
  return {
    address,
    derivationIndex: index,
    derivationPath: `m/44'/60'/0'/0/${index}`,
  };
}
