import type { CSSProperties } from 'react';
import { downloadNoteIcs, formatRemindBadge } from '../lib/reminders';
import type { MergedNote, NotesTab } from '../types';
import { BellIcon, CalendarPlusIcon, CheckIcon, SparkleDoneIcon } from './Icons';

interface NotesViewProps {
  notes: MergedNote[];
  tab: NotesTab;
  onToggleDone: (note: MergedNote) => void;
  onEdit: (note: MergedNote) => void;
  onOpenNew: () => void;
}

export function NotesView({ notes, tab, onToggleDone, onEdit, onOpenNew }: NotesViewProps) {
  if (notes.length === 0) {
    return (
      <section className="empty-state">
        <div className="empty-icon" aria-hidden="true">
          <SparkleDoneIcon />
        </div>
        <h2>{tab === 'open' ? '暂无随记待办' : '暂无已完成随记'}</h2>
        <p>
          {tab === 'open'
            ? '想到要办的事随时记下来，可设时间提醒并同步回 Obsidian。'
            : '勾选完成后的随记会归档在这里。'}
        </p>
        {tab === 'open' && (
          <button type="button" className="btn-empty-add" onClick={onOpenNew}>
            记一条随记
          </button>
        )}
      </section>
    );
  }

  return (
    <section className="list-stage">
      {notes.map((note, idx) => {
        const rem = formatRemindBadge(note.remind_at);
        const tone = note.done
          ? 'done'
          : rem.tone === 'due'
            ? 'risk'
            : rem.tone === 'today'
              ? 'urgent'
              : rem.tone === 'upcoming'
                ? 'normal'
                : 'optional';

        return (
          <article
            key={note.id}
            data-tone={tone}
            className={`list-card note-card ${note.done ? 'is-done' : ''}`}
            style={{ '--card-idx': idx } as CSSProperties}
          >
            <div className="list-card-top">
              <button
                type="button"
                className={`check-circle ${note.done ? 'is-checked' : ''}`}
                onClick={() => onToggleDone(note)}
                aria-label={note.done ? `恢复未完成：${note.title}` : `标记已完成：${note.title}`}
              >
                <CheckIcon animated width={13} height={13} strokeWidth={2.3} />
              </button>

              <div
                className="list-card-main"
                onClick={() => onEdit(note)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onEdit(note);
                  }
                }}
              >
                {(rem.label || note.pending_sync) && (
                  <div className="list-card-tags">
                    {rem.label && (
                      <span
                        className={`pill ${
                          rem.tone === 'due'
                            ? 'pill-risk'
                            : rem.tone === 'today'
                              ? 'pill-urgent'
                              : 'pill-soon'
                        }`}
                      >
                        <BellIcon width={11} height={11} />
                        {rem.label}
                      </span>
                    )}
                    {note.pending_sync && <span className="pill pill-sync">待同步</span>}
                  </div>
                )}

                <h3 className="list-card-title">{note.title}</h3>
                {note.body && <p className="list-card-preview">{note.body}</p>}
              </div>

              {note.remind_at && !note.done && (
                <button
                  type="button"
                  className="ics-chip-btn"
                  onClick={() => downloadNoteIcs(note)}
                  aria-label={`写入手机日历：${note.title}`}
                  title="写入手机日历提醒"
                >
                  <CalendarPlusIcon width={14} height={14} />
                  <span>日历</span>
                </button>
              )}
            </div>
          </article>
        );
      })}
    </section>
  );
}
