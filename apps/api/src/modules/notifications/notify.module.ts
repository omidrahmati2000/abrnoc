import { Module } from '@nestjs/common';
import { DeliveryWorker } from './delivery.worker';
import { NotifyController } from './notify.controller';
import { NotifyPort } from './notify.port';
import { NotifyService } from './notify.service';
import { PushService } from './push.service';

/** Alerts and inboxes. Depends on nothing but the platform and identity (to find the people); other contexts tell it what happened through NotifyPort. */
@Module({
  controllers: [NotifyController],
  providers: [NotifyService, DeliveryWorker, PushService, { provide: NotifyPort, useExisting: NotifyService }],
  exports: [NotifyPort],
})
export class NotifyModule {}
