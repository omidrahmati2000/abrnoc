import type { INestApplication } from '@nestjs/common';
import { json } from 'express';
import { Logger } from 'nestjs-pino';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';

/** Shared between main.ts and the e2e tests so tests exercise the same middleware stack as production. */
export function configure(app: INestApplication, opts: { logger?: boolean } = {}) {
  if (opts.logger !== false) app.useLogger(app.get(Logger));
  (app.getHttpAdapter().getInstance() as any).set('trust proxy', 1); // behind Caddy
  app.setGlobalPrefix('api');
  // Photos/logo arrive as base64 JSON (<= 1.5 MB decoded). ONLY the upload route may exceed Nest's default 100 KB JSON limit;
  // this must be registered before Nest installs its own parser (it runs at app.init()).
  // (wrapped on purpose: Nest detects an installed parser by the middleware's function name and would otherwise skip its own)
  const uploadJson = json({ limit: '3mb' });
  (app.getHttpAdapter().getInstance() as any).use('/api/media', (req: any, res: any, next: any) => uploadJson(req, res, next));
  app.use(helmet());
  app.use(cookieParser());
  // CSRF defence in depth (cookie is already SameSite=Strict): a state-changing request that carries an
  // Origin header must come from the same host it is addressed to.
  app.use((req: any, res: any, next: any) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers.origin) {
      const host = req.headers['x-forwarded-host'] ?? req.headers.host;
      try {
        if (new URL(req.headers.origin).host !== host) return res.status(403).json({ code: 'bad_origin', message: 'درخواست نامعتبر' });
      } catch { return res.status(403).json({ code: 'bad_origin', message: 'درخواست نامعتبر' }); }
    }
    next();
  });
  app.enableShutdownHooks();
}
