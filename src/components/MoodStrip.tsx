import { useEffect, useState, type FormEvent } from 'react';
import { MOOD_PRESETS } from '../lib/couple';
import { getOtherRoleLabel } from '../lib/notes';
import { formatRelativeStatusTime } from '../lib/reminders';
import type { MoodStatus, PersonRole } from '../types';
import { CloseIcon } from './Icons';

interface MoodStripProps {
  viewerRole: PersonRole;
  statuses: Partial<Record<PersonRole, MoodStatus>>;
  onUpdateMyStatus: (status: MoodStatus) => void;
}

export function MoodStrip({ viewerRole, statuses, onUpdateMyStatus }: MoodStripProps) {
  const otherRole: PersonRole = viewerRole === 'me' ? 'partner' : 'me';
  const otherLabel = getOtherRoleLabel(viewerRole);
  const myStatus = statuses[viewerRole];
  const otherStatus = statuses[otherRole];

  const [open, setOpen] = useState(false);
  const [selectedCode, setSelectedCode] = useState(myStatus?.code ?? MOOD_PRESETS[0].code);
  const [noteText, setNoteText] = useState(myStatus?.note ?? '');

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const openEditor = () => {
    setSelectedCode(myStatus?.code ?? MOOD_PRESETS[0].code);
    setNoteText(myStatus?.note ?? '');
    setOpen(true);
  };

  const handleSave = (e: FormEvent) => {
    e.preventDefault();
    const preset = MOOD_PRESETS.find((p) => p.code === selectedCode) ?? MOOD_PRESETS[0];
    onUpdateMyStatus({
      code: preset.code,
      label: preset.label,
      note: noteText.trim().slice(0, 28),
      updated_at: new Date().toISOString(),
    });
    setOpen(false);
  };

  return (
    <>
      <section className="mood-strip" aria-label="双人状态贴纸">
        <button
          type="button"
          className="mood-card is-self"
          onClick={openEditor}
          aria-label="更新我的状态"
        >
          <span className="mood-card-head">
            <span className="mood-dot is-self" aria-hidden="true" />
            <span className="mood-role">我</span>
            <span className="mood-time">{formatRelativeStatusTime(myStatus?.updated_at) || '点击设置'}</span>
          </span>
          <span className="mood-label">{myStatus?.label || '还没贴状态'}</span>
          {myStatus?.note && <span className="mood-note">{myStatus.note}</span>}
        </button>

        <div className="mood-card is-other" aria-label={`${otherLabel}的状态`}>
          <span className="mood-card-head">
            <span className="mood-dot is-other" aria-hidden="true" />
            <span className="mood-role">{otherLabel}</span>
            <span className="mood-time">{formatRelativeStatusTime(otherStatus?.updated_at) || '未设置'}</span>
          </span>
          <span className="mood-label">{otherStatus?.label || '还没贴状态'}</span>
          {otherStatus?.note && <span className="mood-note">{otherStatus.note}</span>}
        </div>
      </section>

      {open && (
        <div
          className="sheet-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="更新我的状态"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
        >
          <div className="sheet-modal">
            <header className="sheet-head">
              <h2 className="sheet-title">贴一个此刻状态</h2>
              <button type="button" className="sheet-icon-btn" onClick={() => setOpen(false)} aria-label="关闭">
                <CloseIcon />
              </button>
            </header>

            <form className="sheet-form" onSubmit={handleSave}>
              <div className="mood-preset-grid" role="group" aria-label="选择状态">
                {MOOD_PRESETS.map((p) => (
                  <button
                    key={p.code}
                    type="button"
                    aria-pressed={selectedCode === p.code}
                    className={`rem-chip ${selectedCode === p.code ? 'is-selected' : ''}`}
                    onClick={() => setSelectedCode(p.code)}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              <label className="field">
                <span>补充一句（选填）</span>
                <input
                  type="text"
                  className="sheet-input-sans"
                  maxLength={28}
                  placeholder="例如：在图书馆 3 楼、刚下课…"
                  value={noteText}
                  onChange={(e) => setNoteText(e.target.value)}
                />
              </label>

              <div className="sheet-actions">
                <button type="submit" className="btn-primary">
                  更新状态
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
