import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';

const next = resolve('node_modules/next/dist/bin/next');
const fixture = import.meta.dirname;
const offline = {
  PATH: process.env.PATH,
  CIRCLE_NODE_TOTAL: '2',
  RAYON_NUM_THREADS: '2',
  HOME: process.env.HOME,
  TMPDIR: process.env.TMPDIR,
  NEXT_TELEMETRY_DISABLED: '1',
  COREPACK_ENABLE_NETWORK: '0',
  npm_config_offline: 'true',
  NODE_OPTIONS: `--max-old-space-size=4096 --require="${join(
    fixture,
    'offline.cjs'
  )}"`,
};

const versions = {
  A: {
    icon: 'favicon.png',
    font: 'PlusJakartaSans.woff2',
    family: 'KaTeX_AMS-Regular',
    previewColor: '#112233',
    detailsColor: '#334455',
  },
  B: {
    icon: 'logo-postiz.png',
    font: 'PlusJakartaSans-Italic.woff2',
    family: 'KaTeX_Main-Regular',
    previewColor: '#112244',
    detailsColor: '#334466',
  },
};

export function build(tmp, version) {
  const root = join(tmp, version);
  const cwd = join(root, 'apps/frontend');
  function copy(file) {
    const dest = join(root, file);
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(file, dest);
  }
  for (const file of [
    'tsconfig.base.json',
    'apps/frontend/package.json',
    'apps/frontend/next.config.js',
    'apps/frontend/tsconfig.json',
    'apps/frontend/postcss.config.mjs',
    'apps/frontend/tailwind.config.cjs',
  ])
    copy(file);

  // Only frontend sources, public graphics, translations and fonts. Reuse
  // installed packages at the workspace root without install or pixel hooks.
  for (const dir of [
    'apps/frontend/src',
    'apps/frontend/public',
    'libraries/helpers/src',
    'libraries/nestjs-libraries/src',
    'libraries/react-shared-libraries/src',
  ]) {
    for (const entry of readdirSync(dir, {
      recursive: true,
      withFileTypes: true,
    })) {
      const file = join(entry.parentPath, entry.name);
      if (
        entry.isFile() &&
        !file.includes('/.') &&
        /\.(tsx?|s?css|woff2|ttf|png|jpg|svg|ico)$|\/translation\.json$/.test(
          file
        )
      )
        copy(file);
    }
  }
  const app = join(cwd, 'src/app/(open-page)/draft');
  mkdirSync(app, { recursive: true });
  mkdirSync(join(app, '../api/posts/group/fixture'), { recursive: true });
  copyFileSync(join(fixture, 'api.js'), join(app, '../api/posts/route.js'));
  copyFileSync(
    join(fixture, 'api.js'),
    join(app, '../api/posts/group/fixture/route.js')
  );
  writeFileSync(join(app, 'base.css'), 'body { color:#222; }');
  writeFileSync(
    join(app, '../layout.jsx'),
    'import "./draft/base.css"; export default function Layout({children}) { return <html><body>{children}</body></html>; }'
  );
  for (const file of ['page.jsx', 'preview.jsx', 'details.jsx']) {
    writeFileSync(
      join(app, file),
      readFileSync(join(fixture, file), 'utf8').replaceAll('__BUILD__', version)
    );
  }
  const { icon, font, family, previewColor, detailsColor } = versions[version];
  copyFileSync('apps/frontend/public/' + icon, join(app, 'badge.png'));
  copyFileSync(
    'apps/frontend/src/fonts/plus-jakarta-sans/' + font,
    join(app, 'details.woff2')
  );
  for (const ext of ['woff', 'ttf'])
    copyFileSync(
      'node_modules/katex/dist/fonts/' + family + '.' + ext,
      join(app, 'math.' + ext)
    );
  writeFileSync(
    join(app, 'preview.module.css'),
    `@font-face{font-family:Math;src:url('./math.woff'),url('./math.ttf');}.card {color: ${previewColor};}`
  );
  writeFileSync(
    join(app, 'details.module.css'),
    `@font-face {font-family: Details; src: url('./details.woff2');} .card {font-family:Details;color: ${detailsColor};background-image:url('./badge.png');}`
  );
  execFileSync(process.execPath, [next, 'build'], {
    cwd,
    env: offline,
    stdio: 'inherit',
  });
  const id = readFileSync(join(cwd, '.next/BUILD_ID'), 'utf8');
  console.log('build', version, id);
  return { cwd, version, id };
}

export async function start(tmp, build, storage) {
  const { cwd, version } = build;
  const child = spawn(
    process.execPath,
    [next, 'start', '-H', '127.0.0.1', '-p', '0'],
    {
      cwd,
      env: { ...offline, ...storage, TEST_DRAFT: join(tmp, 'draft') },
      stdio: ['ignore', 'pipe', 'inherit'],
    }
  );
  const output = createInterface({ input: child.stdout });
  let origin;
  for await (const line of output) {
    console.log(version, line);
    origin ??= line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    if (line.includes('Ready in')) break;
  }
  assert(origin && child.exitCode === null, 'Next failed to start');
  return {
    ...build,
    origin,
    async stop(signal = 'SIGTERM') {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const exit = once(child, 'exit');
      child.kill(signal);
      await exit;
    },
  };
}
