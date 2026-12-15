import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { expect, it } from 'vitest';

type Port =
  | string
  | number
  | { target: number; published?: string | number; host_ip?: string };

function binding(port: Port) {
  if (typeof port === 'object') {
    return {
      host: port.host_ip,
      published: port.published,
      target: String(port.target),
    };
  }
  const [target, published, ...address] = String(port)
    .split('/')[0]
    .split(':')
    .reverse();
  return { host: address.join(':'), published, target };
}

it.each([
  {
    file: 'docker-compose.yaml',
    required: [
      'postiz 4007:5000',
      'spotlight 8969:8969',
      'temporal 7233:7233',
      'temporal-ui 8080:8080',
    ],
  },
  {
    file: 'docker-compose.dev.yaml',
    required: [
      'postiz-postgres 5432:5432',
      'postiz-redis 6379:6379',
      'postiz-pg-admin 8085:80',
      'postiz-redisinsight 5540:5540',
      'temporal 7233:7233',
      'temporal-ui 8080:8080',
    ],
  },
])(
  '$file preserves service endpoints and restricts published internal ports to loopback',
  ({ file, required }) => {
    const { services } = parse(readFileSync(file, 'utf8')) as {
      services: Record<string, { ports?: Port[] }>;
    };
    const endpoints: string[] = [];
    for (const [name, service] of Object.entries(services)) {
      for (const port of service.ports ?? []) {
        const { host, published, target } = binding(port);
        const endpoint = `${name} ${published}:${target}`;
        endpoints.push(endpoint);
        if (file === 'docker-compose.yaml' && endpoint === 'postiz 4007:5000')
          continue;
        expect(host, endpoint).toBe('127.0.0.1');
      }
    }
    expect(endpoints).toEqual(expect.arrayContaining(required));
  }
);
