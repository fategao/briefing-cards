import { describe, expect, it, vi } from 'vitest';
import { mergeNotes, NoteSyncQueue, sortQuickNotes } from './notes';
import { buildNoteIcs, formatRemindBadge, fromDateTimeLocalValue, toDateTimeLocalValue } from './reminders';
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
});

describe('reminders & ICS builder', () => {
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

  it('builds valid RFC 5545 ICS with UTC DTSTART and VALARM', () => {
    const ics = buildNoteIcs(BASE_NOTE, new Date('2026-12-30T10:00:00Z'));
    expect(ics).toContain('BEGIN:VCALENDAR\r\n');
    expect(ics).toContain('UID:briefing-note-a1b2c3d4@local\r\n');
    // 2026-12-30 20:00 +08:00 == 12:00Z
    expect(ics).toContain('DTSTART:20261230T120000Z\r\n');
    expect(ics).toContain('DTEND:20261230T121500Z\r\n');
    expect(ics).toContain('SUMMARY:今晚提交材料\r\n');
    expect(ics).toContain('DESCRIPTION:附扫描件\\n发助教邮箱\r\n');
    expect(ics).toContain('TRIGGER:PT0M\r\n');
  });
});
