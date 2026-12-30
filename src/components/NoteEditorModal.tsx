import { useEffect, useState, type FormEvent } from 'react';
import {
  fromDateTimeLocalValue,
  getQuickReminderPresets,
  toDateTimeLocalValue,
} from '../lib/reminders';
import type { QuickNote } from '../types';
import { CalendarPlusIcon, CloseIcon, TrashIcon } from './Icons';

interface NoteEditorModalProps {
  initialNote: QuickNote | null;
  onSave: (draft: { title: string; body: string; remind_at: string | null }, alsoDownloadIcs: boolean) => void;
  onDelete?: (note: QuickNote) => void;
  onClose: () => void;
}

export function NoteEditorModal({
  initialNote,
  onSave,
  onDelete,
  onClose,
}: NoteEditorModalProps) {
  const [title, setTitle] = useState(initialNote?.title ?? '');
  const [body, setBody] = useState(initialNote?.body ?? '');
  const [remindLocal, setRemindLocal] = useState(toDateTimeLocalValue(initialNote?.remind_at ?? null));
  const [error, setError] = useState('');

  const presets = getQuickReminderPresets();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const submitWithOption = (alsoIcs: boolean) => {
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setError('先写下要做什么吧。');
      return;
    }
    const remindIso = fromDateTimeLocalValue(remindLocal);
    onSave({ title: cleanTitle, body: body.trim(), remind_at: remindIso }, alsoIcs && Boolean(remindIso));
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    submitWithOption(false);
  };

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
            <span>提醒时间（选填）</span>
            <div className="preset-row">
              {presets.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  className={`preset-chip ${remindLocal === p.value ? 'is-selected' : ''}`}
                  onClick={() => setRemindLocal(p.value)}
                >
                  {p.label}
                </button>
              ))}
              {remindLocal && (
                <button
                  type="button"
                  className="preset-chip is-clear"
                  onClick={() => setRemindLocal('')}
                >
                  清除
                </button>
              )}
            </div>
            <input
              type="datetime-local"
              value={remindLocal}
              onChange={(e) => setRemindLocal(e.target.value)}
              aria-label="提醒日期和时间"
            />
          </div>

          {error && <div className="setup-error">{error}</div>}

          <div className="sheet-actions">
            <button type="submit" className="btn-primary">
              保存随记
            </button>
            {remindLocal && (
              <button
                type="button"
                className="btn-ics-save"
                onClick={() => submitWithOption(true)}
              >
                <CalendarPlusIcon />
                <span>保存并写入手机日历提醒</span>
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
