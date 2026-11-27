import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { Authenticated, Permissions } from '../../platform/security/decorators';
import { Cx } from '../../platform/tenancy/context';
import { zp } from '../../platform/http/zod.pipe';
import type { Ctx } from '../../platform/tenancy/types';
import { NotifyService } from './notify.service';
import { RuleBody } from './rules';

const Inbox = z.object({ unread: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'), limit: z.coerce.number().int().min(1).max(100).default(30),
  before: z.string().datetime().optional(), beforeId: z.uuid().optional() });
const Read = z.object({ ids: z.array(z.uuid()).max(100).optional(), all: z.boolean().optional() }).refine((b) => b.all || b.ids?.length, { message: 'ids or all' });
const Channel = z.object({ label: z.string().trim().min(1).max(60), url: z.string().trim().max(500), minSeverity: z.enum(['info', 'warn', 'critical']).default('warn') });
const ChannelPatch = z.object({ label: z.string().trim().min(1).max(60).optional(), enabled: z.boolean().optional(), minSeverity: z.enum(['info', 'warn', 'critical']).optional() });
const uid = zp(z.uuid());

@Controller()
export class NotifyController {
  constructor(private svc: NotifyService) {}

  // every signed-in person has an inbox (no permission needed: it only ever shows their own)
  @Authenticated() @Get('notifications')
  inbox(@Cx() x: Ctx, @Query(zp(Inbox)) q: z.infer<typeof Inbox>) { return this.svc.inbox(x, q); }
  @Authenticated() @Get('notifications/unread-count')
  unread(@Cx() x: Ctx) { return this.svc.unreadCount(x); }
  @Authenticated() @Post('notifications/read') @HttpCode(200)
  read(@Cx() x: Ctx, @Body(zp(Read)) b: z.infer<typeof Read>) { return this.svc.markRead(x, b); }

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
