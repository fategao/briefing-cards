import { useEffect, useMemo, useRef, useState } from 'react';
import { getQuickReminderPresets } from '../lib/reminders';
import { BellIcon, ChevronDownIcon } from './Icons';

interface DateTimePickerProps {
  value: string; // "YYYY-MM-DDTHH:MM" or ""
  onChange: (next: string) => void;
}

const WEEKDAYS_ZH = ['日', '一', '二', '三', '四', '五', '六'];
const HOURS = Array.from({ length: 24 }, (_, i) => i);
const MINUTES = Array.from({ length: 60 }, (_, i) => i);
const WHEEL_ITEM_H = 34;
const WHEEL_COPIES = 3;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function getShanghaiNowParts() {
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
  const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const offset = (firstDow + 6) % 7;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells: Array<{ day: number | null; ymd: string }> = [];
  for (let i = 0; i < offset; i += 1) {
    cells.push({ day: null, ymd: `pad-${i}` });
  }
  for (let d = 1; d <= daysInMonth; d += 1) {
    cells.push({ day: d, ymd: formatYmd(year, month, d) });
  }
  return cells;
}

interface WheelColumnProps {
  items: number[];
  selected: number;
  label: string;
  onSelect: (val: number) => void;
}

function WheelColumn({ items, selected, label, onSelect }: WheelColumnProps) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const progTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clickCenterTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isProgrammaticRef = useRef(false);
  const isUserScrollingRef = useRef(false);
  const lastReportedRef = useRef<number>(selected);
  const len = items.length;

  const loopedItems = useMemo(() => {
    const out: Array<{ value: number; copy: number; key: string }> = [];
    for (let copy = 0; copy < WHEEL_COPIES; copy += 1) {
      for (const value of items) {
        out.push({ value, copy, key: `${copy}-${value}` });
      }
    }
    return out;
  }, [items]);

  const lockProgrammatic = (ms = 240) => {
    isProgrammaticRef.current = true;
    if (progTimerRef.current) clearTimeout(progTimerRef.current);
    progTimerRef.current = setTimeout(() => {
      isProgrammaticRef.current = false;
    }, ms);
  };

  // Sync scroll position only on mount or external value changes (never during user fling).
  useEffect(() => {
    const el = listRef.current;
    if (!el || len === 0) return;
    if (isUserScrollingRef.current) return;
    if (el.scrollTop === 0 || lastReportedRef.current !== selected) {
      const idx = Math.max(0, items.indexOf(selected));
      const targetTop = (len + idx) * WHEEL_ITEM_H;
      if (Math.abs(el.scrollTop - targetTop) > 2) {
        lockProgrammatic(160);
        el.scrollTop = targetTop;
      }
      lastReportedRef.current = selected;
    }
  }, [items, len, selected]);

  const settleScroll = () => {
    const el = listRef.current;
    if (!el || len === 0) return;
    isUserScrollingRef.current = false;

    const rawIdx = Math.max(0, Math.min(loopedItems.length - 1, Math.round(el.scrollTop / WHEEL_ITEM_H)));
    const normalizedIdx = ((rawIdx % len) + len) % len;
    const nextVal = items[normalizedIdx];

    if (nextVal !== lastReportedRef.current) {
      lastReportedRef.current = nextVal;
      onSelect(nextVal);
    }

    // Silently re-center into the middle copy when drifted into top/bottom clones.
    if (rawIdx < len || rawIdx >= len * 2) {
      const centeredTop = (len + normalizedIdx) * WHEEL_ITEM_H;
      lockProgrammatic(120);
      el.scrollTop = centeredTop;
    }
  };

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const onScrollEnd = () => {
      if (isProgrammaticRef.current) return;
      if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
      settleScroll();
    };
    el.addEventListener('scrollend', onScrollEnd);
    return () => {
      el.removeEventListener('scrollend', onScrollEnd);
      if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
      if (progTimerRef.current) clearTimeout(progTimerRef.current);
      if (clickCenterTimerRef.current) clearTimeout(clickCenterTimerRef.current);
    };
  });

  const handleScroll = () => {
    if (isProgrammaticRef.current) return;
    isUserScrollingRef.current = true;
    if (clickCenterTimerRef.current) {
      clearTimeout(clickCenterTimerRef.current);
      clickCenterTimerRef.current = null;
    }
    if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = setTimeout(settleScroll, 140);
  };

  return (
    <div
      className="wheel-col"
      role="listbox"
      aria-label={label}
      ref={listRef}
      onScroll={handleScroll}
    >
      <div className="wheel-spacer" aria-hidden="true" />
      {loopedItems.map((entry, virtualIdx) => {
        const isMiddle = entry.copy === 1;
        const isActive = isMiddle && entry.value === selected;
        return (
          <button
            key={entry.key}
            type="button"
            role={isMiddle ? 'option' : undefined}
            aria-selected={isMiddle ? isActive : undefined}
            aria-hidden={isMiddle ? undefined : true}
            tabIndex={isMiddle ? 0 : -1}
            className={`wheel-item ${isActive ? 'is-active' : ''}`}
            onClick={() => {
              const targetIdx = len + items.indexOf(entry.value);
              const dist = Math.abs(virtualIdx - targetIdx);
              lastReportedRef.current = entry.value;
              isUserScrollingRef.current = false;
              lockProgrammatic(dist > 0 ? 180 : 420);
              onSelect(entry.value);
              const el = listRef.current;
              if (!el) return;
              if (clickCenterTimerRef.current) {
                clearTimeout(clickCenterTimerRef.current);
                clickCenterTimerRef.current = null;
              }
              if (dist > 0) {
                el.scrollTo({ top: virtualIdx * WHEEL_ITEM_H, behavior: 'smooth' });
                clickCenterTimerRef.current = setTimeout(() => {
                  clickCenterTimerRef.current = null;
                  if (listRef.current && !isUserScrollingRef.current) {
                    lockProgrammatic(120);
                    listRef.current.scrollTop = targetIdx * WHEEL_ITEM_H;
                  }
                }, 260);
              } else {
                el.scrollTo({ top: targetIdx * WHEEL_ITEM_H, behavior: 'smooth' });
              }
            }}
          >
            {pad2(entry.value)}
          </button>
        );
      })}
      <div className="wheel-spacer" aria-hidden="true" />
    </div>
  );
}

