import { useEffect, useState, type FormEvent } from 'react';
import { getOtherRoleLabel } from '../lib/notes';
import { fromDateTimeLocalValue, toDateTimeLocalValue } from '../lib/reminders';
import type { PersonRole, QuickNote, RemindTarget } from '../types';
import { DateTimePicker } from './DateTimePicker';
import { CloseIcon, TrashIcon } from './Icons';

interface NoteEditorModalProps {
  initialNote: QuickNote | null;
  viewerRole: PersonRole;
  defaultTarget?: RemindTarget;
  onSave: (draft: { title: string; body: string; remind_at: string | null; remind_to: RemindTarget }) => void;
  onDelete?: (note: QuickNote) => void;
  onClose: () => void;
}

export function NoteEditorModal({
  initialNote,
  viewerRole,
  defaultTarget,
  onSave,
  onDelete,
  onClose,
}: NoteEditorModalProps) {
  const otherRole: PersonRole = viewerRole === 'me' ? 'partner' : 'me';
  const otherLabel = getOtherRoleLabel(viewerRole);
  const [title, setTitle] = useState(initialNote?.title ?? '');
  const [body, setBody] = useState(initialNote?.body ?? '');
  const [remindLocal, setRemindLocal] = useState(toDateTimeLocalValue(initialNote?.remind_at ?? null));
  const [remindTo, setRemindTo] = useState<RemindTarget>(
    initialNote?.remind_to ?? initialNote?.owner ?? defaultTarget ?? viewerRole,
  );
  const [error, setError] = useState('');

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setError('先写下要做什么吧。');
      return;
    }
    const remindIso = fromDateTimeLocalValue(remindLocal);
    onSave({ title: cleanTitle, body: body.trim(), remind_at: remindIso, remind_to: remindTo });
  };

  const targetOptions: Array<{ value: RemindTarget; label: string }> = [
    { value: viewerRole, label: '我' },
    { value: otherRole, label: otherLabel },
    { value: 'both', label: '共同' },
  ];

  return (
    <div
      className="sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={initialNote ? '编辑随记' : '新建随记'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="sheet-modal">
        <header className="sheet-head">
          <h2 className="sheet-title">{initialNote ? '编辑随记' : '记一条随记'}</h2>
          <div className="sheet-head-actions">
            {initialNote && onDelete && (
              <button
                type="button"
                className="sheet-icon-btn is-danger"
                onClick={() => onDelete(initialNote)}
                aria-label="删除随记"
                title="删除"
              >
                <TrashIcon />
              </button>
            )}
            <button
              type="button"
              className="sheet-icon-btn"
              onClick={onClose}
              aria-label="关闭"
            >
              <CloseIcon />
            </button>
          </div>
        </header>

        <form className="sheet-form" onSubmit={handleSubmit}>
          <label className="field">
            <span>事项</span>
            <input
              type="text"
              className="sheet-input-sans"
              placeholder="例如：今晚 8 点交实验材料"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (error) setError('');
              }}
              autoFocus
            />
          </label>

          <label className="field">
            <span>备注（选填）</span>
            <textarea
              className="sheet-textarea"
              rows={2}
              placeholder="补充地点、要点或链接…"
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
          </label>

          <div className="field">
            <span>{remindLocal ? '归属与提醒对象' : '归属'}</span>
            <div className="remind-target-row" role="group" aria-label="归属与提醒对象">
              {targetOptions.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={remindTo === opt.value}
                  className={`rem-chip ${remindTo === opt.value ? 'is-selected' : ''}`}
                  onClick={() => setRemindTo(opt.value)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <DateTimePicker value={remindLocal} onChange={setRemindLocal} />

          {error && <div className="setup-error">{error}</div>}

          <div className="sheet-actions">
            <button type="submit" className="btn-primary">
              保存随记
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
