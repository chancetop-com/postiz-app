// Guard the compiler and servers even when the machine has network access.
const { Socket } = require('node:net');
const connect = Socket.prototype.connect;
Socket.prototype.connect = function (...args) {
  const target = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = typeof target === 'number' ? args[1] : target.host;
  if (!target.path && !['localhost', '127.0.0.1', '::1'].includes(host)) {
    throw Error('Only loopback is allowed');
  }
  return connect.apply(this, args);
};

// Route only the synthetic Blob account to a disposable server. Keep the
// Azure SDK's real requests and error handling, without forwarding credentials.
if (process.env.TEST_BLOB_PORT) {
  require('node:https').request = (options, callback) => {
    if (options.hostname !== 'fixture.blob.core.windows.net')
      throw Error('Unexpected endpoint');
    const headers = {};
    for (const [key, value] of Object.entries(options.headers)) {
      if (['if-none-match', 'range', 'x-ms-range'].includes(key.toLowerCase()))
        headers[key] = value;
    }
    return require('node:http').request(
      {
        hostname: '127.0.0.1',
        port: process.env.TEST_BLOB_PORT,
        method: options.method,
        path: options.path,
        headers,
      },
      callback
    );
  };
}
