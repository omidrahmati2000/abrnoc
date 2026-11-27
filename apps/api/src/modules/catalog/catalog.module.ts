import { Module } from '@nestjs/common';
import { CatalogController } from './catalog.controller';
import { CatalogService } from './catalog.service';
import { BrandingController } from './branding.controller';
import { BrandingService } from './branding.service';
import { MediaService } from './media.service';
import { CatalogPort } from './catalog.port';

@Module({
  controllers: [CatalogController, BrandingController],
  providers: [CatalogService, BrandingService, MediaService, { provide: CatalogPort, useExisting: CatalogService }],
  exports: [CatalogPort],
})
export class CatalogModule {}
