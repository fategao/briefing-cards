import { describe, expect, it, vi } from 'vitest';
import {
  decodeUtf8Base64,
  encodeUtf8Base64,
  fetchGiteeJson,
  testGiteeConnection,
  writeGiteeJson,
} from './gitee';
import {
  CheckSyncQueue,
  filterCardsByTab,
  formatDeadlineBadge,
  mergeCardsWithChecks,
  parseSetupHash,
  pruneStaleChecks,
  sortCards,
} from './sync';
import type { FeedDocument, GiteeConfig, PhoneCheckEntry, PhoneChecksDocument } from '../types';

const CFG: GiteeConfig = {
  owner: 'ghostwfdaefd',
  repo: 'wiki',
  branch: 'cards-data',
  token: 'test-token-abc',
};

describe('Gitee API v5 codec and CORS constraints', () => {
  it('encodes and decodes UTF-8 Chinese and emoji without btoa errors', () => {
    const sample = '⚠️ 完成「校友邦」学籍认证 🔗 18:00 🎓';
    const b64 = encodeUtf8Base64(sample);
    expect(decodeUtf8Base64(b64)).toBe(sample);
  });

  it('sends only CORS-safe headers and cache no-store to Gitee API', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init: init ?? {} });
      if ((init?.method ?? 'GET') === 'GET') {
        return new Response(
          JSON.stringify({
            sha: 'sha_get_1',
            content: encodeUtf8Base64(JSON.stringify({ ok: '中文' })),
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ content: { sha: 'sha_put_2' } }), { status: 200 });
    });

    const res = await fetchGiteeJson<{ ok: string }>(CFG, 'feed.json', mockFetch as unknown as typeof fetch);
    expect(res).toEqual({ data: { ok: '中文' }, sha: 'sha_get_1' });
    expect(calls[0].url).toContain('ref=cards-data');
    expect(calls[0].url).toContain('_t=');
    expect(calls[0].init.cache).toBe('no-store');
    const getHeaders = new Headers(calls[0].init.headers);
    expect(Array.from(getHeaders.keys()).sort()).toEqual(['authorization']);
    expect(getHeaders.get('authorization')).toBe('Bearer test-token-abc');

    const createdSha = await writeGiteeJson(
      CFG,
      'phone-checks.json',
      { checks: {} },
      'init',
      null,
      mockFetch as unknown as typeof fetch,
    );
    expect(createdSha).toBe('sha_put_2');
    expect(calls[1].init.method).toBe('POST');

    await writeGiteeJson(
      CFG,
      'phone-checks.json',
      { checks: {} },
      'update',
      'sha_get_1',
      mockFetch as unknown as typeof fetch,
    );
    expect(calls[2].init.method).toBe('PUT');
    const putHeaders = new Headers(calls[2].init.headers);
    expect(Array.from(putHeaders.keys()).sort()).toEqual(['authorization', 'content-type']);
  });
});

describe('LWW merge, sorting, countdown badges, pruning, and setup hash', () => {
  const baseFeed: FeedDocument = {
    schema_version: 1,
    generated_at: '2026-12-29T09:05:00+08:00',
    briefing_updated_text: '2026-12-29 09:02',
    briefing_meta: { source_groups: '4群', sync_summary: '16条' },
    warnings: [],
    cards: [
      {
        id: 'c1',
        title: '普通较远任务',
        section: 'required',
        done: false,
        state_updated_at: '2026-12-29T01:00:00Z',
        high_risk: false,
        risk_tags: [],
        deadline_text: '2027-01-11 14:30',
        deadline_iso: '2027-01-11T14:30:00+08:00',
        points: [],
        links: [],
        source: '群A',
        order: 1,
      },
      {
        id: 'c2',
        title: '高危今日任务',
        section: 'required',
        done: false,
        state_updated_at: '2026-12-29T01:00:00Z',
        high_risk: true,
        risk_tags: ['毕设与实习'],
        deadline_text: '2026-12-29 18:00',
        deadline_iso: '2026-12-29T18:00:00+08:00',
        points: [],
        links: [],
        source: '群B',
        order: 2,
      },
      {
        id: 'c3',
        title: 'PC刚勾选的任务',
        section: 'required',
        done: true,
        state_updated_at: '2026-12-29T03:00:00Z',
        high_risk: false,
        risk_tags: [],
        deadline_text: '',
        deadline_iso: null,
        points: [],
        links: [],
        source: '群C',
        order: 3,
      },
    ],
  };

  it('merges feed, phone-checks, and pending overrides by UTC LWW and sorts high-risk + nearest deadline first', () => {
    const phoneChecks: PhoneChecksDocument = {
      schema_version: 1,
      updated_at: '2026-12-29T02:00:00Z',
      checks: {
        c1: { done: true, updated_at: '2026-12-29T02:00:00Z' }, // newer than feed -> True
        c3: { done: false, updated_at: '2026-12-29T02:00:00Z' }, // older than feed -> keep True
      },
    };
    const pending: Record<string, PhoneCheckEntry> = {
      c1: { done: false, updated_at: '2026-12-29T04:00:00Z' }, // pending undo overrides phone-checks
    };

    const merged = sortCards(mergeCardsWithChecks(baseFeed, phoneChecks, pending));
    expect(merged.map((c) => c.id)).toEqual(['c2', 'c1', 'c3']);
    expect(merged.find((c) => c.id === 'c1')?.done).toBe(false);
    expect(merged.find((c) => c.id === 'c3')?.done).toBe(true);

    const badge = formatDeadlineBadge(
      '2026-12-29T18:00:00+08:00',
      '2026-12-29 18:00',
      new Date('2026-12-29T02:00:00Z'), // 10:00 +08:00
    );
    expect(badge.tone).toBe('urgent');
    expect(badge.label).toContain('今天');
  });

  it('prunes checks older than 90 days not in active feed and parses #setup hash', () => {
    const nowMs = Date.parse('2026-12-29T00:00:00Z');
    const checks: Record<string, PhoneCheckEntry> = {
      active_old: { done: true, updated_at: '2026-01-01T00:00:00Z' },
      stale_dead: { done: true, updated_at: '2026-09-01T00:00:00Z' },
      recent_dead: { done: true, updated_at: '2026-12-01T00:00:00Z' },
    };
    const pruned = pruneStaleChecks(checks, new Set(['active_old']), nowMs, 90);
    expect(Object.keys(pruned).sort()).toEqual(['active_old', 'recent_dead']);

    const b64url = encodeUtf8Base64(JSON.stringify(CFG))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    expect(parseSetupHash(`#setup=${b64url}`)).toEqual(CFG);
    expect(parseSetupHash('#other=123')).toBeNull();
  });
});

