import { z } from 'zod';

const Env = z.object({
  NODE_ENV: z.string().default('development'),
  PORT: z.coerce.number().default(3001),
  // App connects as the restricted role (subject to RLS). Migrations use the owner URL.
  DATABASE_URL: z.string().min(1),
  MIGRATE_DATABASE_URL: z.string().optional(),
  APP_DB_PASSWORD: z.string().optional(),
  COOKIE_SECURE: z.enum(['true', 'false']).default('false'),
  SESSION_TTL_HOURS: z.coerce.number().default(12),
  // where uploaded photos live (a Docker volume); see docs/ARCHITECTURE.md "Media storage"
  MEDIA_DIR: z.string().default('./data/media'),
  DEMO_HINTS: z.enum(['true', 'false']).default('false'),
  LOG_LEVEL: z.string().default('info'),
  // 'demo' (default) boots with demo conveniences; 'production' refuses to boot with any demo default still in place
  APP_ENV: z.enum(['demo', 'production']).default('demo'),
  PLATFORM_ADMIN_PASSWORD: z.string().optional(),
  DEMO_PASSWORD: z.string().optional(),
  SEED_DEMO: z.string().optional(),
}).superRefine((e, ctx) => {
  if (e.APP_ENV !== 'production') return;
  const bad = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
  if (e.COOKIE_SECURE !== 'true') bad('COOKIE_SECURE', 'must be true in production (cookies only over HTTPS)');
  if (e.DEMO_HINTS !== 'false') bad('DEMO_HINTS', 'must be false in production (the login page would list demo accounts)');
  if (e.SEED_DEMO !== 'false') bad('SEED_DEMO', 'must be set to false explicitly in production (demo restaurants with a shared password)');
  if (!e.PLATFORM_ADMIN_PASSWORD || e.PLATFORM_ADMIN_PASSWORD.length < 12 || e.PLATFORM_ADMIN_PASSWORD === 'narenj-demo') bad('PLATFORM_ADMIN_PASSWORD', 'set a strong password (>= 12 chars) for the platform operators');
  if (e.DEMO_PASSWORD === 'narenj-demo' && e.SEED_DEMO === 'true') bad('DEMO_PASSWORD', 'demo password must be changed');
});
export type Config = z.infer<typeof Env>;
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const r = Env.safeParse(env);
  if (!r.success) {
    // Fail fast at boot rather than half-working in production.
    throw new Error('Invalid environment: ' + JSON.stringify(r.error.issues.map((i) => i.path.join('.') + ': ' + i.message)));
  }
  return r.data;
}
