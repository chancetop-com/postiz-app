// From the repo root, run with a local Chromium install (see k8s/README.md).
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
  rmSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { blobFixture } from './lib/open-page/blob.mjs';
import { build, start } from './lib/open-page/build.mjs';

async function session(browser, source) {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const page = await context.newPage();
  const traffic = [];
  const requests = [];
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.name));
  page.on('requestfailed', (request) =>
    errors.push(request.failure().errorText)
  );
  // Routing disables the browser cache. Serve the document on a fixed origin
  // and change only the selected upstream, as in a rolling deployment.
  let next = () => source;
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== source.origin) {
      errors.push('unexpected origin');
      return route.abort();
    }
    const target = next();
    requests.push(target.version);
    const response = await route.fetch({
      url: target.origin + url.pathname + url.search,
      maxRedirects: 0,
    });
    const item = {
      target: target.version,
      path: url.pathname,
      status: response.status(),
      type: response.headers()['content-type'],
    };
    traffic.push(item);
    console.log(item.target, item.status, item.type, item.path);
    if (item.status >= 300) errors.push(item.path);
    if (item.path.startsWith('/_next/static/') && item.status === 200) {
      const file = join(
        source.cwd,
        '.next',
        decodeURIComponent(item.path.slice('/_next/'.length))
      );
      if (!readFileSync(file).equals(await response.body()))
        errors.push('wrong build bytes');
    }
    await route.fulfill({ response });
  });
  page.setDefaultTimeout(15000);
  await page.goto(source.origin + '/draft');
  await page
    .getByRole('heading', { name: 'Postiz ' + source.version })
    .waitFor();
  const draft = page.getByRole('textbox');
  return {
    page,
    traffic,
    errors,
    draft,
    requests,
    serve(...targets) {
      let cursor = 0;
      next = () => targets[cursor++ % targets.length];
    },
    async save(content) {
      await draft.fill(content);
      await page.getByRole('button', { name: 'Save draft' }).click();
      await page
        .getByText(content, { exact: true })
        .and(page.locator('output'))
        .waitFor();
      assert.equal(traffic.at(-1).status, 201);
    },
    async action(label, content, color, other) {
      const first = traffic.length;
      await page.getByRole('button', { name: label }).click();
      await page
        .locator('section')
        .filter({ hasText: label + ' ' + source.version })
        .waitFor();
      await page.waitForFunction(
        (expected) =>
          getComputedStyle(document.querySelector('section')).color ===
          expected,
        color
      );
      assert.deepEqual(errors, []);
      assert.equal(await draft.inputValue(), content);
      assert((await page.locator('section').innerText()).includes(content));
      assert.equal(
        await page
          .locator('section')
          .evaluate((el) => getComputedStyle(el).color),
        color
      );
      assert(await page.getByRole('main').isVisible());
      const loads = traffic.slice(first);
      assert(
        loads.some(
          (row) => row.path === '/api/posts/group/fixture' && row.status === 200
        )
      );
      for (const [ext, type] of [
        ['.js', /javascript/],
        ['.css', /text\/css/],
      ]) {
        const asset = loads.find(
          (row) =>
            row.path.endsWith(ext) &&
            !existsSync(
              join(other.cwd, '.next', row.path.slice('/_next/'.length))
            )
        );
        assert(asset, 'missing cold asset ' + ext);
        assert.equal(asset.status, 200);
        assert.match(asset.type, type);
        assert(!traffic.slice(0, first).some((row) => row.path === asset.path));
      }
      return loads;
    },
  };
}

