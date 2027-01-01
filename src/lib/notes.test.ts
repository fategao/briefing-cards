import { describe, expect, it, vi } from 'vitest';
import {
  getOtherRoleLabel,
  mergeNotes,
  NoteSyncQueue,
  resolveDefaultRemindTarget,
  resolveNoteBadgeRole,
  sortQuickNotes,
} from './notes';
import { formatRemindBadge, fromDateTimeLocalValue, toDateTimeLocalValue } from './reminders';
import type { NotesDocument, QuickNote } from '../types';

const BASE_NOTE: QuickNote = {
  id: 'a1b2c3d4',
  title: '今晚提交材料',
  body: '附扫描件\n发助教邮箱',
  remind_at: '2026-12-30T20:00:00+08:00',
  done: false,
  deleted: false,
  created_at: '2026-12-30T10:00:00Z',
  updated_at: '2026-12-30T10:00:00Z',
};

describe('mergeNotes & sortQuickNotes', () => {
  it('merges remote and pending notes by LWW updated_at and hides tombstones', () => {
    const remote: NotesDocument = {
      schema_version: 1,
      updated_at: '2026-12-30T10:00:00Z',
      notes: [
        BASE_NOTE,
        {
          ...BASE_NOTE,
          id: 'dead0001',
          title: '待删项',
          updated_at: '2026-12-30T09:00:00Z',
        },
      ],
    };
    const pending: Record<string, QuickNote> = {
      a1b2c3d4: { ...BASE_NOTE, title: '今晚 8 点交材料（改）', updated_at: '2026-12-30T11:00:00Z' },
      dead0001: { ...BASE_NOTE, id: 'dead0001', deleted: true, updated_at: '2026-12-30T11:00:00Z' },
      new00002: {
        ...BASE_NOTE,
        id: 'new00002',
        title: '无提醒随记',
        remind_at: null,
        updated_at: '2026-12-30T11:05:00Z',
      },
    };
    const merged = sortQuickNotes(mergeNotes(remote, pending));
    expect(merged.map((n) => n.id)).toEqual(['a1b2c3d4', 'new00002']);
    expect(merged[0].title).toBe('今晚 8 点交材料（改）');
    expect(merged[0].pending_sync).toBe(true);
  });

  it('NoteSyncQueue retries on 409 conflict and merges with latest remote', async () => {
    let remoteDoc: NotesDocument = {
      schema_version: 1,
      updated_at: '2026-12-30T10:00:00Z',
      notes: [BASE_NOTE],
    };
    let attempts = 0;
    const readRemote = vi.fn(async () => ({ data: remoteDoc, sha: `sha-${attempts}` }));
    const writeRemote = vi.fn(async (doc: NotesDocument) => {
      attempts += 1;
      if (attempts === 1) {
        const err = new Error('conflict') as Error & { status?: number };
        err.status = 409;
        throw err;
      }
      remoteDoc = doc;
      return 'sha-final';
    });

    const queue = new NoteSyncQueue({ debounceMs: 5, readRemote, writeRemote });
    queue.upsert({
      ...BASE_NOTE,
      id: 'beef1234',
      title: '顺手买电池',
      remind_at: null,
      updated_at: '2026-12-30T12:00:00Z',
    });
    await queue.flushNow();

    expect(writeRemote).toHaveBeenCalledTimes(2);
    expect(Object.keys(queue.getPending())).toHaveLength(0);
    expect(remoteDoc.notes.map((n) => n.id).sort()).toEqual(['a1b2c3d4', 'beef1234']);
  });

  it('NoteSyncQueue skips extra GET when cached snapshot SHA is fresh and falls back on 409', async () => {
    const initialDoc: NotesDocument = {
      schema_version: 1,
      updated_at: '2026-12-30T10:00:00Z',
      notes: [BASE_NOTE],
    };
    let latestDoc: NotesDocument = {
      schema_version: 1,
      updated_at: '2026-12-30T10:05:00Z',
      notes: [BASE_NOTE, { ...BASE_NOTE, id: 'remote99', title: '对方新增' }],
    };
    let putCount = 0;
    const readRemote = vi.fn(async () => ({ data: latestDoc, sha: 'sha-fresh-2' }));
    const writeRemote = vi.fn(async (doc: NotesDocument, sha: string | null) => {
      putCount += 1;
      if (putCount === 2) {
        const err = new Error('conflict') as Error & { status?: number };
        err.status = 409;
        throw err;
      }
      latestDoc = doc;
      return `sha-after-${putCount}-${sha ?? 'none'}`;
    });

    const queue = new NoteSyncQueue({ debounceMs: 5, readRemote, writeRemote });
    queue.setRemoteSnapshot(initialDoc, 'sha-cached-1');

    // First write uses cached SHA with zero GET requests
    queue.upsert({ ...BASE_NOTE, id: 'fast0001', title: '秒传随记', remind_at: null, updated_at: '2026-12-30T11:00:00Z' });
    await queue.flushNow();
    expect(readRemote).toHaveBeenCalledTimes(0);
    expect(writeRemote).toHaveBeenCalledTimes(1);

    // Second write hits 409 and falls back to GET -> merge -> PUT
    queue.upsert({ ...BASE_NOTE, id: 'fast0002', title: '冲突重试', remind_at: null, updated_at: '2026-12-30T11:01:00Z' });
    await queue.flushNow();
    expect(readRemote).toHaveBeenCalledTimes(1);
    expect(writeRemote).toHaveBeenCalledTimes(3);
    expect(latestDoc.notes.map((n) => n.id)).toContain('fast0002');
  });
});

