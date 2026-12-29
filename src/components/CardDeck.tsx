import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { formatDeadlineBadge } from '../lib/sync';
import type { CardTab, MergedCard } from '../types';
import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClockIcon,
  ExternalLinkIcon,
  RestoreIcon,
  SparkleDoneIcon,
} from './Icons';

interface CardDeckProps {
  cards: MergedCard[];
  tab: CardTab;
  onToggleDone: (card: MergedCard) => void;
}

type ExitMode = 'left' | 'right' | 'complete' | 'restore';
type EnterDir = 'none' | 'next' | 'prev' | 'rise';

interface ExitingCardState {
  key: number;
  card: MergedCard;
  mode: ExitMode;
  startX: number;
}

function CardContent({
  card,
  onToggleDone,
  ghostDone = false,
}: {
  card: MergedCard;
  onToggleDone?: (card: MergedCard) => void;
  ghostDone?: boolean;
}) {
  const badge = formatDeadlineBadge(card.deadline_iso, card.deadline_text);
  const pillLabel =
    !card.deadline_iso && badge.label.length > 8 ? '待通知' : badge.label;

  return (
    <>
      <header className="card-header">
        <div className="card-header-tags">
          {card.high_risk && (
            <span className="pill pill-risk">
              {card.risk_tags[0] ? `${card.risk_tags[0]}高危` : '毕业高危'}
            </span>
          )}
          {card.section === 'optional' && <span className="pill pill-optional">可选关注</span>}
          {card.section === 'expired' && <span className="pill pill-muted">已过节点</span>}
          {pillLabel && <span className={`pill pill-${badge.tone}`}>{pillLabel}</span>}
          {card.pending_sync && <span className="pill pill-sync">待同步</span>}
        </div>

        <h2 className="card-title">{card.title}</h2>
      </header>

      {card.deadline_text && (
        <div className="card-deadline-row">
          <span className="meta-icon" aria-hidden="true">
            <ClockIcon />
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
          className={
            ghostDone
              ? 'btn-complete is-done-ghost'
              : card.done
                ? 'btn-restore'
                : 'btn-complete'
          }
          onClick={onToggleDone ? () => onToggleDone(card) : undefined}
          tabIndex={onToggleDone ? 0 : -1}
        >
          {ghostDone ? (
            <>
              <CheckIcon animated width={16} height={16} strokeWidth={2.2} />
              <span>已完成</span>
            </>
          ) : card.done ? (
            <>
              <RestoreIcon />
              <span>恢复为未完成</span>
            </>
          ) : (
            <span>标记已完成</span>
          )}
        </button>
      </div>
    </>
  );
}

export function CardDeck({ cards, tab, onToggleDone }: CardDeckProps) {
  const [index, setIndex] = useState(0);
  const [dragX, setDragX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [enterDir, setEnterDir] = useState<EnterDir>('none');
  const [exiting, setExiting] = useState<ExitingCardState | null>(null);

  const exitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const exitSeqRef = useRef(0);
  const pointerRef = useRef<{
    id: number;
    startX: number;
    startY: number;
    startTime: number;
    lastX: number;
    locked: 'h' | 'v' | null;
  } | null>(null);

  useEffect(() => {
    setIndex((prev) => {
      if (cards.length === 0) return 0;
      return Math.min(prev, cards.length - 1);
    });
  }, [cards.length, tab]);

  useEffect(() => {
    return () => {
      if (exitTimerRef.current) clearTimeout(exitTimerRef.current);
    };
  }, []);

  const triggerExit = (card: MergedCard, mode: ExitMode, startX = 0) => {
    if (exitTimerRef.current) clearTimeout(exitTimerRef.current);
    exitSeqRef.current += 1;
    setExiting({ key: exitSeqRef.current, card, mode, startX });
    exitTimerRef.current = setTimeout(() => {
      setExiting(null);
    }, 310);
  };

  if (cards.length === 0) {
    return (
      <section className="empty-state">
        <div className="empty-icon" aria-hidden="true">
          <SparkleDoneIcon />
        </div>
        <h2>
          {tab === 'required' ? '近期必做已清空' : tab === 'optional' ? '暂无可选关注' : '暂无已完成记录'}
        </h2>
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

  const goPrev = (fromDragX = 0) => {
    if (safeIndex <= 0) return;
    triggerExit(card, 'right', fromDragX);
    setEnterDir('prev');
    setIndex((i) => Math.max(0, i - 1));
  };

  const goNext = (fromDragX = 0) => {
    if (safeIndex >= cards.length - 1) return;
    triggerExit(card, 'left', fromDragX);
    setEnterDir('next');
    setIndex((i) => Math.min(cards.length - 1, i + 1));
  };

  const handleToggleWithMotion = (target: MergedCard) => {
    triggerExit(target, target.done ? 'restore' : 'complete', 0);
    setEnterDir('rise');
    onToggleDone(target);
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const el = e.target as HTMLElement | null;
    if (el && el.closest('a, button')) return;
    pointerRef.current = {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startTime: performance.now(),
      lastX: 0,
      locked: null,
    };
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLElement>) => {
    const p = pointerRef.current;
    if (!p || p.id !== e.pointerId) return;
    const dx = e.clientX - p.startX;
    const dy = e.clientY - p.startY;
    if (!p.locked) {
      if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy) * 1.15) {
        p.locked = 'h';
        setIsDragging(true);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignore pointer capture errors on synthetic events.
        }
      } else if (Math.abs(dy) > 10) {
        p.locked = 'v';
        return;
      } else {
        return;
      }
    }
    if (p.locked === 'h') {
      const atEdge = (safeIndex === 0 && dx > 0) || (safeIndex === cards.length - 1 && dx < 0);
      const damped = atEdge ? dx * 0.24 : dx * 0.9;
      p.lastX = damped;
      setDragX(damped);
    }
  };

  const finishPointer = (e: ReactPointerEvent<HTMLElement>) => {
    const p = pointerRef.current;
    if (!p || p.id !== e.pointerId) return;
    const wasH = p.locked === 'h';
    const currentDrag = p.lastX;
    const dt = Math.max(16, performance.now() - p.startTime);
    const velocity = currentDrag / dt; // px per ms
    pointerRef.current = null;
    setIsDragging(false);

    if (wasH) {
      const shouldNext =
        (currentDrag <= -60 || (velocity <= -0.42 && currentDrag <= -24)) &&
        safeIndex < cards.length - 1;
      const shouldPrev =
        (currentDrag >= 60 || (velocity >= 0.42 && currentDrag >= 24)) && safeIndex > 0;
      if (shouldNext) {
        setDragX(0);
        goNext(currentDrag);
        return;
      }
      if (shouldPrev) {
        setDragX(0);
        goPrev(currentDrag);
        return;
      }
    }
    setDragX(0);
  };

  const dragProgress = Math.min(1, Math.abs(dragX) / 140);
  const stackStyle = { '--drag-progress': String(dragProgress) } as CSSProperties;
  const enterClass =
    enterDir === 'next'
      ? 'is-entering-next'
      : enterDir === 'prev'
        ? 'is-entering-prev'
        : enterDir === 'rise'
          ? 'is-entering-rise'
          : '';

  return (
    <section className="deck-stage">
      <div className={`deck-stack ${isDragging ? 'is-dragging' : ''}`} style={stackStyle}>
        <div className="deck-card-slot">
          {cards.length > 2 && <div className="deck-backdrop deck-backdrop-2" aria-hidden="true" />}
          {cards.length > 1 && <div className="deck-backdrop deck-backdrop-1" aria-hidden="true" />}

          <article
            key={card.id}
            className={`todo-card ${card.high_risk ? 'is-high-risk' : ''} ${card.done ? 'is-done' : ''} ${enterClass}`}
            style={{
              transform:
                dragX !== 0
                  ? `translate3d(${dragX}px, 0, 0) rotate(${dragX * 0.018}deg)`
                  : undefined,
              transition: isDragging ? 'none' : 'transform 260ms var(--ease-spring)',
            }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={finishPointer}
            onPointerCancel={finishPointer}
          >
            <CardContent card={card} onToggleDone={handleToggleWithMotion} />
          </article>

          {exiting && (
            <article
              key={`ghost-${exiting.key}`}
              className={`todo-card todo-card-ghost exit-${exiting.mode}`}
              style={{ '--exit-start-x': `${exiting.startX}px` } as CSSProperties}
              aria-hidden="true"
            >
              <CardContent card={exiting.card} ghostDone={exiting.mode === 'complete'} />
            </article>
          )}
        </div>
      </div>

      <nav className="deck-nav" aria-label="卡片翻页">
        <button
          type="button"
          className="nav-arrow"
          onClick={() => goPrev(0)}
          disabled={safeIndex === 0}
          aria-label="上一张"
        >
          <ChevronLeftIcon />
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
          onClick={() => goNext(0)}
          disabled={safeIndex >= cards.length - 1}
          aria-label="下一张"
        >
          <ChevronRightIcon />
        </button>
      </nav>
    </section>
  );
}
