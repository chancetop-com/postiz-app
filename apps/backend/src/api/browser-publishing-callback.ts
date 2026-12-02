import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { BrowserPublishingService } from '@gitroom/nestjs-libraries/database/prisma/browser-publishing/browser-publishing.service';
import { BrowserUploadController } from './routes/browser-upload.controller';

@Module({})
class BrowserPublishingCallbackModule {}

// Use the running backend's service and database pool on a separate HTTP listener.
export async function startBrowserPublishingCallback(
  service: BrowserPublishingService,
  port = 3001
) {
  const callback = await NestFactory.create({
    module: BrowserPublishingCallbackModule,
    controllers: [BrowserUploadController],
    providers: [{ provide: BrowserPublishingService, useValue: service }],
  });
  await callback.listen(port, '127.0.0.1');
  return callback;
}
