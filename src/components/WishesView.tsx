import type { CSSProperties } from 'react';
import { WISH_CATEGORIES, WISH_CATEGORY_LABELS } from '../lib/couple';
import { getOtherRoleLabel } from '../lib/notes';
import type { MergedWish, PersonRole, WishCategoryFilter, WishTab } from '../types';
import { CheckIcon, SparkleDoneIcon } from './Icons';

interface WishesViewProps {
  wishes: MergedWish[];
  tab: WishTab;
  viewerRole: PersonRole;
  categoryFilter: WishCategoryFilter;
  onCategoryFilterChange: (next: WishCategoryFilter) => void;
  onToggleDone: (wish: MergedWish) => void;
  onEdit: (wish: MergedWish) => void;
  onOpenNew: () => void;
}

export function WishesView({
  wishes,
  tab,
  viewerRole,
  categoryFilter,
  onCategoryFilterChange,
  onToggleDone,
  onEdit,
  onOpenNew,
}: WishesViewProps) {
  const otherLabel = getOtherRoleLabel(viewerRole);
  const filterBar = (
    <div className="owner-filter-bar" role="group" aria-label="按类别筛选心愿">
      <button
        type="button"
        aria-pressed={categoryFilter === 'all'}
        className={`owner-filter-chip ${categoryFilter === 'all' ? 'is-active' : ''}`}
        onClick={() => onCategoryFilterChange('all')}
      >
        全部
      </button>
      {WISH_CATEGORIES.map((cat) => (
        <button
          key={cat}
          type="button"
          aria-pressed={categoryFilter === cat}
          className={`owner-filter-chip ${categoryFilter === cat ? 'is-active' : ''}`}
          onClick={() => onCategoryFilterChange(cat)}
        >
          {WISH_CATEGORY_LABELS[cat]}
        </button>
      ))}
    </div>
  );

  if (wishes.length === 0) {
    const filtered = categoryFilter !== 'all';
    return (
      <div className="notes-wrap">
        {filterBar}
        <section className="empty-state">
          <div className="empty-icon" aria-hidden="true">
            <SparkleDoneIcon />
          </div>
          <h2>
            {filtered
              ? `暂无「${WISH_CATEGORY_LABELS[categoryFilter]}」心愿`
              : tab === 'open'
                ? '心愿单还是空的'
                : '还没有已实现的心愿'}
          </h2>
          <p>
            {filtered
              ? '当前分类下没有心愿，可切回「全部」查看。'
              : tab === 'open'
                ? '把想一起去的地方、想吃的店或想做的事记下来。'
                : '打勾实现的心愿会留在这里当小纪念。'}
          </p>
          {filtered ? (
            <button type="button" className="btn-empty-add" onClick={() => onCategoryFilterChange('all')}>
              查看全部
            </button>
          ) : (
            tab === 'open' && (
              <button type="button" className="btn-empty-add" onClick={onOpenNew}>
                写一个心愿
              </button>
            )
          )}
        </section>
      </div>
    );
  }

  return (
    <div className="notes-wrap">
      {filterBar}
      <section className="list-stage">
        {wishes.map((wish, idx) => {
          const isMine = wish.created_by === viewerRole;
          return (
            <article
              key={wish.id}
              data-tone={wish.done ? 'done' : 'normal'}
              data-owner={isMine ? 'self' : 'other'}
              className={`list-card note-card wish-card ${wish.done ? 'is-done' : ''}`}
              style={{ '--card-idx': idx } as CSSProperties}
            >
              <div className="list-card-top">
                <button
                  type="button"
                  className={`check-circle ${wish.done ? 'is-checked' : ''}`}
                  onClick={() => onToggleDone(wish)}
                  aria-label={wish.done ? `恢复心愿：${wish.title}` : `标记已实现：${wish.title}`}
                >
                  <CheckIcon animated width={13} height={13} strokeWidth={2.3} />
                </button>

                <div
                  className="list-card-main"
                  onClick={() => onEdit(wish)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onEdit(wish);
                    }
                  }}
                >
                  <div className="list-card-tags">
                    <span className={`pill pill-wish-${wish.category}`}>
                      {WISH_CATEGORY_LABELS[wish.category]}
                    </span>
                    <span className={`pill ${isMine ? 'pill-owner-me' : 'pill-owner-ta'}`}>
                      {isMine ? '我' : otherLabel}
                    </span>
                    {wish.done && wish.done_at && (
                      <span className="pill pill-soon">{wish.done_at} 实现</span>
                    )}
                    {wish.pending_sync && <span className="pill pill-sync">待同步</span>}
                  </div>
                  <h3 className="list-card-title">{wish.title}</h3>
                  {wish.note && <p className="list-card-preview">{wish.note}</p>}
                </div>
              </div>
            </article>
          );
        })}
      </section>
    </div>
  );
}
