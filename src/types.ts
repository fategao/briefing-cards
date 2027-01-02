export type CardSection = 'required' | 'optional' | 'expired';
export type CardTab = 'required' | 'optional' | 'done';
export type AppSpace = 'briefing' | 'today' | 'notes' | 'wishes';
export type NotesTab = 'open' | 'done';
export type WishTab = 'open' | 'done';
export type WishCategory = 'go' | 'eat' | 'watch' | 'do';
export type WishCategoryFilter = 'all' | WishCategory;
export type PersonRole = 'me' | 'partner';
export type RemindTarget = 'me' | 'partner' | 'both';
export type NotesOwnerFilter = 'all' | 'self' | 'other';

export interface GiteeConfig {
  owner: string;
  repo: string;
  branch: string;
  token: string;
  role?: PersonRole;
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

export interface QuickNote {
  id: string;
  title: string;
  body: string;
  remind_at: string | null;
  done: boolean;
  deleted: boolean;
  created_at: string;
  updated_at: string;
  owner?: PersonRole;
  remind_to?: RemindTarget;
}

export interface NotesDocument {
  schema_version: number;
  updated_at: string;
  notes: QuickNote[];
}

export interface MergedNote extends QuickNote {
  pending_sync: boolean;
}

export interface PushWorkerConfig {
  schema_version?: number;
  worker_url: string;
  push_token: string;
}

export interface MoodStatus {
  code: string;
  label: string;
  note: string;
  updated_at: string;
}

export interface WishItem {
  id: string;
  title: string;
  category: WishCategory;
  note: string;
  done: boolean;
  done_at: string | null;
  deleted: boolean;
  created_by: PersonRole;
  created_at: string;
  updated_at: string;
}

export interface MergedWish extends WishItem {
  pending_sync: boolean;
}

export interface BonkStats {
  date: string;       // "YYYY-MM-DD" in Asia/Shanghai
  to_partner: number; // how many times 'me' bonked 'partner' today
  to_me: number;      // how many times 'partner' bonked 'me' today
  updated_at: string;
}

export interface CoupleDocument {
  schema_version: number;
  updated_at: string;
  statuses: Partial<Record<PersonRole, MoodStatus>>;
  wishes: WishItem[];
  bonks?: BonkStats;
}