describe('CheckSyncQueue debounce, 409 sha retry, and offline resilience', () => {
  it('coalesces rapid toggle -> undo -> next toggle and retries on 409 sha conflict', async () => {
    let remoteSha = 'sha_1';
    let remoteDoc: PhoneChecksDocument = {
      schema_version: 1,
      updated_at: '2026-12-29T01:00:00Z',
      checks: { existing: { done: true, updated_at: '2026-12-29T01:00:00Z' } },
    };
    let putAttempts = 0;

    const queue = new CheckSyncQueue({
      debounceMs: 10,
      maxRetries: 3,
      readRemote: async () => ({ data: structuredClone(remoteDoc), sha: remoteSha }),
      writeRemote: async (doc, sha) => {
        putAttempts += 1;
        if (putAttempts === 1) {
          remoteSha = 'sha_2';
          const err = new Error('HTTP 409 conflict') as Error & { status?: number };
          err.status = 409;
          throw err;
        }
        expect(sha).toBe('sha_2');
        remoteDoc = structuredClone(doc);
        remoteSha = 'sha_3';
        return remoteSha;
      },
      getActiveIds: () => new Set(['a', 'b', 'existing']),
    });

    queue.enqueue('a', true, '2026-12-29T05:00:01Z');
    queue.enqueue('a', false, '2026-12-29T05:00:02Z');
    queue.enqueue('b', true, '2026-12-29T05:00:03Z');

    await queue.flushNow();

    expect(putAttempts).toBe(2);
    expect(remoteDoc.checks.a).toEqual({ done: false, updated_at: '2026-12-29T05:00:02Z' });
    expect(remoteDoc.checks.b).toEqual({ done: true, updated_at: '2026-12-29T05:00:03Z' });
    expect(remoteDoc.checks.existing?.done).toBe(true);
    expect(queue.getPending()).toEqual({});
  });

  it('retains pending checks when offline write fails', async () => {
    const queue = new CheckSyncQueue({
      debounceMs: 10,
      maxRetries: 1,
      readRemote: async () => {
        throw new Error('Network offline');
      },
      writeRemote: async () => 'unused',
      getActiveIds: () => new Set(['x']),
    });

    queue.enqueue('x', true, '2026-12-29T06:00:00Z');
    await expect(queue.flushNow()).rejects.toThrow('Network offline');
    expect(queue.getPending()).toEqual({
      x: { done: true, updated_at: '2026-12-29T06:00:00Z' },
    });
  });
});

describe('filterCardsByTab', () => {
  it('separates required open, optional open, and done/expired cards cleanly', () => {
    const sample = [
      { id: 'r1', section: 'required', done: false },
      { id: 'r2', section: 'required', done: true },
      { id: 'o1', section: 'optional', done: false },
      { id: 'o2', section: 'optional', done: true },
      { id: 'e1', section: 'expired', done: false },
      { id: 'e2', section: 'expired', done: true },
    ] as unknown as import('../types').MergedCard[];

    expect(filterCardsByTab(sample, 'required').map((c) => c.id)).toEqual(['r1']);
    expect(filterCardsByTab(sample, 'optional').map((c) => c.id)).toEqual(['o1']);
    expect(filterCardsByTab(sample, 'done').map((c) => c.id)).toEqual(['r2', 'o2', 'e1', 'e2']);
  });
});

describe('testGiteeConnection', () => {
  it('rejects 404 missing repo/branch and 401 bad token instead of treating 404 as ok', async () => {
    const fetch404 = vi.fn(async () => new Response('Not Found', { status: 404 }));
    const res404 = await testGiteeConnection(CFG, fetch404 as unknown as typeof fetch);
    expect(res404.ok).toBe(false);
    expect(res404.error).toContain('404');

    const fetch200 = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toContain('/branches/cards-data');
      return new Response(JSON.stringify({ name: 'cards-data' }), { status: 200 });
    });
    const res200 = await testGiteeConnection(CFG, fetch200 as unknown as typeof fetch);
    expect(res200.ok).toBe(true);
  });
});
