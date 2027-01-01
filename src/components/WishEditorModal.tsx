import { useEffect, useState, type FormEvent } from 'react';
import { WISH_CATEGORIES, WISH_CATEGORY_LABELS } from '../lib/couple';
import type { WishCategory, WishItem } from '../types';
import { CloseIcon, TrashIcon } from './Icons';

interface WishEditorModalProps {
  initialWish: WishItem | null;
  defaultCategory?: WishCategory;
  onSave: (draft: { title: string; category: WishCategory; note: string }) => void;
  onDelete?: (wish: WishItem) => void;
  onClose: () => void;
}

export function WishEditorModal({
  initialWish,
  defaultCategory = 'go',
  onSave,
  onDelete,
  onClose,
}: WishEditorModalProps) {
  const [title, setTitle] = useState(initialWish?.title ?? '');
  const [category, setCategory] = useState<WishCategory>(initialWish?.category ?? defaultCategory);
  const [note, setNote] = useState(initialWish?.note ?? '');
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
      setError('先写下这个小愿望吧。');
      return;
    }
    onSave({ title: cleanTitle, category, note: note.trim() });
  };

  return (
    <div
      className="sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={initialWish ? '编辑心愿' : '新建心愿'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="sheet-modal">
        <header className="sheet-head">
          <h2 className="sheet-title">{initialWish ? '编辑心愿' : '写一个小愿望'}</h2>
          <div className="sheet-head-actions">
            {initialWish && onDelete && (
              <button
                type="button"
                className="sheet-icon-btn is-danger"
                onClick={() => onDelete(initialWish)}
                aria-label="删除心愿"
                title="删除"
              >
                <TrashIcon />
              </button>
            )}
            <button type="button" className="sheet-icon-btn" onClick={onClose} aria-label="关闭">
              <CloseIcon />
            </button>
          </div>
        </header>

        <form className="sheet-form" onSubmit={handleSubmit}>
          <label className="field">
            <span>愿望内容</span>
            <input
              type="text"
              className="sheet-input-sans"
              placeholder="例如：一起去看一次海边日落"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (error) setError('');
              }}
            />
          </label>

          <div className="field">
            <span>类别</span>
            <div className="remind-target-row" role="group" aria-label="选择心愿类别">
              {WISH_CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  aria-pressed={category === cat}
                  className={`rem-chip ${category === cat ? 'is-selected' : ''}`}
                  onClick={() => setCategory(cat)}
                >
                  {WISH_CATEGORY_LABELS[cat]}
                </button>
              ))}
            </div>
          </div>

          <label className="field">
            <span>备注 / 小回忆（选填）</span>
            <textarea
              className="sheet-textarea"
              rows={2}
              placeholder="写下地址、想带的东西，或实现后的小感受…"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>

          {error && <div className="setup-error">{error}</div>}

          <div className="sheet-actions">
            <button type="submit" className="btn-primary">
              保存心愿
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
