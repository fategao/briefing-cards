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
  ];
  if (today.hour < 20) {
    presets.push({
      label: '今晚 20:00',
      value: `${today.year}-${pad2(today.month)}-${pad2(today.day)}T20:00`,
    });
  } else {
    presets.push({
      label: '1小时后',
      value: `${in60.year}-${pad2(in60.month)}-${pad2(in60.day)}T${pad2(in60.hour)}:${pad2(in60.minute)}`,
    });
  }
  presets.push({
    label: '明早 09:00',
    value: `${tomorrow.year}-${pad2(tomorrow.month)}-${pad2(tomorrow.day)}T09:00`,
  });
  return presets;
}

export function computeSnoozeIso(mode: '1h' | 'tomorrow9', now: Date = new Date()): string {
  const nowMs = now.getTime();
  if (mode === '1h') {
    const p = toShanghaiParts(nowMs + 60 * 60 * 1000);
    return `${p.year}-${pad2(p.month)}-${pad2(p.day)}T${pad2(p.hour)}:${pad2(p.minute)}:00+08:00`;
  }
  const t = toShanghaiParts(nowMs + 24 * 60 * 60 * 1000);
  return `${t.year}-${pad2(t.month)}-${pad2(t.day)}T09:00:00+08:00`;
}

export function getShanghaiTodayYmd(now: Date = new Date()): string {
  const p = toShanghaiParts(now.getTime());
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
}

export function formatRelativeStatusTime(iso?: string | null, now: Date = new Date()): string {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return '';
  const diffMin = Math.floor((now.getTime() - ms) / 60_000);
  if (diffMin < 1) return '刚刚';
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const target = toShanghaiParts(ms);
  const current = toShanghaiParts(now.getTime());
  const hm = `${pad2(target.hour)}:${pad2(target.minute)}`;
  if (target.dayNum === current.dayNum) return `今天 ${hm}`;
  if (target.dayNum === current.dayNum - 1) return `昨天 ${hm}`;
  return `${pad2(target.month)}-${pad2(target.day)}`;
}
