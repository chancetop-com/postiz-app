import { initializeSentry } from '@gitroom/nestjs-libraries/sentry/initialize.sentry';
initializeSentry('orchestrator', true);
import 'source-map-support/register';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
dayjs.extend(utc);

import { NestFactory } from '@nestjs/core';
import { AppModule } from '@gitroom/orchestrator/app.module';
import * as dns from 'node:dns';
import { setTimeout as delay } from 'node:timers/promises';
import {
  TemporalService,
  type TemporalWorkerManagerService,
} from 'nestjs-temporal-core';
dns.setDefaultResultOrder('ipv4first');

async function drainWorkers(manager: TemporalWorkerManagerService) {
  // getAllWorkers returns status snapshots. Retain each SDK Worker because
  // the manager marks it stopped before its in-flight Activities finish.
  const queues = [...manager.getAllWorkers().workers.keys()];
  const workers = queues.map((queue) => manager.getWorker(queue));
  await Promise.all(
    queues.map((queue) => manager.stopWorkerByTaskQueue(queue))
  );
  while (
    workers.some(
      (worker) => worker && !['STOPPED', 'FAILED'].includes(worker.getState())
    )
  ) {
    await delay(50);
  }
}

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const port = process.env.ORCHESTRATOR_PORT || 3002;
  const listening = app.listen(port);

  // Nest's default signal handler destroys providers and re-sends the signal
  // before nestjs-temporal-core's asynchronous Worker shutdown has drained.
  // Keep Activity dependencies alive until the SDK has acknowledged completion.
  let draining = false;
  async function drain() {
    if (draining) return;
    draining = true;
    await listening;
    app.getHttpServer().close();
    await drainWorkers(app.get(TemporalService).getWorkerManager());
    await app.close();
    process.exit(0);
  }
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGQUIT', 'SIGUSR2']) {
    process.on(signal, () => {
      drain().catch(() => {
        console.error('Orchestrator shutdown failed');
        process.exit(1);
      });
    });
  }
  await listening;
  console.log(`Orchestrator health check listening on port ${port}`);
}

bootstrap();
