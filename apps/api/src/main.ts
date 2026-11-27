import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ExpressAdapter } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { loadConfig } from './platform/config/config';
import { configure } from './setup';

async function bootstrap() {
  const cfg = loadConfig(); // throws on bad env: fail at boot, not at 3am
  const app = await NestFactory.create(AppModule, new ExpressAdapter(), { bufferLogs: true });
  configure(app);
  await app.listen(cfg.PORT, '0.0.0.0');
}
bootstrap();
