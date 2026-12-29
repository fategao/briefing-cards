import { useState } from 'react';
import type { BriefingWarning } from '../types';
import { AlertIcon, ChevronDownIcon } from './Icons';

interface WarningBannerProps {
  warnings: BriefingWarning[];
}

export function WarningBanner({ warnings }: WarningBannerProps) {
  const [expanded, setExpanded] = useState(false);

  if (!warnings.length) return null;

  const totalItems = warnings.reduce((sum, w) => sum + w.items.length, 0);
  const firstTitle = warnings[0]?.title || '重点节点提醒';

  return (
    <section className={`warning-banner ${expanded ? 'is-open' : ''}`}>
      <button
        type="button"
        className="warning-trigger"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
      >
        <span className="warning-icon-wrap" aria-hidden="true">
          <AlertIcon width={15} height={15} />
        </span>
        <span className="warning-summary">
          <strong>高危提醒</strong>
          <span className="warning-count">{totalItems > 0 ? `${totalItems} 条` : '查看'}</span>
          <span className="warning-preview">{firstTitle}</span>
        </span>
        <ChevronDownIcon className={`warning-chevron ${expanded ? 'is-rotated' : ''}`} width={16} height={16} />
      </button>

      {expanded && (
        <div className="warning-body">
          {warnings.map((w, idx) => (
            <div key={idx} className="warning-group">
              <div className="warning-group-title">{w.title}</div>
              <ul>
                {w.items.map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