mkdirSync('tmp', { recursive: true });
const tmp = mkdtempSync(resolve('tmp/open-page-'));
let browser, old, current;
const storage = await blobFixture();
try {
  const a = build(tmp, 'A');
  const b = build(tmp, 'B');
  assert.notEqual(a.id, b.id);
  const chunks = join(a.cwd, '.next/static/chunks');
  writeFileSync(join(chunks, 'unpublished.js.map'), 'synthetic map');
  writeFileSync(join(chunks, '.hidden.js'), 'synthetic hidden file');
  symlinkSync(join(a.cwd, '.next/BUILD_ID'), join(chunks, 'linked.js'));
  old = await start(tmp, a, storage.env);
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    args: [
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  });
  const merchant = await session(browser, old);
  const text = 'Draft 24 / saved before release';
  await merchant.save(text);
  current = await start(tmp, b, storage.env);
  merchant.serve(current, old);
  const overlap = await merchant.action('Preview', text, 'rgb(17, 34, 51)', b);
  assert.deepEqual(merchant.requests.slice(-3), ['B', 'A', 'B']);
  console.log('PASS open page during overlap');
  const upgraded = await session(browser, current);
  upgraded.serve(old);
  const reverse = await upgraded.action('Preview', text, 'rgb(17, 34, 68)', a);
  assert(reverse.every((row) => row.target === 'A'));
  console.log('PASS new page on older upstream');
  const control = await session(browser, old);
  // Retire the old frontend immediately. A speculative browser connection
  // can otherwise hold Next's graceful close open while the tab stays up.
  await old.stop('SIGKILL');
  merchant.serve(current);
  const font = merchant.page.waitForResponse((response) =>
    response.url().endsWith('.woff2')
  );
  const image = merchant.page.waitForResponse((response) =>
    response.url().endsWith('.png')
  );
  const after = await merchant.action('Details', text, 'rgb(51, 68, 85)', b);
  assert(after.every((row) => row.target === 'B'));
  const badge = await image;
  const face = await font;
  assert.equal(face.status(), 200);
  assert.equal(face.headers()['content-type'], 'font/woff2');
  assert(
    await merchant.page.evaluate(async () => {
      await document.fonts.ready;
      return document.fonts.check('16px Details');
    })
  );
  assert.equal(badge.status(), 200);
  assert.equal(badge.headers()['content-type'], 'image/png');
  assert.equal(
    merchant.traffic.filter((row) => row.path === '/draft').length,
    1
  );
  const edited = 'Draft 24 / edited after release';
  await merchant.save(edited);
  assert.deepEqual(merchant.errors, []);
  const reopened = await session(browser, current);
  await reopened.action('Preview', edited, 'rgb(17, 34, 68)', a);
  console.log('PASS retired A, old page intact, edit saved and reopened on B');

  const media = join(a.cwd, '.next/static/media');
  for (const format of ['woff', 'ttf']) {
    const file = readdirSync(media).find(
      (entry) => entry.startsWith('math.') && entry.endsWith('.' + format)
    );
    assert(file);
    const response = await fetch(
      current.origin + '/_next/static/media/' + file
    );
    assert.equal(response.status, 200, file);
    assert.equal(response.headers.get('content-type'), 'font/' + format);
    assert(
      readFileSync(join(media, file)).equals(
        Buffer.from(await response.arrayBuffer())
      )
    );
  }
  console.log('PASS remaining KaTeX font formats');

  for (const name of ['_buildManifest.js', '_ssgManifest.js']) {
    const path = a.id + '/' + name;
    const response = await fetch(current.origin + '/_next/static/' + path);
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get('content-type'), /javascript/);
    assert(
      readFileSync(join(a.cwd, '.next/static', path)).equals(
        Buffer.from(await response.arrayBuffer())
      )
    );
  }
  console.log('PASS build-specific browser manifests');

  const uat = '/postiz/uat/.postiz-next/static/';
  assert([...storage.objects.keys()].every((key) => key.startsWith(uat)));
  for (const relative of [
    'chunks/linked.js',
    'chunks/.hidden.js',
    'chunks/unpublished.js.map',
    'server/private.js',
    'media/source.ts',
  ]) {
    assert(!storage.objects.has(uat + relative));
    if (relative !== 'chunks/linked.js')
      storage.objects.set(uat + relative, Buffer.from('not public'));
    const response = await fetch(current.origin + '/_next/static/' + relative);
    assert.equal(response.status, 404, relative);
  }
  const dev = await start(tmp, b, { ...storage.env, AZURE_BASEPATH: 'dev' });
  try {
    const cold = overlap.find((row) => row.path.endsWith('.js')).path;
    assert.equal((await fetch(dev.origin + cold)).status, 404);
    assert.equal((await fetch(current.origin + cold)).status, 200);
    assert(
      [...storage.objects.keys()].some((key) =>
        key.startsWith('/postiz/dev/.postiz-next/static/')
      )
    );
  } finally {
    await dev.stop();
  }
  console.log('PASS excluded non-public files and isolated DEV/UAT reads');

  // A second cold tab loaded A before it exited. Withhold only the script
  // that made Details work in the first tab. A cached/preloaded test would pass.
  const script = after.find((row) => row.path.endsWith('.js')).path;
  const stored = '/postiz/uat/.postiz-next/' + script.slice('/_next/'.length);
  assert(storage.objects.delete(stored));
  control.serve(current);
  const missing = control.page.waitForResponse(
    (response) => new URL(response.url()).pathname === script
  );
  const rejected = control.page.waitForEvent('pageerror');
  await control.page.getByRole('button', { name: 'Details' }).click();
  assert.equal((await missing).status(), 404);
  await rejected;
  assert.equal(await control.page.locator('section').count(), 0);
  console.log(
    'PASS negative control, withheld script gives 404 and fails the cold action'
  );

  // A different payload under a published name must not replace the stored
  // object or answer the frontend probe successfully (even with a redirect).
  const collision =
    '/postiz/uat/.postiz-next/' +
    reverse
      .find((row) => row.path.endsWith('.js'))
      .path.slice('/_next/'.length);
  const original = Buffer.from('already published by another client');
  storage.objects.set(collision, original);
  const candidate = await start(tmp, b, storage.env);
  try {
    const status = await fetch(candidate.origin + '/', {
      redirect: 'manual',
    }).then(
      (response) => response.status,
      () => 0
    );
    assert(status === 0 || status >= 500, 'candidate answered probe ' + status);
    assert(storage.objects.get(collision).equals(original));
    console.log('PASS immutable collision prevents frontend readiness', status);
  } finally {
    await candidate.stop();
  }
} finally {
  await browser?.close();
  await old?.stop();
  await current?.stop();
  storage.stop();
  rmSync(tmp, { recursive: true, force: true });
}
