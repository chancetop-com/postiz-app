import https from 'node:https';
import { connect, type AddressInfo, type Socket } from 'node:net';
import type { Server } from 'node:http';
import { vi } from 'vitest';

// Replace the TLS socket only. Node still serializes the real outbound HTTP
// request, including Host, method, path and body. No DNS or certificate files.
export const localAuthService = (server: Server) => {
  const attempts: { host: string; port: number; verify: boolean }[] = [];
  let failure: Error | undefined;
  const port = (server.address() as AddressInfo).port;
  const agent = https.Agent.prototype as unknown as {
    createConnection(options: https.RequestOptions): Socket;
  };
  const socket = vi
    .spyOn(agent, 'createConnection')
    .mockImplementation((options) => {
      attempts.push({
        host: String(options.host),
        port: Number(options.port),
        verify: options.rejectUnauthorized !== false,
      });
      if (failure) throw failure;
      return connect(port, '127.0.0.1');
    });
  return {
    attempts,
    failTls: (error: Error) => {
      failure = error;
    },
    restore: () => socket.mockRestore(),
  };
};
