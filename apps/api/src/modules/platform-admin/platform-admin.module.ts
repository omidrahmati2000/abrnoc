import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AdminGuard } from './admin.guard';
import { PlatformAdminController } from './platform-admin.controller';
import { PlatformAdminService } from './platform-admin.service';

/** Operator-level management of the SaaS itself (tenants and platform admins). Separate identity space; metadata only. */
@Module({ controllers: [PlatformAdminController], providers: [PlatformAdminService, { provide: APP_GUARD, useClass: AdminGuard }] })
export class PlatformAdminModule {}
