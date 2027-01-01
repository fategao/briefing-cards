import { describe, expect, it } from 'vitest';
import { noteIdToAlarmInt, selectAlarmsForRole } from './nativeAlarms';
import type { MergedNote } from '../types';

function makeNote(overrides: Partial<MergedNote>): MergedNote {
  return {
    id: 'a1b2c3d4',
    title: '买蛋糕',
    body: '记得要生日牌',
    remind_at: '2027-01-01T17:00:00+08:00',
    owner: 'me',
    remind_to: 'me',
    done: false,
    deleted: false,
    created_at: '2026-12-31T10:00:00Z',
    updated_at: '2026-12-31T10:00:00Z',
    pending_sync: false,
    ...overrides,
  };
}

describe('nativeAlarms helpers', () => {
  it('hashes note ids deterministically to positive 31-bit ints', () => {
    const a = noteIdToAlarmInt('a1b2c3d4');
    const b = noteIdToAlarmInt('a1b2c3d4');
    const c = noteIdToAlarmInt('deadbeef');
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).toBeGreaterThan(0);
    expect(a).toBeLessThanOrEqual(2_000_000_000);
  });

  it('selects only future open notes targeted at the active role or both', () => {
    const nowMs = Date.parse('2027-01-01T12:00:00+08:00');
    const notes: MergedNote[] = [
      makeNote({ id: 'me-future', remind_to: 'me', remind_at: '2027-01-01T17:00:00+08:00' }),
      makeNote({ id: 'both-future', remind_to: 'both', remind_at: '2027-01-01T18:00:00+08:00' }),
      makeNote({ id: 'partner-future', remind_to: 'partner', remind_at: '2027-01-01T19:00:00+08:00' }),
      makeNote({ id: 'me-past', remind_to: 'me', remind_at: '2027-01-01T11:00:00+08:00' }),
      makeNote({ id: 'me-done', remind_to: 'me', done: true }),
      makeNote({ id: 'me-deleted', remind_to: 'me', deleted: true }),
      makeNote({ id: 'me-no-time', remind_to: 'me', remind_at: null }),
    ];

    const meAlarms = selectAlarmsForRole(notes, 'me', nowMs);
    expect(meAlarms.map((x) => x.noteId)).toEqual(['me-future', 'both-future']);
    expect(meAlarms[0].title).toBe('【我】买蛋糕');
    expect(meAlarms[0].body).toContain('提醒时间：17:00 · 归属：我');
    expect(meAlarms[0].body).toContain('备注：记得要生日牌');
    expect(meAlarms[1].title).toBe('【共同】买蛋糕');
    expect(selectAlarmsForRole(notes, 'partner', nowMs).map((x) => x.noteId)).toEqual([
      'both-future',
      'partner-future',
    ]);
  });
});
