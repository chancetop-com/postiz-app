const { spawn } = require('node:child_process');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { once } = require('node:events');
const { imageStartup } = require('../lib/dockerfile.cjs');

const root = resolve(__dirname, '../../..');

// Run the image's entrypoint, CMD and PM2 configuration with a local
// supervisor and no actual frontend, nginx or schema operations.
function launch(t, settings = {}) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'postiz-roll-'));
  const dockerfile = fs.readFileSync(join(root, 'k8s/jenkins/Dockerfile'), 'utf8');
  const { entrypoint, command } = imageStartup(dockerfile);
  const [file, ...args] = entrypoint;
  const script = file.replace(/^\/app\//, '');
  fs.mkdirSync(join(dir, 'var/docker'), { recursive: true });
  fs.copyFileSync(join(root, script), join(dir, script));
  fs.copyFileSync(
    join(root, 'var/docker/ecosystem.config.cjs'),
    join(dir, 'ecosystem.config.cjs')
  );
  fs.mkdirSync(join(dir, 'apps/frontend/scripts'), { recursive: true });
  fs.writeFileSync(join(dir, 'apps/frontend/scripts/fetch-pixels.mjs'), '');
  for (const tool of ['pnpm', 'nginx']) {
    fs.writeFileSync(join(dir, tool), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  }
  fs.copyFileSync(join(__dirname, 'pm2.cjs'), join(dir, 'pm2-runtime'));
  fs.chmodSync(join(dir, 'pm2-runtime'), 0o755);
  if (settings.TEMPORAL_ADDRESS) {
    // Stage the compiled entrypoint with a synthetic root application in
    // place of all business providers. Keep the real SDK, workers and health endpoint.
    const dist = 'apps/orchestrator/dist';
    const src = dist + '/apps/orchestrator/src';
    fs.mkdirSync(join(dir, src), { recursive: true });
    for (const path of [
      'node_modules',
      dist + '/libraries',
      src + '/activities',
      src + '/workflows',
    ]) {
      fs.symlinkSync(join(root, path), join(dir, path));
    }
    for (const path of fs.readdirSync(join(root, src))) {
      if (path.endsWith('.js') && path !== 'app.module.js') {
        fs.copyFileSync(join(root, src, path), join(dir, src, path));
      }
    }
    fs.symlinkSync(
      join(__dirname, 'fixture.cjs'),
      join(dir, src, 'app.module.js')
    );
  }
  const child = spawn('sh', [script, ...args, ...command], {
    cwd: dir,
    detached: true,
    env: { HOME: dir, PATH: dir + ':' + process.env.PATH, ...settings },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const exited = once(child, 'exit');
  t.after(async () => {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch (err) {
      if (err.code !== 'ESRCH') throw err;
    }
    await exited;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { child, exited };
}

module.exports = { launch };
