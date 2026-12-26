const messages = {
  pending: [
    'Pending',
    'We are deleting your data. Check this page again later for an update.',
  ],
  completed: [
    'Completed',
    'We have finished processing your data deletion request.',
  ],
  unresolved: [
    'Under review',
    'We could not match your request to an account. Please contact support with your confirmation code.',
  ],
};

function supportLink() {
  if (!process.env.PRIVACY_SUPPORT_URL) return '';
  try {
    const url = new URL(process.env.PRIVACY_SUPPORT_URL);
    if (url.protocol !== 'https:' || url.username || url.password) return '';
    const href = url.href.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    return `<p><a href="${href}" rel="noreferrer">Contact support</a></p>`;
  } catch {
    return '';
  }
}

export function privacyStatusPage(status: keyof typeof messages, code: string) {
  const [title, detail] = messages[status];
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Data deletion request · ${title}</title>
  <style>
    body { margin: 0; color: #192538; background: #f4f6fa; font: 1rem/1.55 system-ui, sans-serif; }
    main { max-width: 30rem; margin: 10vh auto; padding: 2rem; background: white; border-radius: 1rem; }
    h1 { margin: 0; font-size: 1rem; font-weight: 500; color: #52627a; }
    h2 { margin: .5rem 0; font-size: 1.8rem; }
    code { display: block; overflow-wrap: anywhere; user-select: all; }
    a { color: #184fb5; }
  </style>
</head>
<body>
  <main>
    <h1>Data deletion request</h1>
    <h2>${title}</h2>
    <p>${detail}</p>
    <p>Confirmation code<code>${code.replace(/-/g, '')}</code></p>
    ${status === 'unresolved' ? supportLink() : ''}
  </main>
</body>
</html>`;
}
