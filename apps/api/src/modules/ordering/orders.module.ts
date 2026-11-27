import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog';
import { InventoryModule } from '../inventory';
import { NotifyModule } from '../notifications';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';

@Module({ imports: [CatalogModule, InventoryModule, NotifyModule], controllers: [OrdersController], providers: [OrdersService] })
export class OrderingModule {}
