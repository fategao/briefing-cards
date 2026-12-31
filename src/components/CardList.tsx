import { useState, type CSSProperties } from 'react';
import { formatDeadlineBadge } from '../lib/sync';
import type { CardTab, MergedCard } from '../types';
import { getCardVisualTone } from '../lib/tones';
import { CheckIcon, ChevronDownIcon, ClockIcon, ExternalLinkIcon, SparkleDoneIcon } from './Icons';

interface CardListProps {
  cards: MergedCard[];
  tab: CardTab;
  onToggleDone: (card: MergedCard) => void;
  readOnly?: boolean;
}

export function CardList({ cards, tab, onToggleDone, readOnly = false }: CardListProps) {
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  if (cards.length === 0) {
    return (
      <section className="empty-state">
        <div className="empty-icon" aria-hidden="true">
          <SparkleDoneIcon />
        </div>
        <h2>
          {tab === 'required' ? '近期必做已清空' : tab === 'optional' ? '暂无可选关注' : '暂无已完成记录'}
        </h2>
        <p>当前分组没有待处理卡片。</p>
      </section>
    );
  }

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <section className="list-stage">
      {cards.map((card, idx) => {
        const badge = formatDeadlineBadge(card.deadline_iso, card.deadline_text);
        const pillLabel = !card.deadline_iso && badge.label.length > 8 ? '待通知' : badge.label;
        const expanded = Boolean(expandedIds[card.id]);
        const hasDetails = card.points.length > 0 || card.links.length > 0 || Boolean(card.source);
        const tone = getCardVisualTone(card);

        return (
          <article
            key={card.id}
            data-tone={tone}
            className={`list-card ${card.high_risk ? 'is-high-risk' : ''} ${card.done ? 'is-done' : ''}`}
            style={{ '--card-idx': idx } as CSSProperties}
          >
            <div className="list-card-top">
              {!readOnly && (
                <button
                  type="button"
                  className={`check-circle ${card.done ? 'is-checked' : ''}`}
                  onClick={() => onToggleDone(card)}
                  aria-label={card.done ? `恢复未完成：${card.title}` : `标记已完成：${card.title}`}
                >
                  <CheckIcon animated width={13} height={13} strokeWidth={2.3} />
                </button>
              )}

              <div
                className="list-card-main"
                onClick={() => hasDetails && toggleExpand(card.id)}
                role={hasDetails ? 'button' : undefined}
                tabIndex={hasDetails ? 0 : undefined}
                aria-expanded={hasDetails ? expanded : undefined}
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
                  {pillLabel && <span className={`pill pill-${badge.tone}`}>{pillLabel}</span>}
                  {card.pending_sync && <span className="pill pill-sync">待同步</span>}
                </div>
                <h3 className="list-card-title">{card.title}</h3>
                {!expanded && card.points[0] && <p className="list-card-preview">{card.points[0]}</p>}
              </div>

              {hasDetails && (
                <button
                  type="button"
                  className="list-expand-btn"
                  onClick={() => toggleExpand(card.id)}
                  aria-hidden="true"
                  tabIndex={-1}
                >
                  <ChevronDownIcon className={`list-chevron ${expanded ? 'is-rotated' : ''}`} />
                </button>
              )}
            </div>

            {hasDetails && (
              <div className={`accordion-panel ${expanded ? 'is-open' : ''}`} aria-hidden={!expanded}>
                <div className="accordion-inner">
                  <div className="list-card-details">
                    {card.deadline_text && (
                      <div className="card-deadline-row">
                        <span className="meta-icon" aria-hidden="true">
                          <ClockIcon />
                        </span>
                        <span className="meta-value">{card.deadline_text}</span>
                      </div>
                    )}
                    {card.points.length > 0 && (
                      <ul className="card-points compact">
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
                        {card.links
                          .filter((lk) => /^https?:\/\//i.test(lk.url))
                          .map((lk, i) => (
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
                    {card.source && <div className="card-source">{card.source}</div>}
                  </div>
                </div>
              </div>
            )}
          </article>
        );
      })}
    </section>
  );
}
