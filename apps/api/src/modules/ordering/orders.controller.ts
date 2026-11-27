import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import type { z } from 'zod';
import { AnyPermission, Permissions } from '../../platform/security/decorators';
import { BranchCx, Cx } from '../../platform/tenancy/context';
import { zp } from '../../platform/http/zod.pipe';
import type { BranchCtx, Ctx } from '../../platform/tenancy/types';
import { OrdersService } from './orders.service';
import * as D from './orders.dto';

const id = zp(D.IdParam.shape.id);

@Controller()
export class OrdersController {
  constructor(private svc: OrdersService) {}

  @Permissions('order.create') @Post('orders')
  create(@BranchCx() x: BranchCtx, @Body(zp(D.CreateOrderDto)) b: z.infer<typeof D.CreateOrderDto>) {
    return this.svc.create(x, b);
  }

  @Permissions('order.view') @Get('orders')
  list(@BranchCx() x: BranchCtx, @Query(zp(D.ListQueryDto)) q: z.infer<typeof D.ListQueryDto>) {
    return this.svc.list(x, q.status, q.limit, { q: q.q, from: q.from, to: q.to, before: q.before, beforeId: q.beforeId });
  }

  @Permissions('kitchen.view') @Get('kitchen/lines')
  kitchen(@BranchCx() x: BranchCtx) {
    return this.svc.kitchen(x);
  }

  @Permissions('order.view') @Get('orders/:id')
  get(@Cx() x: Ctx, @Param('id', id) oid: string) {
    return this.svc.get(x, oid);
  }

  @Permissions('order.edit') @Post('orders/:id/lines')
  addLine(@Cx() x: Ctx, @Param('id', id) oid: string, @Body(zp(D.AddLineDto)) b: z.infer<typeof D.AddLineDto>) {
    return this.svc.addLine(x, oid, b);
  }

  @Permissions('order.edit') @Patch('orders/:id/customer')
  customer(@Cx() x: Ctx, @Param('id', id) oid: string, @Body(zp(D.CustomerDto)) b: z.infer<typeof D.CustomerDto>) {
    return this.svc.setCustomer(x, oid, b);
  }

  @Permissions('order.send') @Post('orders/:id/send') @HttpCode(200)
  send(@Cx() x: Ctx, @Param('id', id) oid: string) {
    return this.svc.sendAll(x, oid);
  }

  @Permissions('order.discount') @Post('orders/:id/discount') @HttpCode(200)
  discount(@Cx() x: Ctx, @Param('id', id) oid: string, @Body(zp(D.DiscountDto)) b: z.infer<typeof D.DiscountDto>) {
    return this.svc.setDiscount(x, oid, b.percent, b.expectedVersion);
  }

  @AnyPermission('report.view', 'report.view.own') @Post('cash-counts') @HttpCode(201)
  cashCount(@BranchCx() x: BranchCtx, @Body(zp(D.CashCountDto)) b: z.infer<typeof D.CashCountDto>) { return this.svc.saveCashCount(x, b); }

  @Permissions('order.close') @Post('orders/:id/close') @HttpCode(200)
  close(@Cx() x: Ctx, @Param('id', id) oid: string, @Body(zp(D.CloseDto)) b: z.infer<typeof D.CloseDto>) {
    return this.svc.close(x, oid, b);
  }

  @Permissions('order.cancel') @Post('orders/:id/cancel') @HttpCode(200)
  cancel(@Cx() x: Ctx, @Param('id', id) oid: string, @Body(zp(D.CancelOrderDto)) b: z.infer<typeof D.CancelOrderDto>) {
    return this.svc.cancel(x, oid, b.reason);
  }

  @Permissions('order.edit') @Patch('order-lines/:id')
  updateLine(@Cx() x: Ctx, @Param('id', id) lid: string, @Body(zp(D.UpdateLineDto)) b: z.infer<typeof D.UpdateLineDto>) {
    return this.svc.updateLine(x, lid, b);
  }

  // Which permission each action needs, and from which state, lives in the service (RULES table).
  @AnyPermission('order.send', 'kitchen.work', 'order.cancel') @Post('order-lines/:id/transition') @HttpCode(200)
  transition(@Cx() x: Ctx, @Param('id', id) lid: string, @Body(zp(D.TransitionDto)) b: z.infer<typeof D.TransitionDto>) {
    return this.svc.transition(x, lid, b.action, b.reason);
  }
}
