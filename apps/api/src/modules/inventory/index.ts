// Public surface of the inventory bounded context. Other modules may import ONLY from here.
export { InventoryModule } from './inventory.module';
export { InventoryPort, type StockWarning } from './inventory.port';
