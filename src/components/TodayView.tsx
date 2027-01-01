import type { CSSProperties, ReactNode } from 'react';
import { getOtherRoleLabel, resolveNoteBadgeRole } from '../lib/notes';
import { formatRemindBadge } from '../lib/reminders';
import type { MergedCard, MergedNote, PersonRole } from '../types';
import { CardList } from './CardList';
import { BellIcon, CheckIcon, SparkleDoneIcon } from './Icons';

interface TodayViewProps {
  moodBar?: ReactNode;
  dueCards: MergedCard[];
  dueNotes: MergedNote[];
  viewerRole: PersonRole;
  onToggleCardDone: (card: MergedCard) => void;
  onToggleNoteDone: (note: MergedNote) => void;
  onEditNote: (note: MergedNote) => void;
  onSnoozeNote: (note: MergedNote, mode: '1h' | 'tomorrow9') => void;
}

export function TodayView({
  moodBar,
  dueCards,
  dueNotes,
  viewerRole,
  onToggleCardDone,
  onToggleNoteDone,
  onEditNote,
  onSnoozeNote,
}: TodayViewProps) {
  const otherLabel = getOtherRoleLabel(viewerRole);
  const nothingDue = dueCards.length === 0 && dueNotes.length === 0;

  return (
    <div className="notes-wrap">
      {moodBar}

      {nothingDue ? (
        <section className="empty-state">
          <div className="empty-icon" aria-hidden="true">
            <SparkleDoneIcon />
          </div>
          <h2>今天没有急事</h2>
          <p>今天截止的班级待办和到点随记都清零了。</p>
        </section>
      ) : (
        <div className="today-sections">
          {dueCards.length > 0 && (
            <section className="today-group" aria-label="今日班级待办">
              <div className="today-group-head">
                <span className="today-group-title">班级待办</span>
                <span className="today-group-count">{dueCards.length}</span>
              </div>
              <CardList
                cards={dueCards}
                tab="required"
                onToggleDone={onToggleCardDone}
                readOnly={viewerRole === 'partner'}
              />
            </section>
          )}

          {dueNotes.length > 0 && (
            <section className="today-group" aria-label="今日与逾期随记">
              <div className="today-group-head">
                <span className="today-group-title">随记提醒</span>
                <span className="today-group-count">{dueNotes.length}</span>
              </div>
              <div className="list-stage">
                {dueNotes.map((note, idx) => {
                  const rem = formatRemindBadge(note.remind_at);
                  const badgeRole = resolveNoteBadgeRole(note);
                  const isShared = badgeRole === 'both';
                  const isMine = badgeRole === viewerRole;
                  const tone = rem.tone === 'due' ? 'risk' : 'urgent';

                  return (
                    <article
                      key={note.id}
                      data-tone={tone}
                      data-owner={isShared ? 'both' : isMine ? 'self' : 'other'}
                      className="list-card note-card"
                      style={{ '--card-idx': idx } as CSSProperties}
                    >
                      <div className="list-card-top">
                        <button
                          type="button"
                          className="check-circle"
                          onClick={() => onToggleNoteDone(note)}
                          aria-label={`标记已完成：${note.title}`}
                        >
                          <CheckIcon animated width={13} height={13} strokeWidth={2.3} />
                        </button>

                        <div
                          className="list-card-main"
                          onClick={() => onEditNote(note)}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              onEditNote(note);
                            }
                          }}
                        >
                          <div className="list-card-tags">
                            <span
                              className={`pill ${
                                isShared ? 'pill-owner-both' : isMine ? 'pill-owner-me' : 'pill-owner-ta'
                              }`}
                            >
                              {isShared ? '共同' : isMine ? '我' : otherLabel}
                            </span>
                            {rem.label && (
                              <span className={`pill ${rem.tone === 'due' ? 'pill-risk' : 'pill-urgent'}`}>
                                <BellIcon width={11} height={11} />
                                {rem.label}
                              </span>
                            )}
                          </div>
                          <h3 className="list-card-title">{note.title}</h3>
                          {note.body && <p className="list-card-preview">{note.body}</p>}
                        </div>
                      </div>

                      {rem.tone === 'due' && (
                        <div className="snooze-row" role="group" aria-label="快捷顺延提醒">
                          <button
                            type="button"
                            className="snooze-chip"
                            onClick={() => onSnoozeNote(note, '1h')}
                          >
                            推迟 1 小时
                          </button>
                          <button
                            type="button"
                            className="snooze-chip"
                            onClick={() => onSnoozeNote(note, 'tomorrow9')}
                          >
                            明天 09:00
                          </button>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
