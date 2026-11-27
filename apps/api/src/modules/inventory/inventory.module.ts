import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog';
import { NotifyModule } from '../notifications';
import { InventoryController } from './inventory.controller';
import { InventoryService } from './inventory.service';
import { InventoryPort } from './inventory.port';

@Module({
  imports: [CatalogModule, NotifyModule],
  controllers: [InventoryController],
  providers: [InventoryService, { provide: InventoryPort, useExisting: InventoryService }],
  exports: [InventoryPort],
})
export class InventoryModule {}
