import { useState } from 'react';
import type { BriefingWarning } from '../types';

interface WarningBannerProps {
  warnings: BriefingWarning[];
}

export function WarningBanner({ warnings }: WarningBannerProps) {
  const [expanded, setExpanded] = useState(false);

  if (!warnings.length) return null;

  const totalItems = warnings.reduce((sum, w) => sum + w.items.length, 0);
  const firstTitle = warnings[0]?.title || '毕业高危提醒';

  return (
    <section className={`warning-banner ${expanded ? 'is-open' : ''}`}>
      <button
        type="button"
        className="warning-trigger"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
      >
        <span className="warning-dot" aria-hidden="true" />
        <span className="warning-summary">
          <strong>高危提醒</strong>
          <span className="warning-count">{totalItems > 0 ? `${totalItems} 条` : '查看'}</span>
          <span className="warning-preview">{firstTitle}</span>
        </span>
        <span className="warning-chevron" aria-hidden="true">
          {expanded ? '▴' : '▾'}
        </span>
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
