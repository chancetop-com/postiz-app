const net = require('node:net');
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function(...args) {
  let options = args[0];
  if (Array.isArray(options)) options = options[0];
  const host = typeof options === 'object' ? options.host : args[1];
  if (typeof host === 'string' && !['localhost','127.0.0.1','::1'].includes(host)) {
    throw new Error('offline fixture refused remote address ' + host);
  }
  return connect.apply(this, args);
};
