import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { Authenticated, Permissions } from '../../platform/security/decorators';
import { Cx } from '../../platform/tenancy/context';
import { zp } from '../../platform/http/zod.pipe';
import type { Ctx } from '../../platform/tenancy/types';
import { NotifyService } from './notify.service';
import { PushService } from './push.service';
import { RuleBody } from './rules';

const Inbox = z.object({ unread: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'), limit: z.coerce.number().int().min(1).max(100).default(30),
  before: z.string().datetime().optional(), beforeId: z.uuid().optional() });
const Read = z.object({ ids: z.array(z.uuid()).max(100).optional(), all: z.boolean().optional() }).refine((b) => b.all || b.ids?.length, { message: 'ids or all' });
const Channel = z.object({ label: z.string().trim().min(1).max(60), url: z.string().trim().max(500), minSeverity: z.enum(['info', 'warn', 'critical']).default('warn') });
const ChannelPatch = z.object({ label: z.string().trim().min(1).max(60).optional(), enabled: z.boolean().optional(), minSeverity: z.enum(['info', 'warn', 'critical']).optional() });
const Sub = z.object({ endpoint: z.string().max(800), keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(10).max(100) }) });
const Unsub = z.object({ endpoint: z.string().max(800) });
const uid = zp(z.uuid());

@Controller()
export class NotifyController {
  constructor(private svc: NotifyService, private push: PushService) {}

  // every signed-in person has an inbox (no permission needed: it only ever shows their own)
  @Authenticated() @Get('notifications')
  inbox(@Cx() x: Ctx, @Query(zp(Inbox)) q: z.infer<typeof Inbox>) { return this.svc.inbox(x, q); }
  @Authenticated() @Get('notifications/unread-count')
  unread(@Cx() x: Ctx) { return this.svc.unreadCount(x); }
  @Authenticated() @Post('notifications/read') @HttpCode(200)
  read(@Cx() x: Ctx, @Body(zp(Read)) b: z.infer<typeof Read>) { return this.svc.markRead(x, b); }

  // browser push: every signed-in person manages their OWN devices (no permission needed; it only ever concerns themselves)
  @Authenticated() @Get('notifications/push/key')
  pushKey() { return this.push.publicKey(); }
  @Authenticated() @Get('notifications/push/devices')
  pushDevices(@Cx() x: Ctx) { return this.push.devices(x); }
  @Authenticated() @Post('notifications/push/subscribe') @HttpCode(200)
  pushSubscribe(@Cx() x: Ctx, @Body(zp(Sub)) b: z.infer<typeof Sub>, @Headers('user-agent') ua?: string) { return this.push.subscribe(x, b, ua ?? ''); }
  @Authenticated() @Post('notifications/push/unsubscribe') @HttpCode(200)
  pushUnsubscribe(@Cx() x: Ctx, @Body(zp(Unsub)) b: z.infer<typeof Unsub>) { return this.push.unsubscribe(x, b.endpoint); }
  @Authenticated() @Post('notifications/push/test') @HttpCode(200)
  pushTest(@Cx() x: Ctx) { return this.push.test(x); }

  @Permissions('notify.manage') @Get('notify/rules')
  rules(@Cx() x: Ctx) { return this.svc.rules(x); }
  @Permissions('notify.manage') @Put('notify/rules/:key')
  saveRule(@Cx() x: Ctx, @Param('key', zp(z.string().regex(/^[a-z]+(\.[a-z_]+)+$/))) key: string, @Body(zp(RuleBody)) b: z.infer<typeof RuleBody>) { return this.svc.saveRule(x, key, b); }

  @Permissions('notify.manage') @Get('notify/channels')
  channels(@Cx() x: Ctx) { return this.svc.channels(x); }
  @Permissions('notify.manage') @Post('notify/channels')
  createChannel(@Cx() x: Ctx, @Body(zp(Channel)) b: z.infer<typeof Channel>) { return this.svc.createChannel(x, b); }
  @Permissions('notify.manage') @Patch('notify/channels/:id')
  patchChannel(@Cx() x: Ctx, @Param('id', uid) id: string, @Body(zp(ChannelPatch)) b: z.infer<typeof ChannelPatch>) { return this.svc.patchChannel(x, id, b); }
  @Permissions('notify.manage') @Delete('notify/channels/:id') @HttpCode(200)
  deleteChannel(@Cx() x: Ctx, @Param('id', uid) id: string) { return this.svc.deleteChannel(x, id); }
  @Permissions('notify.manage') @Post('notify/channels/:id/test') @HttpCode(200)
  test(@Cx() x: Ctx, @Param('id', uid) id: string) { return this.svc.testChannel(x, id); }
}
