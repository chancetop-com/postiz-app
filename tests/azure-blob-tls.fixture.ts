import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import tls from 'node:tls';
import { randomUUID } from 'node:crypto';

// The project's Node 22 runtime provides these APIs beyond its bundled @types/node.
const { getCACertificates, setDefaultCACertificates } = tls as typeof tls & {
  getCACertificates(type: 'default'): string[];
  setDefaultCACertificates(certificates: string[]): void;
};

export function createLoopbackCertificate() {
  // OpenSSL 4 treats '-keyout -' as a file named '-' in the working tree.
  // Keep each loopback server's disposable key isolated even in parallel tests.
  const dir = mkdtempSync(join(tmpdir(), 'postiz-loopback-'));
  try {
    const keyFile = join(dir, 'server.key');
    const cert = execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-days',
        '1',
        '-subj',
        '/CN=' + randomUUID(),
        '-addext',
        'subjectAltName=IP:127.0.0.1',
        '-keyout',
        keyFile,
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    );
    return { key: readFileSync(keyFile, 'utf8'), cert };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Trust this suite's ephemeral loopback certificate in the real SDK and fetch.
export function createBlobTestTls() {
  const { key, cert } = createLoopbackCertificate();
  const previous = getCACertificates('default');
  setDefaultCACertificates([...previous, cert]);
  return { key, cert, restoreTrust: () => setDefaultCACertificates(previous) };
}
