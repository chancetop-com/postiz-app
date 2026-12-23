import type { InboxHarness } from './direct-message-harness';

export async function buildCommentFixture() {
  const { build } = await import('esbuild');
  const { default: postcss } = await import('postcss');
  const { default: tailwind } = await import('tailwindcss');
  const { default: config } = await import(
    '../apps/frontend/tailwind.config.cjs'
  );
  const bundle = await build({
    entryPoints: ['tests/social-comment-browser.fixture.tsx'],
    bundle: true,
    write: false,
    tsconfig: 'apps/frontend/tsconfig.json',
    jsx: 'automatic',
    alias: { 'react-use-cookie': 'react-use-cookie/index.js' },
    define: {
      'process.env.NODE_ENV': '"production"',
      'process.env': JSON.stringify({
        META_COMMENTS_ENABLED: process.env.META_COMMENTS_ENABLED,
        TIKTOK_COMMENTS_ENABLED: process.env.TIKTOK_COMMENTS_ENABLED,
        TIKTOK_MENTIONS_ENABLED: process.env.TIKTOK_MENTIONS_ENABLED,
        COMMENT_INBOX_ALERTS_ENABLED: process.env.COMMENT_INBOX_ALERTS_ENABLED,
      }),
    },
    loader: { '.css': 'empty' },
  });
  const { css } = await postcss([
    tailwind({
      ...config,
      content: [
        'tests/social-comment-browser.fixture.tsx',
        'apps/frontend/src/components/social-comments/*.tsx',
        'apps/frontend/src/components/direct-messages/*.tsx',
        'libraries/react-shared-libraries/src/form/button.tsx',
        'libraries/react-shared-libraries/src/form/select.tsx',
        'apps/frontend/src/components/notifications/*.tsx',
        'apps/frontend/src/components/ui/{channels,segmented.control,media.viewer}.tsx',
        'apps/frontend/src/components/collaboration/paginated.list.tsx',
      ],
    }),
  ]).process('@tailwind base; @tailwind utilities;', { from: undefined });
  return { bundle, css };
}

export async function openComments(
  inbox: InboxHarness,
  shop: { headers: { auth: string; showorg: string } },
  language = 'en',
  path = '/'
) {
  const { chromium } = await import('playwright');
  const { bundle, css } = await buildCommentFixture();
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH,
  });
  const page = await browser.newPage({
    viewport: { width: 1280, height: 760 },
  });
  page.setDefaultTimeout(4000);
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== inbox.base) return route.abort();
    if (url.pathname === '/' || url.pathname === '/social-comments')
      return route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><div id="root" style="height:100dvh;display:flex"></div>',
      });
    return route.continue();
  });
  await page.goto(inbox.base + path);
  await page.evaluate(
    ({ headers, language }) => {
      sessionStorage.setItem('auth', headers.auth);
      sessionStorage.setItem('showorg', headers.showorg);
      sessionStorage.setItem('language', language);
    },
    { headers: shop.headers, language }
  );
  await page.addStyleTag({ content: css });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  return { browser, page };
}
