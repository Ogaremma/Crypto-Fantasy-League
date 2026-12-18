// Disposable local GoTrue fixtures only. Never log enrollment material or codes.
import { createHmac } from 'node:crypto';

export function totp(secretBase32, timestampMs = Date.now()) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0, value = 0;
  const key = [];
  for (const char of secretBase32.replace(/=+$/, '').toUpperCase()) {
    const index = alphabet.indexOf(char);
    if (index === -1) throw new Error('Invalid local TOTP enrollment');
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      key.push((value >>> bits) & 0xff);
    }
  }
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(timestampMs / 30000)));
  const digest = createHmac('sha1', Buffer.from(key)).update(counter).digest();
  const binary = digest.readUInt32BE(digest[digest.length - 1] & 15) & 0x7fffffff;
  return String(binary % 1000000).padStart(6, '0');
}
