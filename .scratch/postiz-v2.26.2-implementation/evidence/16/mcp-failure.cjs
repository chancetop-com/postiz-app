const Module = require('node:module');
const load = Module._load;
Module._load = function(request, parent, isMain) {
  const exported = load.call(this, request, parent, isMain);
  if (request.endsWith('/chat/start.mcp') && parent?.filename.endsWith('/backend/src/main.js')) {
    return { ...exported, startMcp: async () => { throw new Error('synthetic local MCP transport failure'); } };
  }
  return exported;
};
const {Server} = require('node:net');
const listen = Server.prototype.listen;
Server.prototype.listen = function(port, ...args) {
  if (String(port) === process.env.PORT && typeof args[0] !== 'string') {
    return listen.call(this, port, '127.0.0.1', ...args);
  }
  return listen.call(this, port, ...args);
};
