#!/usr/bin/env node
const { resolve } = require('node:path');
const { spawn } = require('node:child_process');
const worker = require(resolve(process.argv[2])).apps.find(
  (app) => app.name === 'orchestrator'
);
if (!process.env.TEMPORAL_ADDRESS) {
  console.log(JSON.stringify({ pid: process.pid, env: worker.env.NODE_ENV }));
} else {
  // Model PM2 fork mode: stop via SIGINT, then enforce kill_timeout.
  const child = spawn(
    worker.interpreter,
    [worker.interpreter_args, worker.script.replace(/^\/app\//, '')],
    {
      stdio: 'inherit',
      env: { ...process.env, ...worker.env },
    }
  );
  process.on('SIGTERM', () => {
    child.kill('SIGINT');
    setTimeout(
      () => child.kill('SIGKILL'),
      worker.kill_timeout ?? 1600
    ).unref();
  });
  child.on('exit', (code, signal) =>
    process.exit(signal === 'SIGINT' ? 0 : code ?? 1)
  );
}
