import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const N = 16384, KEYLEN = 64;
export function hashPassword(pw: string): string {
  const salt = randomBytes(16);
  const h = scryptSync(pw, salt, KEYLEN, { N });
  return `scrypt$${N}$${salt.toString('base64')}$${h.toString('base64')}`;
}
export function verifyPassword(pw: string, stored: string): boolean {
  const [alg, n, salt, hash] = stored.split('$');
  if (alg !== 'scrypt') return false;
  const expected = Buffer.from(hash, 'base64');
  const actual = scryptSync(pw, Buffer.from(salt, 'base64'), expected.length, { N: Number(n) });
  return timingSafeEqual(actual, expected);
}
// Used so unknown usernames cost the same time as wrong passwords (no user enumeration by timing).
export const DUMMY_HASH = hashPassword('dummy-password-for-timing');