export function DateTimePicker({ value, onChange }: DateTimePickerProps) {
  const now = useMemo(() => getShanghaiNowParts(), []);
  const todayYmd = formatYmd(now.year, now.month, now.day);
  const presets = useMemo(() => getQuickReminderPresets(), []);

  const parsed = parseValue(value);
  const [expanded, setExpanded] = useState(false);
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

  const nextHourInfo = now.hour === 23
    ? { date: addDaysYmd(now.year, now.month, now.day, 1).ymd, hour: 0 }
    : { date: todayYmd, hour: now.hour + 1 };
  const activeDate = parsed?.date ?? nextHourInfo.date;
  const activeHour = parsed?.hour ?? nextHourInfo.hour;
  const activeMinute = parsed?.minute ?? 0;

  const commit = (date: string, hour: number, minute: number) => {
    onChange(`${date}T${pad2(hour)}:${pad2(minute)}`);
  };

  const openCustom = () => {
    if (!parsed) {
      commit(nextHourInfo.date, nextHourInfo.hour, 0);
    }
    setExpanded((prev) => !prev);
  };

  const toggleCalendar = () => {
    setShowCalendar((prev) => {
      if (!prev) {
        setCalYear(Number(activeDate.slice(0, 4)));
        setCalMonth(Number(activeDate.slice(5, 7)));
      }
      return !prev;
    });
  };

  const shiftMonth = (delta: number) => {
    const next = new Date(Date.UTC(calYear, calMonth - 1 + delta, 1));
    setCalYear(next.getUTCFullYear());
    setCalMonth(next.getUTCMonth() + 1);
  };

  const summaryText = useMemo(() => {
    if (!parsed) return '';
    const match = sevenDays.find((d) => d.ymd === parsed.date);
    const dayPrefix = match ? match.topLabel : parsed.date.slice(5);
    return `${dayPrefix} ${pad2(parsed.hour)}:${pad2(parsed.minute)}`;
  }, [parsed, sevenDays]);

  return (
    <div className="rem-section" role="group" aria-label="提醒时间">
      <div className="rem-header">
        <span className="rem-label">
          <BellIcon width={13} height={13} />
          提醒时间
        </span>

        {parsed ? (
          <div className="rem-selected-group">
            <button
              type="button"
              className="rem-selected-pill"
              onClick={() => setExpanded((e) => !e)}
              aria-expanded={expanded}
            >
              <span>{summaryText}</span>
              <ChevronDownIcon className={`rem-caret ${expanded ? 'is-open' : ''}`} width={13} height={13} />
            </button>
            <button
              type="button"
              className="rem-clear"
              onClick={() => {
                onChange('');
                setExpanded(false);
                setShowCalendar(false);
              }}
              aria-label="清除提醒"
            >
              ×
            </button>
          </div>
        ) : (
          <span className="rem-empty-hint">不提醒</span>
        )}
      </div>

      {/* Compact single-row quick presets + custom trigger */}
      <div className="rem-preset-bar">
        {presets.map((p) => (
          <button
            key={p.label}
            type="button"
            className={`rem-chip ${value === p.value ? 'is-selected' : ''}`}
            onClick={() => {
              onChange(p.value);
              setExpanded(false);
            }}
          >
            {p.label}
          </button>
        ))}
        <button
          type="button"
          className={`rem-chip is-custom ${expanded ? 'is-selected' : ''}`}
          onClick={openCustom}
          aria-expanded={expanded}
        >
          自定义
        </button>
      </div>

      {/* Progressive Disclosure: Airy Date Bar + Smooth Wheel Picker */}
      {expanded && (
        <div className="rem-studio">
          <div className="rem-date-head">
            <span className="rem-month-tag">
              {Number(activeDate.slice(5, 7))} 月
            </span>
            <button
              type="button"
              className="rem-cal-btn"
              onClick={toggleCalendar}
              aria-expanded={showCalendar}
            >
              {showCalendar ? '返回近7天' : '月历'}
            </button>
          </div>

          {!showCalendar ? (
            <div className="rem-day-strip" role="listbox" aria-label="近7天日期">
              {sevenDays.map((d) => {
                const selected = activeDate === d.ymd;
                return (
                  <button
                    key={d.ymd}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    className={`rem-day-cell ${selected ? 'is-selected' : ''}`}
                    onClick={() => commit(d.ymd, activeHour, activeMinute)}
                  >
                    <span className="rem-day-top">{d.topLabel}</span>
                    <span className="rem-day-num">{pad2(d.day)}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="rem-calendar">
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
                  if (cell.day === null) return <span key={cell.ymd} />;
                  const isSelected = activeDate === cell.ymd;
                  const isToday = cell.ymd === todayYmd;
                  const isPast = cell.ymd < todayYmd;
                  return (
                    <button
                      key={cell.ymd}
                      type="button"
                      className={`dtp-cal-cell ${isSelected ? 'is-selected' : ''} ${isToday ? 'is-today' : ''} ${isPast ? 'is-past' : ''}`}
                      onClick={() => {
                        commit(cell.ymd, activeHour, activeMinute);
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

          {/* Smooth iOS-style Scroll-Snap Wheel */}
          <div className="wheel-stage" aria-label="滚动选择小时与分钟">
            <div className="wheel-highlight" aria-hidden="true" />
            <WheelColumn
              items={HOURS}
              selected={activeHour}
              label="小时"
              onSelect={(h) => commit(activeDate, h, activeMinute)}
            />
            <span className="wheel-colon" aria-hidden="true">
              :
            </span>
            <WheelColumn
              items={MINUTES}
              selected={activeMinute}
              label="分钟"
              onSelect={(m) => commit(activeDate, activeHour, m)}
            />
          </div>
        </div>
      )}
    </div>
  );
}
