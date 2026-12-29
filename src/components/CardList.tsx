import { useState } from 'react';
import { formatDeadlineBadge } from '../lib/sync';
import type { CardTab, MergedCard } from '../types';

interface CardListProps {
  cards: MergedCard[];
  tab: CardTab;
  onToggleDone: (card: MergedCard) => void;
}

export function CardList({ cards, tab, onToggleDone }: CardListProps) {
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  if (cards.length === 0) {
    return (
      <section className="empty-state">
        <div className="empty-icon" aria-hidden="true">
          ✓
        </div>
        <h2>{tab === 'required' ? '近期必做已清空' : tab === 'optional' ? '暂无可选关注事项' : '还没有已完成记录'}</h2>
        <p>当前分组没有待处理卡片。</p>
      </section>
    );
  }

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <section className="list-stage">
      {cards.map((card) => {
        const badge = formatDeadlineBadge(card.deadline_iso, card.deadline_text);
        const expanded = Boolean(expandedIds[card.id]);
        const hasDetails = card.points.length > 0 || card.links.length > 0 || Boolean(card.source);

        return (
          <article
            key={card.id}
            className={`list-card ${card.high_risk ? 'is-high-risk' : ''} ${card.done ? 'is-done' : ''}`}
          >
            <div className="list-card-top">
              <button
                type="button"
                className={`check-circle ${card.done ? 'is-checked' : ''}`}
                onClick={() => onToggleDone(card)}
                aria-label={card.done ? `恢复未完成：${card.title}` : `标记已完成：${card.title}`}
              >
                {card.done ? '✓' : ''}
              </button>

              <div
                className="list-card-main"
                onClick={() => hasDetails && toggleExpand(card.id)}
                role={hasDetails ? 'button' : undefined}
                tabIndex={hasDetails ? 0 : undefined}
                onKeyDown={(e) => {
                  if (hasDetails && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    toggleExpand(card.id);
                  }
                }}
              >
                <div className="list-card-tags">
                  {card.high_risk && (
                    <span className="pill pill-risk">
                      {card.risk_tags[0] ? `${card.risk_tags[0]}高危` : '高危'}
                    </span>
                  )}
                  {badge.label && <span className={`pill pill-${badge.tone}`}>{badge.label}</span>}
                  {card.pending_sync && <span className="pill pill-sync">待同步</span>}
                </div>
                <h3 className="list-card-title">{card.title}</h3>
                {!expanded && card.points[0] && <p className="list-card-preview">{card.points[0]}</p>}
              </div>
            </div>

            {expanded && (
              <div className="list-card-details">
                {card.deadline_text && (
                  <div className="card-deadline-row">
                    <span className="meta-label">节点</span>
                    <span className="meta-value">{card.deadline_text}</span>
                  </div>
                )}
                {card.points.length > 0 && (
                  <ul className="card-points compact">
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
                        <span>↗</span>
                        <span>{lk.label}</span>
                      </a>
                    ))}
                  </div>
                )}
                {card.source && <div className="card-source">{card.source}</div>}
              </div>
            )}
          </article>
        );
      })}
    </section>
  );
}
