import { loadConfig } from '../src/platform/config/config';

describe('production config fails closed', () => {
  const base = { DATABASE_URL: 'postgres://x', APP_ENV: 'production', COOKIE_SECURE: 'true', DEMO_HINTS: 'false', SEED_DEMO: 'false', PLATFORM_ADMIN_PASSWORD: 'a-long-unique-secret-1' };
  it('boots with a complete production setup', () => { expect(loadConfig(base as any).APP_ENV).toBe('production'); });
  it.each([
    ['insecure cookies', { COOKIE_SECURE: 'false' }, /COOKIE_SECURE/],
    ['demo hints on', { DEMO_HINTS: 'true' }, /DEMO_HINTS/],
    ['demo seed on', { SEED_DEMO: 'true' }, /SEED_DEMO/],
    ['demo seed unset (compose default is true)', { SEED_DEMO: undefined }, /SEED_DEMO/],
    ['no operator password', { PLATFORM_ADMIN_PASSWORD: undefined }, /PLATFORM_ADMIN_PASSWORD/],
    ['demo operator password', { PLATFORM_ADMIN_PASSWORD: 'narenj-demo' }, /PLATFORM_ADMIN_PASSWORD/],
    ['short operator password', { PLATFORM_ADMIN_PASSWORD: 'short' }, /PLATFORM_ADMIN_PASSWORD/],
  ])('refuses to boot with %s', (_n, patch, re) => { expect(() => loadConfig({ ...base, ...patch } as any)).toThrow(re); });
  it('the demo environment (default) is unaffected', () => { expect(loadConfig({ DATABASE_URL: 'postgres://x' } as any).APP_ENV).toBe('demo'); });
});
