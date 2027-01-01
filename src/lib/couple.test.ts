import { describe, expect, it, vi } from 'vitest';
import {
  CoupleSyncQueue,
  emptyCouplePending,
  isCardDueTodayOrOverdue,
  isNoteDueTodayOrOverdue,
  mergeStatuses,
  mergeWishes,
  sortWishes,
} from './couple';
import { computeSnoozeIso, formatRelativeStatusTime } from './reminders';
import type { CoupleDocument, MergedCard, MergedNote, WishItem } from '../types';

const BASE_WISH: WishItem = {
  id: 'w1',
  title: '周末去看海',
  category: 'go',
  note: '',
  done: false,
  done_at: null,
  deleted: false,
  created_by: 'me',
  created_at: '2027-01-01T08:00:00Z',
  updated_at: '2027-01-01T08:00:00Z',
};

describe('couple helpers', () => {
  it('computes snooze targets in Asia/Shanghai', () => {
    const now = new Date('2027-01-01T10:15:00+08:00');
    expect(computeSnoozeIso('1h', now)).toBe('2027-01-01T11:15:00+08:00');
    expect(computeSnoozeIso('tomorrow9', now)).toBe('2027-01-02T09:00:00+08:00');
  });

  it('formats relative status timestamps', () => {
    const now = new Date('2027-01-01T12:00:00+08:00');
    expect(formatRelativeStatusTime('2027-01-01T11:59:30+08:00', now)).toBe('刚刚');
    expect(formatRelativeStatusTime('2027-01-01T11:45:00+08:00', now)).toBe('15 分钟前');
    expect(formatRelativeStatusTime('2027-01-01T08:30:00+08:00', now)).toBe('今天 08:30');
  });

  it('filters cards and notes due today or overdue in Asia/Shanghai', () => {
    const now = new Date('2027-01-01T12:00:00+08:00');
    const dueCard = { done: false, section: 'required', deadline_iso: '2027-01-01T18:00:00+08:00' } as MergedCard;
    const futureCard = { done: false, section: 'required', deadline_iso: '2027-01-03T18:00:00+08:00' } as MergedCard;
    expect(isCardDueTodayOrOverdue(dueCard, now)).toBe(true);
    expect(isCardDueTodayOrOverdue(futureCard, now)).toBe(false);

    const overdueNote = { done: false, deleted: false, remind_at: '2026-12-31T20:00:00+08:00' } as MergedNote;
    const tomorrowNote = { done: false, deleted: false, remind_at: '2027-01-02T09:00:00+08:00' } as MergedNote;
    expect(isNoteDueTodayOrOverdue(overdueNote, now)).toBe(true);
    expect(isNoteDueTodayOrOverdue(tomorrowNote, now)).toBe(false);
  });

  it('merges and sorts wishes with open first and tombstones hidden', () => {
    const remote: CoupleDocument = {
      schema_version: 1,
      updated_at: '2027-01-01T09:00:00Z',
      statuses: {},
      wishes: [
        BASE_WISH,
        { ...BASE_WISH, id: 'w2', done: true, done_at: '2027-01-01', updated_at: '2027-01-01T09:00:00Z' },
        { ...BASE_WISH, id: 'w3', deleted: true, updated_at: '2027-01-01T09:00:00Z' },
      ],
    };
    const merged = sortWishes(mergeWishes(remote, emptyCouplePending()));
    expect(merged.map((w) => w.id)).toEqual(['w1', 'w2']);
  });
});

describe('CoupleSyncQueue', () => {
  it('uses cached SHA for direct PUT and falls back to GET on 409 merging both statuses and wishes', async () => {
    let remoteDoc: CoupleDocument = {
      schema_version: 1,
      updated_at: '2027-01-01T08:00:00Z',
      statuses: {
        partner: { code: 'eat', label: '吃饭啦', note: '', updated_at: '2027-01-01T08:00:00Z' },
      },
      wishes: [BASE_WISH],
    };
    let putCount = 0;
    const readRemote = vi.fn(async () => ({ data: remoteDoc, sha: 'sha-latest' }));
    const writeRemote = vi.fn(async (doc: CoupleDocument) => {
      putCount += 1;
      if (putCount === 2) {
        const err = new Error('conflict') as Error & { status?: number };
        err.status = 409;
        throw err;
      }
      remoteDoc = doc;
      return `sha-${putCount}`;
    });

    const queue = new CoupleSyncQueue({ debounceMs: 5, readRemote, writeRemote });
    queue.setRemoteSnapshot(remoteDoc, 'sha-init');

    queue.setStatus('me', { code: 'thesis', label: '写毕设', note: '3楼', updated_at: '2027-01-01T10:00:00Z' });
    await queue.flushNow();
    expect(readRemote).toHaveBeenCalledTimes(0);
    expect(writeRemote).toHaveBeenCalledTimes(1);

    queue.upsertWish({ ...BASE_WISH, id: 'w2', title: '吃寿喜锅', updated_at: '2027-01-01T11:00:00Z' });
    await queue.flushNow();
    expect(readRemote).toHaveBeenCalledTimes(1);
    expect(writeRemote).toHaveBeenCalledTimes(3);

    const statuses = mergeStatuses(remoteDoc, queue.getPending());
    expect(statuses.me?.label).toBe('写毕设');
    expect(statuses.partner?.label).toBe('吃饭啦');
    expect(remoteDoc.wishes.map((w) => w.id).sort()).toEqual(['w1', 'w2']);
  });
});
