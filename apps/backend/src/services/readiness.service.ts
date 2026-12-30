import { Injectable } from '@nestjs/common';

// Probe this Pod without forwarding browser headers or following Next's
// login redirect. Keep the three requests within the 10s kubelet budget.
async function probe(url: string) {
  const response = await fetch(url, {
    redirect: 'manual',
    signal: AbortSignal.timeout(8000),
    headers: { connection: 'close' },
  });
  await response.body?.cancel();
  return response.status;
}

@Injectable()
export class ReadinessService {
  async isReady(): Promise<boolean> {
    const workerPort = process.env.ORCHESTRATOR_PORT || 3002;
    try {
      const [frontend, backend, worker] = await Promise.all([
        probe('http://127.0.0.1:5000/'),
        probe('http://127.0.0.1:5000/api/'),
        probe(`http://127.0.0.1:${workerPort}/health/status`),
      ]);
      return (
        [200, 301, 302, 303, 307, 308].includes(frontend) &&
        backend === 200 &&
        worker === 200
      );
    } catch {
      return false;
    }
  }
}