describe('reminders formatting', () => {
  it('formats due, today, and upcoming reminder badges in Asia/Shanghai', () => {
    const now = new Date('2026-12-30T12:00:00+08:00');
    expect(formatRemindBadge('2026-12-30T11:30:00+08:00', now)).toEqual({
      label: '已到点 11:30',
      tone: 'due',
      isDue: true,
    });
    expect(formatRemindBadge('2026-12-30T20:00:00+08:00', now)).toEqual({
      label: '今天 20:00',
      tone: 'today',
      isDue: false,
    });
    expect(formatRemindBadge('2027-01-02T09:30:00+08:00', now)).toEqual({
      label: '01-02 09:30',
      tone: 'upcoming',
      isDue: false,
    });
  });

  it('converts datetime-local values cleanly', () => {
    expect(fromDateTimeLocalValue('2026-12-30T20:15')).toBe('2026-12-30T20:15:00+08:00');
    expect(toDateTimeLocalValue('2026-12-30T20:15:00+08:00')).toBe('2026-12-30T20:15');
    expect(fromDateTimeLocalValue('')).toBeNull();
  });

  it('resolves note badge role consistently with or without reminder time', () => {
    expect(resolveNoteBadgeRole({ owner: 'me', remind_at: null, remind_to: 'partner' })).toBe('partner');
    expect(resolveNoteBadgeRole({ owner: 'partner', remind_at: null, remind_to: 'both' })).toBe('both');
    expect(resolveNoteBadgeRole({ owner: 'me', remind_at: '2026-12-30T20:00:00+08:00', remind_to: 'partner' })).toBe('partner');
    expect(resolveNoteBadgeRole({ owner: 'partner', remind_at: null })).toBe('partner');
    expect(resolveNoteBadgeRole({ remind_at: null })).toBe('me');
  });

  it('maps bidirectional partner labels and default target from active filter', () => {
    expect(getOtherRoleLabel('me')).toBe('小姜');
    expect(getOtherRoleLabel('partner')).toBe('小高');

    expect(resolveDefaultRemindTarget('me', 'self')).toBe('me');
    expect(resolveDefaultRemindTarget('me', 'other')).toBe('partner');
    expect(resolveDefaultRemindTarget('me', 'all')).toBe('me');

    expect(resolveDefaultRemindTarget('partner', 'self')).toBe('partner');
    expect(resolveDefaultRemindTarget('partner', 'other')).toBe('me');
    expect(resolveDefaultRemindTarget('partner', 'all')).toBe('partner');
  });

  it('preserves owner and remind_to across mergeNotes toggle/undo updates', () => {
    const partnerNote: QuickNote = {
      ...BASE_NOTE,
      id: 'c0ffee01',
      owner: 'partner',
      remind_to: 'both',
      done: false,
    };
    const merged = mergeNotes({ schema_version: 1, updated_at: partnerNote.updated_at, notes: [partnerNote] }, {});
    const { pending_sync: _ignored, ...snapshot } = merged[0];
    const toggled: QuickNote = { ...snapshot, done: true, updated_at: '2026-12-30T11:00:00Z' };
    const after = mergeNotes({ schema_version: 1, updated_at: partnerNote.updated_at, notes: [partnerNote] }, { [toggled.id]: toggled });
    expect(after[0].done).toBe(true);
    expect(after[0].owner).toBe('partner');
    expect(after[0].remind_to).toBe('both');
  });
});
