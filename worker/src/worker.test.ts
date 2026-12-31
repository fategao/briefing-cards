import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from './index.mjs';
import { bytesToBase64Url } from './webpush.mjs';

function createMockKv() {
  const store = new Map<string, string>();
  return {
    store,
    async get(key: string, type?: string) {
      const val = store.get(key) ?? null;
      if (val === null) return null;
      return type === 'json' ? JSON.parse(val) : val;
    },
    async put(key: string, val: string) {
      store.set(key, val);
    },
    async delete(key: string) {
      store.delete(key);
    },
    async list({ prefix = '' }: { prefix?: string } = {}) {
      const keys = Array.from(store.keys())
        .filter((k) => k.startsWith(prefix))
        .map((name) => ({ name }));
      return { keys, list_complete: true, cursor: undefined };
    },
  };
}

async function makeEnv() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const vapidJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const subPair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const p256dh = bytesToBase64Url(new Uint8Array(await crypto.subtle.exportKey('raw', subPair.publicKey)));
  const auth = bytesToBase64Url(crypto.getRandomValues(new Uint8Array(16)));
  const kv = createMockKv();
  return {
    env: {
      BRIEFING_PUSH_KV: kv,
      VAPID_PRIVATE_JWK: JSON.stringify(vapidJwk),
      PUSH_AUTH_TOKEN: 'unit-test-token-123456',
    },
    kv,
    subKeys: { p256dh, auth },
  };
}

describe('Cloudflare Worker per-key KV & retry behavior', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('stores subscriptions and reminders under per-key prefixes and targets roles accurately', async () => {
    const { env, kv, subKeys } = await makeEnv();
    const sentEndpoints: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        sentEndpoints.push(String(input));
        return new Response('', { status: 201 });
      }),
    );

    const authHeaders = {
      Authorization: 'Bearer unit-test-token-123456',
      'Content-Type': 'application/json',
    };

    const s1 = await worker.fetch(
      new Request('https://example.workers.dev/subscribe', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ role: 'me', subscription: { endpoint: 'https://push.example/me', keys: subKeys } }),
      }),
      env,
    );
    const s2 = await worker.fetch(
      new Request('https://example.workers.dev/subscribe', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ role: 'partner', subscription: { endpoint: 'https://push.example/ta', keys: subKeys } }),
      }),
      env,
    );
    expect(s1.status).toBe(200);
    expect(s2.status).toBe(200);
    expect(Array.from(kv.store.keys()).filter((k) => k.startsWith('sub:v2:'))).toHaveLength(2);

    const remRes = await worker.fetch(
      new Request('https://example.workers.dev/reminders', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          id: 'note-ta-1',
          title: '帮TA带伞',
          body: '',
          remindAt: new Date(Date.now() - 5_000).toISOString(),
          remindTo: 'partner',
        }),
      }),
      env,
    );
    expect(remRes.status).toBe(200);
    expect(kv.store.has('rem:v2:note-ta-1')).toBe(true);

    await worker.scheduled({}, env);
    expect(sentEndpoints).toEqual(['https://push.example/ta']);
    const stored = await kv.get('rem:v2:note-ta-1', 'json');
    expect(stored.sent).toBe(true);
    expect(stored.attempts).toBe(1);
  });

  it('retries due reminder on next cron tick when push fails transiently, then marks done at max attempts', async () => {
    const { env, kv, subKeys } = await makeEnv();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('boom', { status: 503 })));

    const authHeaders = {
      Authorization: 'Bearer unit-test-token-123456',
      'Content-Type': 'application/json',
    };
    await worker.fetch(
      new Request('https://example.workers.dev/subscribe', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ role: 'me', subscription: { endpoint: 'https://push.example/me', keys: subKeys } }),
      }),
      env,
    );
    await worker.fetch(
      new Request('https://example.workers.dev/reminders', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          id: 'retry-1',
          title: '测试重试',
          body: '',
          remindAt: new Date(Date.now() - 5_000).toISOString(),
          remindTo: 'me',
        }),
      }),
      env,
    );

    await worker.scheduled({}, env);
    expect((await kv.get('rem:v2:retry-1', 'json')).sent).toBe(false);
    expect((await kv.get('rem:v2:retry-1', 'json')).attempts).toBe(1);

    await worker.scheduled({}, env);
    expect((await kv.get('rem:v2:retry-1', 'json')).sent).toBe(false);
    expect((await kv.get('rem:v2:retry-1', 'json')).attempts).toBe(2);

    await worker.scheduled({}, env);
    expect((await kv.get('rem:v2:retry-1', 'json')).sent).toBe(true);
    expect((await kv.get('rem:v2:retry-1', 'json')).attempts).toBe(3);
  });
});
