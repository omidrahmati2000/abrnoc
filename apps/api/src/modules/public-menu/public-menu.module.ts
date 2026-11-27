import { Module } from '@nestjs/common';
import { PublicMenuController } from './public-menu.controller';

@Module({ controllers: [PublicMenuController] })
export class PublicMenuModule {}
