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
export type CardVisualTone = 'risk' | 'urgent' | 'normal' | 'optional' | 'done';

interface ExitingCardState {
  key: number;
  card: MergedCard;
  cardIndex: number;
  total: number;
  mode: ExitMode;
  startX: number;
}

export function getCardVisualTone(card: MergedCard): CardVisualTone {
  if (card.done || card.section === 'expired') return 'done';
  if (card.high_risk) return 'risk';
  if (card.section === 'optional') return 'optional';
  const badge = formatDeadlineBadge(card.deadline_iso, card.deadline_text);
  if (badge.tone === 'urgent') return 'urgent';
  return 'normal';
}

function buildTicketHero(card: MergedCard): {
  hero: string;
  isTextHero: boolean;
  dateSub: string;
  rightTag: string;
  pillTime: string;
} {
  const badge = formatDeadlineBadge(card.deadline_iso, card.deadline_text);
  if (card.deadline_iso) {
    const m = card.deadline_iso.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/);
    if (m) {
      const [, , month, day, hh, mm] = m;
      if (hh && mm) {
        const dayPrefix = badge.label.startsWith('今天')
          ? `今天 · ${month}-${day}`
          : badge.label.startsWith('明天')
            ? `明天 · ${month}-${day}`
            : `${month}-${day}`;
        return {
          hero: `${hh}:${mm}`,
          isTextHero: false,
          dateSub: dayPrefix,
          rightTag: badge.tone === 'urgent' ? '即将开始' : badge.tone === 'overdue' ? '已过节点' : '日程节点',
          pillTime: badge.label,
        };
      }
      return {
        hero: `${month}-${day}`,
        isTextHero: false,
        dateSub: badge.label || '截止日期',
        rightTag: '全天截止',
        pillTime: badge.label,
      };
    }
  }
  return {
    hero: '待通知',
    isTextHero: true,
    dateSub: card.high_risk ? '高危关注' : card.section === 'optional' ? '自愿关注' : '持续跟进',
    rightTag: '提前准备',
    pillTime: '',
  };
}

function CardContent({
  card,
  cardIndex,
  total,
  onToggleDone,
  ghostDone = false,
}: {
  card: MergedCard;
  cardIndex: number;
  total: number;
  onToggleDone?: (card: MergedCard) => void;
  ghostDone?: boolean;
}) {
  const tone = ghostDone ? 'done' : getCardVisualTone(card);
  const ticket = buildTicketHero(card);
  const indexLabel = `${String(cardIndex + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}`;

  return (
    <>
      {/* Boarding-Pass Wayfinding Header Band (Variant A + Variant B Index Marker) */}
      <header className="ticket-band" data-tone={tone}>
        <div className="ticket-top-row">
          <div className="ticket-pills">
            {card.high_risk && (
              <span className="ticket-pill">
                {card.risk_tags[0] ? `${card.risk_tags[0]}高危` : '毕业高危'}
              </span>
            )}
            {card.section === 'optional' && <span className="ticket-pill">可选关注</span>}
            {card.section === 'expired' && <span className="ticket-pill">已过节点</span>}
            {card.done && <span className="ticket-pill">已完成</span>}
            {ticket.pillTime && !card.done && (
              <span className={`ticket-pill ${tone === 'risk' || tone === 'urgent' ? 'is-warm' : ''}`}>
                {ticket.pillTime}
              </span>
            )}
            {card.pending_sync && <span className="ticket-pill">待同步</span>}
          </div>
          <span className="ticket-index">{indexLabel}</span>
        </div>

        <div className="ticket-hero-row">
          <div className="ticket-hero-main">
            <span className={`ticket-time-hero ${ticket.isTextHero ? 'is-text-hero' : ''}`}>
              {ticket.hero}
            </span>
            <span className="ticket-date-sub">{ticket.dateSub}</span>
          </div>
          <span className="ticket-tag-right">{ticket.rightTag}</span>
        </div>

        {card.deadline_text && <div className="ticket-schedule-line">{card.deadline_text}</div>}
      </header>

      {/* Perforated Divider with Side Notches (Variant A) */}
      <div className="ticket-perforation" aria-hidden="true">
        <span className="ticket-notch ticket-notch-left" />
        <span className="ticket-notch ticket-notch-right" />
      </div>

      {/* Archival Action Body (Variant B) */}
      <div className="ticket-body">
        <h2 className="card-title">{card.title}</h2>

        {card.points.length > 0 && (
          <ul className="card-points">
            {card.points.map((pt, i) => (
              <li key={i}>
                <span className="point-num" aria-hidden="true">
                  {String(i + 1).padStart(2, '0')}
                </span>
                <span className="point-text">{pt}</span>
              </li>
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

  const triggerExit = (
    card: MergedCard,
    cardIndex: number,
    total: number,
    mode: ExitMode,
    startX = 0,
  ) => {
    if (exitTimerRef.current) clearTimeout(exitTimerRef.current);
    exitSeqRef.current += 1;
    setExiting({ key: exitSeqRef.current, card, cardIndex, total, mode, startX });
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
  const peekCard1 = cards[safeIndex + 1] ?? cards[safeIndex - 1] ?? null;
  const peekCard2 = cards[safeIndex + 2] ?? null;
  const peekTone1: CardVisualTone = peekCard1 ? getCardVisualTone(peekCard1) : 'normal';
  const peekTone2: CardVisualTone = peekCard2 ? getCardVisualTone(peekCard2) : 'optional';

  const goPrev = (fromDragX = 0) => {
    if (safeIndex <= 0) return;
    triggerExit(card, safeIndex, cards.length, 'right', fromDragX);
    setEnterDir('prev');
    setIndex((i) => Math.max(0, i - 1));
  };

  const goNext = (fromDragX = 0) => {
    if (safeIndex >= cards.length - 1) return;
    triggerExit(card, safeIndex, cards.length, 'left', fromDragX);
    setEnterDir('next');
    setIndex((i) => Math.min(cards.length - 1, i + 1));
  };

  const handleToggleWithMotion = (target: MergedCard) => {
    triggerExit(target, safeIndex, cards.length, target.done ? 'restore' : 'complete', 0);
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
    const velocity = currentDrag / dt;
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
          {cards.length > 2 && (
            <div className="deck-backdrop deck-backdrop-2" data-tone={peekTone2} aria-hidden="true" />
          )}
          {cards.length > 1 && (
            <div className="deck-backdrop deck-backdrop-1" data-tone={peekTone1} aria-hidden="true" />
          )}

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
            <CardContent
              card={card}
              cardIndex={safeIndex}
              total={cards.length}
              onToggleDone={handleToggleWithMotion}
            />
          </article>

          {exiting && (
            <article
              key={`ghost-${exiting.key}`}
              className={`todo-card todo-card-ghost exit-${exiting.mode}`}
              style={{ '--exit-start-x': `${exiting.startX}px` } as CSSProperties}
              aria-hidden="true"
            >
              <CardContent
                card={exiting.card}
                cardIndex={exiting.cardIndex}
                total={exiting.total}
                ghostDone={exiting.mode === 'complete'}
              />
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
