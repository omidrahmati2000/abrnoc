import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import { randomUUID } from 'node:crypto';
import { loadConfig } from './platform/config/config';
import { PlatformModule } from './platform/platform.module';
import { TxInterceptor } from './platform/tenancy/tx.interceptor';
import { AllExceptionsFilter } from './platform/http/filters';
import { IdentityModule } from './modules/identity/identity.module';
import { CatalogModule } from './modules/catalog';
import { InventoryModule } from './modules/inventory';
import { OrderingModule } from './modules/ordering';
import { ReportingModule } from './modules/reporting';
import { NotifyModule } from './modules/notifications';
import { PublicMenuModule } from './modules/public-menu';
import { PlatformAdminModule } from './modules/platform-admin';

const cfg = loadConfig();

@Module({
  imports: [
    LoggerModule.forRoot({
      pinoHttp: {
        level: cfg.LOG_LEVEL,
        genReqId: (req, res) => {
          const id = (req.headers['x-request-id'] as string) || randomUUID();
          res.setHeader('x-request-id', id);
          return id;
        },
        // user/tenant on every line => "what did tenant X's cashier do at 03:12" is one grep
        customProps: (req: any) => ({ userId: req.user?.id, tenantId: req.user?.tenantId, role: req.user?.role, branchId: req.branchId }),
        redact: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]'],
        autoLogging: { ignore: (req: any) => req.url?.endsWith('/public/health') },
        transport: cfg.NODE_ENV === 'development' ? undefined : undefined,
      },
    }),
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 600 }]),
    PlatformModule,
    // bounded contexts (see docs/ARCHITECTURE.md for the dependency rules between them)
    IdentityModule, CatalogModule, InventoryModule, OrderingModule, ReportingModule, NotifyModule, PublicMenuModule, PlatformAdminModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_INTERCEPTOR, useClass: TxInterceptor },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule {}
