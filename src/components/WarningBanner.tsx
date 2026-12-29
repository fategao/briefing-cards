import { useState } from 'react';
import type { BriefingWarning } from '../types';
import { ChevronDownIcon } from './Icons';

interface WarningBannerProps {
  warnings: BriefingWarning[];
}

export function WarningBanner({ warnings }: WarningBannerProps) {
  const [expanded, setExpanded] = useState(false);

  if (!warnings.length) return null;

  const totalItems = warnings.reduce((sum, w) => sum + w.items.length, 0);
  const firstTitle = warnings[0]?.title || '重点节点提醒';

  return (
    <section className={`warning-banner ${expanded ? 'is-open' : ''}`} aria-label="高危提醒">
      <button
        type="button"
        className="warning-trigger"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
      >
        <span className="warning-summary">
          <span className="warning-dot" aria-hidden="true" />
          <span className="warning-label">高危提醒</span>
          <span className="warning-sep" aria-hidden="true">
            ·
          </span>
          <span className="warning-count">{totalItems > 0 ? `${totalItems} 条` : '查看'}</span>
          <span className="warning-sep" aria-hidden="true">
            ·
          </span>
          <span className="warning-preview">{firstTitle}</span>
        </span>
        <ChevronDownIcon className={`warning-chevron ${expanded ? 'is-rotated' : ''}`} />
      </button>

      <div className={`accordion-panel ${expanded ? 'is-open' : ''}`} aria-hidden={!expanded}>
        <div className="accordion-inner">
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
        </div>
      </div>
    </section>
  );
}
