import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthController } from './auth.controller';
import { AuthGuard } from './auth.guard';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { RolesController } from './roles.controller';
import { RolesService } from './roles.service';

/**
 * Identity: authentication, sessions, tenants/branches/users (the shared kernel of the product).
 * Registers the global, fail-closed AuthGuard; every other module just declares @Roles()/@Public().
 */
@Module({ controllers: [AuthController, UsersController, RolesController], providers: [UsersService, RolesService, { provide: APP_GUARD, useClass: AuthGuard }] })
export class IdentityModule {}
