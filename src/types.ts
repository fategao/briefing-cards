export type CardSection = 'required' | 'optional' | 'expired';
export type CardTab = 'required' | 'optional' | 'done';
export type ViewMode = 'deck' | 'list';

export interface GiteeConfig {
  owner: string;
  repo: string;
  branch: string;
  token: string;
}

export interface CardLink {
  label: string;
  url: string;
}

export interface BriefingWarning {
  title: string;
  items: string[];
}

export interface BriefingCard {
  id: string;
  title: string;
  section: CardSection;
  done: boolean;
  state_updated_at: string;
  high_risk: boolean;
  risk_tags: string[];
  deadline_text: string;
  deadline_iso: string | null;
  points: string[];
  links: CardLink[];
  source: string;
  order: number;
}

export interface FeedDocument {
  schema_version: number;
  generated_at: string;
  briefing_updated_text: string;
  briefing_meta: {
    source_groups: string;
    sync_summary: string;
  };
  warnings: BriefingWarning[];
  cards: BriefingCard[];
}

export interface PhoneCheckEntry {
  done: boolean;
  updated_at: string;
}

export interface PhoneChecksDocument {
  schema_version: number;
  updated_at: string;
  checks: Record<string, PhoneCheckEntry>;
}

export interface MergedCard extends BriefingCard {
  effective_updated_at: string;
  pending_sync: boolean;
}
