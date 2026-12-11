const realFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  const markers = {
    'https://connect.facebook.net/en_US/fbevents.js': 'fbq',
    'https://static.ads-twitter.com/uwt.js': 'twq',
    'https://snap.licdn.com/li.lms-analytics/insight.min.js': 'lintrk',
  };
  if (url in markers) {
    if (process.env.PIXEL_CASE === 'failed') return new Response(null, {status:503});
    return new Response('/* offline ' + markers[url] + ' */' + ' '.repeat(10000));
  }
  return realFetch(url, options);
};
