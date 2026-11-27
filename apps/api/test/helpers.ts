import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { ExpressAdapter } from '@nestjs/platform-express';
import request from 'supertest';
import { Pool } from 'pg';
import { AppModule } from '../src/app.module';
import { configure } from '../src/setup';
import { seedRestaurant } from '../src/cli/seed';

export const PASSWORD = 'test-pass-123';
let counter = 0;
export const uniq = () => `t${Date.now().toString(36)}${counter++}_`;

export async function createApp(): Promise<INestApplication> {
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = mod.createNestApplication(new ExpressAdapter());
  configure(app, { logger: false });
  await app.init();
  return app;
}

export const appPool = () => new Pool({ connectionString: process.env.DATABASE_URL });

export async function seedTenant(pool: Pool, branches = ['ولیعصر']) {
  const prefix = uniq();
  const s = await seedRestaurant(pool, { name: 'تست ' + prefix, prefix, branches, password: PASSWORD, days: 2, seed: 5 });
  return { ...s, prefix };
}

export async function login(app: INestApplication, username: string) {
  const agent = request.agent(app.getHttpServer());
  const r = await agent.post('/api/auth/login').send({ username, password: PASSWORD });
  if (r.status !== 200) throw new Error('login failed ' + r.status + ' ' + JSON.stringify(r.body));
  return agent;
}
