import { useMemo, useState } from 'react';
import { getQuickReminderPresets } from '../lib/reminders';

interface DateTimePickerProps {
  value: string; // "YYYY-MM-DDTHH:MM" or ""
  onChange: (next: string) => void;
}

const WEEKDAYS_ZH = ['日', '一', '二', '三', '四', '五', '六'];
const QUICK_TIMES = ['08:30', '09:00', '12:00', '14:00', '18:00', '20:00', '21:30', '22:00'];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function getShanghaiNowParts(): { year: number; month: number; day: number; hour: number; minute: number } {
  const shanghaiMs = Date.now() + 8 * 60 * 60 * 1000;
  const d = new Date(shanghaiMs);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
  };
}

function formatYmd(year: number, month: number, day: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function parseValue(val: string): { date: string; hour: number; minute: number } | null {
  const m = val.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/);
  if (!m) return null;
  return { date: m[1], hour: Number(m[2]), minute: Number(m[3]) };
}

function addDaysYmd(baseYear: number, baseMonth: number, baseDay: number, delta: number) {
  const utc = Date.UTC(baseYear, baseMonth - 1, baseDay + delta);
  const d = new Date(utc);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    weekday: d.getUTCDay(),
    ymd: formatYmd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()),
  };
}

function buildCalendarCells(year: number, month: number): Array<{ day: number | null; ymd: string }> {
  const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay(); // 0=Sun..6=Sat
  const offset = (firstDow + 6) % 7; // Monday-first
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells: Array<{ day: number | null; ymd: string }> = [];
  for (let i = 0; i < offset; i += 1) {
    cells.push({ day: null, ymd: `pad-start-${i}` });
  }
  for (let d = 1; d <= daysInMonth; d += 1) {
    cells.push({ day: d, ymd: formatYmd(year, month, d) });
  }
  return cells;
}

