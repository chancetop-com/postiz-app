// One private MessagePort per fetch. Neither tokens nor message bodies are
// placed in worker URLs, storage, or a cross-tab broadcast channel.
export type InboxRequest = {
  base: string;
  auth: string;
  org: string;
  member: string;
  impersonate: string;
} & (
  | { operation: 'events'; channel: string }
  | { operation: 'changes'; query: string }
);

export async function workerName({
  base,
  auth,
  org,
  member,
  impersonate,
}: InboxRequest) {
  const key = JSON.stringify([base, auth, org, member, impersonate]);
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(key)
  );
  return (
    'dm-v2-' +
    Array.from(new Uint8Array(digest), (b) =>
      b.toString(16).padStart(2, '0')
    ).join('')
  );
}

export type InboxResponse =
  | { type: 'started' | 'ping' | 'offline' | 'fallback' }
  | { type: 'recheck' }
  | { type: 'ready' | 'change'; version: string }
  | {
      type: 'response';
      status: number;
      headers?: [string, string][];
      body?: ArrayBuffer;
    };
