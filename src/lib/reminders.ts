import type { QuickNote } from '../types';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function toShanghaiParts(ms: number): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  dayNum: number;
} {
  const shanghaiMs = ms + 8 * 60 * 60 * 1000;
  const d = new Date(shanghaiMs);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    dayNum: Math.floor(shanghaiMs / (24 * 60 * 60 * 1000)),
  };
}

export function formatRemindBadge(
  remindIso: string | null,
  now: Date = new Date(),
): { label: string; tone: 'due' | 'today' | 'upcoming' | 'none'; isDue: boolean } {
  if (!remindIso) {
    return { label: '', tone: 'none', isDue: false };
  }
  const targetMs = Date.parse(remindIso);
  if (Number.isNaN(targetMs)) {
    return { label: '', tone: 'none', isDue: false };
  }
  const nowMs = now.getTime();
  const target = toShanghaiParts(targetMs);
  const current = toShanghaiParts(nowMs);
  const hm = `${pad2(target.hour)}:${pad2(target.minute)}`;
  const diffDays = target.dayNum - current.dayNum;
  const isDue = targetMs <= nowMs;

  if (isDue) {
    if (diffDays === 0) return { label: `已到点 ${hm}`, tone: 'due', isDue: true };
    return { label: `已过 ${pad2(target.month)}-${pad2(target.day)} ${hm}`, tone: 'due', isDue: true };
  }
  if (diffDays === 0) {
    return { label: `今天 ${hm}`, tone: 'today', isDue: false };
  }
  if (diffDays === 1) {
    return { label: `明天 ${hm}`, tone: 'today', isDue: false };
  }
  return {
    label: `${pad2(target.month)}-${pad2(target.day)} ${hm}`,
    tone: 'upcoming',
    isDue: false,
  };
}

export function toDateTimeLocalValue(remindIso: string | null): string {
  if (!remindIso) return '';
  const m = remindIso.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
  if (m) return `${m[1]}T${m[2]}`;
  const ms = Date.parse(remindIso);
  if (Number.isNaN(ms)) return '';
  const p = toShanghaiParts(ms);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}T${pad2(p.hour)}:${pad2(p.minute)}`;
}

export function fromDateTimeLocalValue(localVal: string): string | null {
  const trimmed = localVal.trim();
  if (!trimmed) return null;
  const m = trimmed.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
  if (!m) return null;
  return `${m[1]}T${m[2]}:00+08:00`;
}

export function getQuickReminderPresets(now: Date = new Date()): Array<{ label: string; value: string }> {
  const nowMs = now.getTime();
  const in30 = toShanghaiParts(nowMs + 30 * 60 * 1000);
  const in60 = toShanghaiParts(nowMs + 60 * 60 * 1000);
  const today = toShanghaiParts(nowMs);
  const tomorrow = toShanghaiParts(nowMs + 24 * 60 * 60 * 1000);

  const presets: Array<{ label: string; value: string }> = [
    {
      label: '30分钟后',
      value: `${in30.year}-${pad2(in30.month)}-${pad2(in30.day)}T${pad2(in30.hour)}:${pad2(in30.minute)}`,
    },
    {
      label: '1小时后',
      value: `${in60.year}-${pad2(in60.month)}-${pad2(in60.day)}T${pad2(in60.hour)}:${pad2(in60.minute)}`,
    },
  ];
  if (today.hour < 20) {
    presets.push({
      label: '今晚 20:00',
      value: `${today.year}-${pad2(today.month)}-${pad2(today.day)}T20:00`,
    });
  }
  presets.push({
    label: '明早 09:00',
    value: `${tomorrow.year}-${pad2(tomorrow.month)}-${pad2(tomorrow.day)}T09:00`,
  });
  return presets;
}

function escapeIcsText(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

function formatIcsUtc(ms: number): string {
  const d = new Date(ms);
  return (
    `${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}` +
    `T${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}${pad2(d.getUTCSeconds())}Z`
  );
}

export function buildNoteIcs(note: Pick<QuickNote, 'id' | 'title' | 'body' | 'remind_at'>, now: Date = new Date()): string {
  if (!note.remind_at) {
    throw new Error('Cannot build ICS without remind_at');
  }
  const startMs = Date.parse(note.remind_at);
  if (Number.isNaN(startMs)) {
    throw new Error(`Invalid remind_at timestamp: ${note.remind_at}`);
  }
  const endMs = startMs + 15 * 60 * 1000;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//BriefingCards//QuickNotes//CN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:briefing-note-${note.id}@local`,
    `DTSTAMP:${formatIcsUtc(now.getTime())}`,
    `DTSTART:${formatIcsUtc(startMs)}`,
    `DTEND:${formatIcsUtc(endMs)}`,
    `SUMMARY:${escapeIcsText(note.title)}`,
  ];
  if (note.body.trim()) {
    lines.push(`DESCRIPTION:${escapeIcsText(note.body.trim())}`);
  }
  lines.push(
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escapeIcsText(note.title)}`,
    'TRIGGER:PT0M',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  );
  return lines.join('\r\n');
}

export function downloadNoteIcs(note: QuickNote): void {
  const ics = buildNoteIcs(note);
  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `remind-${note.id}.ics`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