export function DateTimePicker({ value, onChange }: DateTimePickerProps) {
  const now = useMemo(() => getShanghaiNowParts(), []);
  const todayYmd = formatYmd(now.year, now.month, now.day);
  const presets = useMemo(() => getQuickReminderPresets(), []);

  const parsed = parseValue(value);
  const [showCalendar, setShowCalendar] = useState(false);
  const [calYear, setCalYear] = useState(() => (parsed ? Number(parsed.date.slice(0, 4)) : now.year));
  const [calMonth, setCalMonth] = useState(() => (parsed ? Number(parsed.date.slice(5, 7)) : now.month));

  const sevenDays = useMemo(
    () =>
      Array.from({ length: 7 }, (_, i) => {
        const info = addDaysYmd(now.year, now.month, now.day, i);
        const topLabel = i === 0 ? '今天' : i === 1 ? '明天' : i === 2 ? '后天' : `周${WEEKDAYS_ZH[info.weekday]}`;
        return { ...info, topLabel };
      }),
    [now.day, now.month, now.year],
  );

  const calendarCells = useMemo(() => buildCalendarCells(calYear, calMonth), [calYear, calMonth]);

  const ensureDateTime = (nextDate?: string, nextHour?: number, nextMinute?: number) => {
    const baseDate = nextDate ?? parsed?.date ?? todayYmd;
    const baseHour = nextHour ?? parsed?.hour ?? ((now.hour + 1) % 24);
    const baseMinute = nextMinute ?? parsed?.minute ?? 0;
    const h = ((baseHour % 24) + 24) % 24;
    const m = ((baseMinute % 60) + 60) % 60;
    onChange(`${baseDate}T${pad2(h)}:${pad2(m)}`);
  };

  const stepHour = (delta: number) => {
    const curH = parsed ? parsed.hour : (now.hour + 1) % 24;
    const curM = parsed ? parsed.minute : 0;
    ensureDateTime(parsed?.date ?? todayYmd, curH + delta, curM);
  };

  const stepMinute = (delta: number) => {
    const curH = parsed ? parsed.hour : now.hour;
    const curM = parsed ? parsed.minute : now.minute;
    const total = curH * 60 + curM + delta;
    const wrapped = ((total % (24 * 60)) + 24 * 60) % (24 * 60);
    ensureDateTime(parsed?.date ?? todayYmd, Math.floor(wrapped / 60), wrapped % 60);
  };

  const selectQuickTime = (hm: string) => {
    const [hStr, mStr] = hm.split(':');
    ensureDateTime(parsed?.date ?? todayYmd, Number(hStr), Number(mStr));
  };

  const shiftMonth = (delta: number) => {
    const next = new Date(Date.UTC(calYear, calMonth - 1 + delta, 1));
    setCalYear(next.getUTCFullYear());
    setCalMonth(next.getUTCMonth() + 1);
  };

  const activeDate = parsed?.date ?? '';
  const activeHm = parsed ? `${pad2(parsed.hour)}:${pad2(parsed.minute)}` : '';

  const summaryText = useMemo(() => {
    if (!parsed) return '未设置提醒';
    const match = sevenDays.find((d) => d.ymd === parsed.date);
    const dayPrefix = match ? match.topLabel : `${parsed.date.slice(5)}`;
    return `${dayPrefix} ${pad2(parsed.hour)}:${pad2(parsed.minute)}`;
  }, [parsed, sevenDays]);

  return (
    <div className="dtp-card" role="group" aria-label="提醒日期与时间选择">
      <div className="dtp-head">
        <span className={`dtp-summary ${parsed ? 'is-set' : ''}`}>{summaryText}</span>
        {parsed && (
          <button type="button" className="dtp-clear-btn" onClick={() => onChange('')}>
            清除
          </button>
        )}
      </div>

      {/* Quick Presets */}
      <div className="preset-row">
        {presets.map((p) => (
          <button
            key={p.label}
            type="button"
            className={`preset-chip ${value === p.value ? 'is-selected' : ''}`}
            onClick={() => onChange(p.value)}
          >
            {p.label}
          </button>
        ))}
      </div>

      {/* 7-Day Date Strip */}
      <div className="dtp-section-head">
        <span className="dtp-section-label">日期</span>
        <button
          type="button"
          className="dtp-cal-toggle"
          onClick={() => setShowCalendar((s) => !s)}
          aria-expanded={showCalendar}
        >
          {showCalendar ? '收起月历' : '选其他日期'}
        </button>
      </div>

      <div className="dtp-day-strip" role="listbox" aria-label="近7天日期">
        {sevenDays.map((d) => {
          const selected = activeDate === d.ymd;
          return (
            <button
              key={d.ymd}
              type="button"
              role="option"
              aria-selected={selected}
              className={`dtp-day-tile ${selected ? 'is-selected' : ''}`}
              onClick={() => ensureDateTime(d.ymd)}
            >
              <span className="dtp-day-top">{d.topLabel}</span>
              <span className="dtp-day-num">{pad2(d.day)}</span>
            </button>
          );
        })}
      </div>

      {showCalendar && (
        <div className="dtp-calendar">
          <div className="dtp-cal-nav">
            <button type="button" className="dtp-cal-arrow" onClick={() => shiftMonth(-1)} aria-label="上个月">
              ‹
            </button>
            <span className="dtp-cal-month">
              {calYear} 年 {pad2(calMonth)} 月
            </span>
            <button type="button" className="dtp-cal-arrow" onClick={() => shiftMonth(1)} aria-label="下个月">
              ›
            </button>
          </div>
          <div className="dtp-cal-weekdays">
            {['一', '二', '三', '四', '五', '六', '日'].map((w) => (
              <span key={w}>{w}</span>
            ))}
          </div>
          <div className="dtp-cal-grid">
            {calendarCells.map((cell) => {
              if (cell.day === null) {
                return <span key={cell.ymd} className="dtp-cal-empty" />;
              }
              const isSelected = activeDate === cell.ymd;
              const isToday = cell.ymd === todayYmd;
              const isPast = cell.ymd < todayYmd;
              return (
                <button
                  key={cell.ymd}
                  type="button"
                  className={`dtp-cal-cell ${isSelected ? 'is-selected' : ''} ${isToday ? 'is-today' : ''} ${isPast ? 'is-past' : ''}`}
                  onClick={() => {
                    ensureDateTime(cell.ymd);
                    setShowCalendar(false);
                  }}
                >
                  {cell.day}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Time Stepper + Quick Time Grid */}
      <div className="dtp-section-head">
        <span className="dtp-section-label">时间</span>
      </div>

      <div className="dtp-stepper-row">
        <div className="dtp-stepper">
          <button type="button" className="dtp-step-btn" onClick={() => stepHour(-1)} aria-label="减少一小时">
            −
          </button>
          <span className="dtp-step-val" aria-label="小时">
            {parsed ? pad2(parsed.hour) : '--'}
          </span>
          <button type="button" className="dtp-step-btn" onClick={() => stepHour(1)} aria-label="增加一小时">
            +
          </button>
        </div>

        <span className="dtp-colon" aria-hidden="true">
          :
        </span>

        <div className="dtp-stepper">
          <button type="button" className="dtp-step-btn" onClick={() => stepMinute(-1)} aria-label="减少一分钟">
            −
          </button>
          <span className="dtp-step-val" aria-label="分钟">
            {parsed ? pad2(parsed.minute) : '--'}
          </span>
          <button type="button" className="dtp-step-btn" onClick={() => stepMinute(1)} aria-label="增加一分钟">
            +
          </button>
        </div>
      </div>

      <div className="dtp-time-grid">
        {QUICK_TIMES.map((hm) => (
          <button
            key={hm}
            type="button"
            className={`dtp-time-chip ${activeHm === hm ? 'is-selected' : ''}`}
            onClick={() => selectQuickTime(hm)}
          >
            {hm}
          </button>
        ))}
      </div>
    </div>
  );
}
