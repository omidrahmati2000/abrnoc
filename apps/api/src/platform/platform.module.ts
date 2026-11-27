import { Global, Module } from '@nestjs/common';
import { loadConfig } from './config/config';
import { RealtimeService } from './realtime/realtime.service';
import { DbModule } from './database/db.module';
import { TenantSettingsService } from './settings/tenant-settings.service';
import { MEDIA_STORE, createMediaStore } from './storage/media-store';

/** Shared kernel: infrastructure every bounded context may use. Contains no business rules of any context. */
@Global()
@Module({ imports: [DbModule], providers: [TenantSettingsService, RealtimeService, { provide: MEDIA_STORE, useFactory: () => createMediaStore(loadConfig().MEDIA_DIR) }], exports: [DbModule, TenantSettingsService, MEDIA_STORE, RealtimeService] })
export class PlatformModule {}
