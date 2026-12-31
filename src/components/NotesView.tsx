import type { CSSProperties } from 'react';
import { formatRemindBadge } from '../lib/reminders';
import type { MergedNote, NotesOwnerFilter, NotesTab, PersonRole } from '../types';
import { BellIcon, CheckIcon, SparkleDoneIcon } from './Icons';

interface NotesViewProps {
  notes: MergedNote[];
  tab: NotesTab;
  viewerRole: PersonRole;
  ownerFilter: NotesOwnerFilter;
  onOwnerFilterChange: (next: NotesOwnerFilter) => void;
  onToggleDone: (note: MergedNote) => void;
  onEdit: (note: MergedNote) => void;
  onOpenNew: () => void;
}

export function NotesView({
  notes,
  tab,
  viewerRole,
  ownerFilter,
  onOwnerFilterChange,
  onToggleDone,
  onEdit,
  onOpenNew,
}: NotesViewProps) {
  const filterBar = (
    <div className="owner-filter-bar" role="group" aria-label="按归属筛选">
      {(
        [
          { key: 'all', label: '全部' },
          { key: 'self', label: '我' },
          { key: 'other', label: 'TA' },
        ] as const
      ).map((item) => (
        <button
          key={item.key}
          type="button"
          className={`owner-filter-chip ${ownerFilter === item.key ? 'is-active' : ''}`}
          onClick={() => onOwnerFilterChange(item.key)}
        >
          {item.label}
        </button>
      ))}
    </div>
  );

  if (notes.length === 0) {
    return (
      <div className="notes-wrap">
        {filterBar}
        <section className="empty-state">
          <div className="empty-icon" aria-hidden="true">
            <SparkleDoneIcon />
          </div>
          <h2>{tab === 'open' ? '暂无随记待办' : '暂无已完成随记'}</h2>
          <p>
            {tab === 'open'
              ? '想到要办的事随时记下来，可设提醒并互相看到。'
              : '勾选完成后的随记会归档在这里。'}
          </p>
          {tab === 'open' && (
            <button type="button" className="btn-empty-add" onClick={onOpenNew}>
              记一条随记
            </button>
          )}
        </section>
      </div>
    );
  }

  return (
    <div className="notes-wrap">
      {filterBar}
      <section className="list-stage">
        {notes.map((note, idx) => {
          const rem = formatRemindBadge(note.remind_at);
          const ownerRole: PersonRole = note.owner === 'partner' ? 'partner' : 'me';
          const remindTo = note.remind_to ?? ownerRole;
          const isShared = Boolean(note.remind_at && remindTo === 'both');
          const displayRole: PersonRole =
            note.remind_at && (remindTo === 'me' || remindTo === 'partner') ? remindTo : ownerRole;
          const isMine = displayRole === viewerRole;
          const remindTag = '';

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
                  <div className="list-card-tags">
                    <span
                      className={`pill ${
                        isShared ? 'pill-owner-both' : isMine ? 'pill-owner-me' : 'pill-owner-ta'
                      }`}
                    >
                      {isShared ? '共同' : isMine ? '我' : 'TA'}
                    </span>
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
                        {remindTag}
                      </span>
                    )}
                    {note.pending_sync && <span className="pill pill-sync">待同步</span>}
                  </div>

                  <h3 className="list-card-title">{note.title}</h3>
                  {note.body && <p className="list-card-preview">{note.body}</p>}
                </div>
              </div>
            </article>
          );
        })}
      </section>
    </div>
  );
}
