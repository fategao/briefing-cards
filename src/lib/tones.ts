import { formatDeadlineBadge } from './sync';
import type { MergedCard } from '../types';

export type CardVisualTone = 'risk' | 'urgent' | 'normal' | 'optional' | 'done';

export function getCardVisualTone(card: MergedCard): CardVisualTone {
  if (card.done || card.section === 'expired') return 'done';
  if (card.high_risk) return 'risk';
  if (card.section === 'optional') return 'optional';
  const badge = formatDeadlineBadge(card.deadline_iso, card.deadline_text);
  if (badge.tone === 'urgent') return 'urgent';
  return 'normal';
}
