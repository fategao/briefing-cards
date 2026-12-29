import { useEffect, useRef, useState, type TouchEvent } from 'react';
import { formatDeadlineBadge } from '../lib/sync';
import type { CardTab, MergedCard } from '../types';
import {
  CalendarIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
  RestoreIcon,
  SparkleDoneIcon,
} from './Icons';

interface CardDeckProps {
  cards: MergedCard[];
  tab: CardTab;
  onToggleDone: (card: MergedCard) => void;
}

export function CardDeck({ cards, tab, onToggleDone }: CardDeckProps) {
  const [index, setIndex] = useState(0);
  const [dragX, setDragX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const touchStart = useRef<{ x: number; y: number; locked: 'h' | 'v' | null } | null>(null);

  useEffect(() => {
    setIndex((prev) => {
      if (cards.length === 0) return 0;
      return Math.min(prev, cards.length - 1);
    });
  }, [cards.length, tab]);

  if (cards.length === 0) {
    return (
      <section className="empty-state">
        <div className="empty-icon" aria-hidden="true">
          <SparkleDoneIcon />
        </div>
        <h2>{tab === 'required' ? '近期必做已清空' : tab === 'optional' ? '暂无可选关注' : '暂无已完成记录'}</h2>
        <p>
          {tab === 'required'
            ? '当前没有待办事项，新简报会自动同步到这里。'
            : '切换上方分组或点右上角刷新查看最新状态。'}
        </p>
      </section>
    );
  }

  const safeIndex = Math.min(index, cards.length - 1);
  const card = cards[safeIndex];
  const badge = formatDeadlineBadge(card.deadline_iso, card.deadline_text);

  const goPrev = () => setIndex((i) => Math.max(0, i - 1));
  const goNext = () => setIndex((i) => Math.min(cards.length - 1, i + 1));

  const onTouchStart = (e: TouchEvent) => {
    const t = e.touches[0];
    if (!t) return;
    touchStart.current = { x: t.clientX, y: t.clientY, locked: null };
    setIsDragging(true);
  };

  const onTouchMove = (e: TouchEvent) => {
    const start = touchStart.current;
    const t = e.touches[0];
    if (!start || !t) return;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (!start.locked) {
      if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy)) {
        start.locked = 'h';
      } else if (Math.abs(dy) > 12) {
        start.locked = 'v';
      }
    }
    if (start.locked === 'h') {
      const resistance =
        (safeIndex === 0 && dx > 0) || (safeIndex === cards.length - 1 && dx < 0) ? 0.28 : 0.85;
      setDragX(dx * resistance);
    }
  };

  const onTouchEnd = () => {
    const start = touchStart.current;
    touchStart.current = null;
    setIsDragging(false);
    if (start?.locked === 'h') {
      if (dragX <= -54 && safeIndex < cards.length - 1) {
        goNext();
      } else if (dragX >= 54 && safeIndex > 0) {
        goPrev();
      }
    }
    setDragX(0);
  };

  return (
    <section className="deck-stage">
      <div className="deck-stack">
        {cards.length > 2 && <div className="deck-backdrop deck-backdrop-2" aria-hidden="true" />}
        {cards.length > 1 && <div className="deck-backdrop deck-backdrop-1" aria-hidden="true" />}

        <article
          key={card.id}
          className={`todo-card ${card.high_risk ? 'is-high-risk' : ''} ${card.done ? 'is-done' : ''}`}
          style={{
            transform: dragX !== 0 ? `translate3d(${dragX}px, 0, 0) rotate(${dragX * 0.015}deg)` : undefined,
            transition: isDragging ? 'none' : 'transform 240ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
          onTouchStart={onTouchStart}
          onTouchMove={onTouchMove}
          onTouchEnd={onTouchEnd}
        >
          <div className="card-header-tags">
            {card.high_risk && (
              <span className="pill pill-risk">
                <span className="pill-dot" aria-hidden="true" />
                {card.risk_tags[0] ? `${card.risk_tags[0]}高危` : '毕业高危'}
              </span>
            )}
            {card.section === 'optional' && <span className="pill pill-optional">可选关注</span>}
            {card.section === 'expired' && <span className="pill pill-muted">已过节点</span>}
            {badge.label && <span className={`pill pill-${badge.tone}`}>{badge.label}</span>}
            {card.pending_sync && <span className="pill pill-sync">待同步</span>}
          </div>

          <h2 className="card-title">{card.title}</h2>

          {card.deadline_text && (
            <div className="card-deadline-row">
              <span className="meta-icon" aria-hidden="true">
                <CalendarIcon />
              </span>
              <span className="meta-value">{card.deadline_text}</span>
            </div>
          )}

          {card.points.length > 0 && (
            <ul className="card-points">
              {card.points.map((pt, i) => (
                <li key={i}>{pt}</li>
              ))}
            </ul>
          )}

          {card.links.length > 0 && (
            <div className="card-links">
              {card.links.map((lk, i) => (
                <a
                  key={i}
                  href={lk.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="link-chip"
                >
                  <ExternalLinkIcon />
                  <span>{lk.label}</span>
                </a>
              ))}
            </div>
          )}

          <div className="card-footer-area">
            {card.source && <div className="card-source">{card.source}</div>}

            <button
              type="button"
              className={card.done ? 'btn-restore' : 'btn-complete'}
              onClick={() => onToggleDone(card)}
            >
              {card.done ? (
                <>
                  <RestoreIcon width={17} height={17} />
                  <span>恢复为未完成</span>
                </>
              ) : (
                <>
                  <CheckIcon width={18} height={18} />
                  <span>标记已完成</span>
                </>
              )}
            </button>
          </div>
        </article>
      </div>

      <nav className="deck-nav" aria-label="卡片翻页">
        <button
          type="button"
          className="nav-arrow"
          onClick={goPrev}
          disabled={safeIndex === 0}
          aria-label="上一张"
        >
          <ChevronLeftIcon width={20} height={20} />
        </button>

        <div className="nav-progress">
          <span className="nav-counter">
            第 <strong>{safeIndex + 1}</strong> / {cards.length} 张
          </span>
          {cards.length > 1 && cards.length <= 12 && (
            <div className="nav-dots" aria-hidden="true">
              {cards.map((c, i) => (
                <span key={c.id} className={`nav-dot ${i === safeIndex ? 'is-active' : ''}`} />
              ))}
            </div>
          )}
        </div>

        <button
          type="button"
          className="nav-arrow"
          onClick={goNext}
          disabled={safeIndex >= cards.length - 1}
          aria-label="下一张"
        >
          <ChevronRightIcon width={20} height={20} />
        </button>
      </nav>
    </section>
  );
}
