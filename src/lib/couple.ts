import type {
  BonkStats,
  CoupleDocument,
  MergedCard,
  MergedNote,
  MergedWish,
  MoodStatus,
  PersonRole,
  WishCategory,
  WishItem,
} from '../types';
import { getShanghaiTodayYmd } from './reminders';

export interface MoodPreset {
  code: string;
  label: string;
}

export const MOOD_PRESETS: MoodPreset[] = [
  { code: 'work', label: '上班中' },
  { code: 'meeting', label: '开会中' },
  { code: 'busy', label: '忙一会儿' },
  { code: 'offwork', label: '刚下班' },
  { code: 'eat', label: '吃饭啦' },
  { code: 'milktea', label: '喝奶茶' },
  { code: 'wash', label: '洗漱中' },
  { code: 'commute', label: '在路上' },
  { code: 'sleepy', label: '犯困了' },
  { code: 'nap', label: '睡午觉' },
  { code: 'game', label: '打游戏' },
  { code: 'video', label: '刷视频' },
  { code: 'walk', label: '散步中' },
  { code: 'parcel', label: '取快递' },
  { code: 'workout', label: '运动中' },
  { code: 'sun', label: '晒太阳' },
  { code: 'hug', label: '想抱抱' },
  { code: 'miss', label: '想你啦' },
  { code: 'happy', label: '心情好' },
  { code: 'free', label: '空闲中' },
];

export const WISH_CATEGORY_LABELS: Record<WishCategory, string> = {
  go: '想去',
  eat: '想吃',
  watch: '想看',
  do: '想做',
};

export const WISH_CATEGORIES: WishCategory[] = ['go', 'eat', 'watch', 'do'];

function isRetryableStatus(status?: number): boolean {
  return (
    status === 409 ||
    status === 400 ||
    status === 422 ||
    status === 429 ||
    status === 502 ||
    status === 503 ||
    status === 504
  );
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseUtcMs(ts?: string | null): number {
  if (!ts) return 0;
  const parsed = Date.parse(ts);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function toShanghaiDayNumber(ms: number): number {
  return Math.floor((ms + 8 * 60 * 60 * 1000) / (24 * 60 * 60 * 1000));
}

export function isCardDueTodayOrOverdue(card: MergedCard, now: Date = new Date()): boolean {
  if (card.done || card.section === 'expired' || !card.deadline_iso) return false;
  const dateMatch = card.deadline_iso.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/);
  if (!dateMatch) return false;
  const [, y, m, d, hh, mm] = dateMatch;
  const targetMs = Date.parse(`${y}-${m}-${d}T${hh ?? '23'}:${mm ?? '59'}:00+08:00`);
  if (Number.isNaN(targetMs)) return false;
  return toShanghaiDayNumber(targetMs) <= toShanghaiDayNumber(now.getTime());
}

export function isNoteDueTodayOrOverdue(note: MergedNote, now: Date = new Date()): boolean {
  if (note.done || note.deleted || !note.remind_at) return false;
  const targetMs = Date.parse(note.remind_at);
  if (Number.isNaN(targetMs)) return false;
  return toShanghaiDayNumber(targetMs) <= toShanghaiDayNumber(now.getTime());
}

export function pruneWishTombstones(
  wishes: WishItem[],
  nowMs: number = Date.now(),
  maxAgeDays: number = 90,
): WishItem[] {
  const cutoff = nowMs - maxAgeDays * 24 * 60 * 60 * 1000;
  return wishes.filter((w) => !w.deleted || parseUtcMs(w.updated_at) >= cutoff);
}

export interface CouplePendingPatch {
  statuses: Partial<Record<PersonRole, MoodStatus>>;
  wishes: Record<string, WishItem>;
  bonks?: BonkStats | null;
}

export function emptyCouplePending(): CouplePendingPatch {
  return { statuses: {}, wishes: {}, bonks: null };
}

export function countCouplePending(pending: CouplePendingPatch): number {
  return (
    Object.keys(pending.statuses).length +
    Object.keys(pending.wishes).length +
    (pending.bonks ? 1 : 0)
  );
}

export function normalizeBonks(bonks?: BonkStats | null, today: string = getShanghaiTodayYmd()): BonkStats {
  if (!bonks || bonks.date !== today) {
    return { date: today, to_partner: 0, to_me: 0, updated_at: '' };
  }
  return {
    date: today,
    to_partner: Math.max(0, Math.floor(bonks.to_partner || 0)),
    to_me: Math.max(0, Math.floor(bonks.to_me || 0)),
    updated_at: bonks.updated_at || '',
  };
}

export function mergeBonks(
  remoteDoc: CoupleDocument | null,
  pending: CouplePendingPatch,
  today: string = getShanghaiTodayYmd(),
): BonkStats {
  const r = normalizeBonks(remoteDoc?.bonks, today);
  const l = normalizeBonks(pending.bonks, today);
  return {
    date: today,
    to_partner: Math.max(r.to_partner, l.to_partner),
    to_me: Math.max(r.to_me, l.to_me),
    updated_at: parseUtcMs(l.updated_at) >= parseUtcMs(r.updated_at) ? l.updated_at : r.updated_at,
  };
}

export function mergeStatuses(
  remoteDoc: CoupleDocument | null,
  pending: CouplePendingPatch,
): Partial<Record<PersonRole, MoodStatus>> {
  const out: Partial<Record<PersonRole, MoodStatus>> = {};
  for (const role of ['me', 'partner'] as const) {
    const r = remoteDoc?.statuses?.[role];
    const l = pending.statuses[role];
    if (l && (!r || parseUtcMs(l.updated_at) >= parseUtcMs(r.updated_at))) {
      out[role] = l;
    } else if (r) {
      out[role] = r;
    }
  }
  return out;
}

export function mergeWishes(
  remoteDoc: CoupleDocument | null,
  pending: CouplePendingPatch,
): MergedWish[] {
  const byId = new Map<string, MergedWish>();
  for (const w of remoteDoc?.wishes ?? []) {
    if (!w || !w.id) continue;
    byId.set(w.id, { ...w, pending_sync: false });
  }
  for (const [id, localWish] of Object.entries(pending.wishes)) {
    const existing = byId.get(id);
    if (!existing || parseUtcMs(localWish.updated_at) >= parseUtcMs(existing.updated_at)) {
      byId.set(id, { ...localWish, pending_sync: true });
    }
  }
  return Array.from(byId.values()).filter((w) => !w.deleted);
}

export function sortWishes(wishes: MergedWish[]): MergedWish[] {
  return [...wishes].sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    if (!a.done) {
      return parseUtcMs(b.created_at) - parseUtcMs(a.created_at);
    }
    return parseUtcMs(b.updated_at) - parseUtcMs(a.updated_at);
  });
}

export interface CoupleSyncQueueOptions {
  debounceMs?: number;
  maxRetries?: number;
  initialPending?: CouplePendingPatch;
  readRemote: () => Promise<{ data: CoupleDocument | null; sha: string | null }>;
  writeRemote: (doc: CoupleDocument, sha: string | null) => Promise<string>;
  onPendingChange?: (pending: CouplePendingPatch) => void;
  onSyncSuccess?: (doc: CoupleDocument) => void;
  onSyncError?: (error: Error) => void;
}

export class CoupleSyncQueue {
  private pending: CouplePendingPatch;
  private readonly debounceMs: number;
  private readonly maxRetries: number;
  private readonly readRemote: CoupleSyncQueueOptions['readRemote'];
  private readonly writeRemote: CoupleSyncQueueOptions['writeRemote'];
  private readonly onPendingChange?: CoupleSyncQueueOptions['onPendingChange'];
  private readonly onSyncSuccess?: CoupleSyncQueueOptions['onSyncSuccess'];
  private readonly onSyncError?: CoupleSyncQueueOptions['onSyncError'];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private inflight: Promise<void> | null = null;
  private cachedRemote: { data: CoupleDocument | null; sha: string | null } | null = null;

  constructor(options: CoupleSyncQueueOptions) {
    this.debounceMs = options.debounceMs ?? 120;
    this.maxRetries = options.maxRetries ?? 3;
    this.pending = {
      statuses: { ...(options.initialPending?.statuses ?? {}) },
      wishes: { ...(options.initialPending?.wishes ?? {}) },
      bonks: options.initialPending?.bonks ? { ...options.initialPending.bonks } : null,
    };
    this.readRemote = options.readRemote;
    this.writeRemote = options.writeRemote;
    this.onPendingChange = options.onPendingChange;
    this.onSyncSuccess = options.onSyncSuccess;
    this.onSyncError = options.onSyncError;
  }

  getPending(): CouplePendingPatch {
    return {
      statuses: { ...this.pending.statuses },
      wishes: { ...this.pending.wishes },
      bonks: this.pending.bonks ? { ...this.pending.bonks } : null,
    };
  }

  setRemoteSnapshot(data: CoupleDocument | null, sha: string | null): void {
    this.cachedRemote = { data, sha };
  }

  setStatus(role: PersonRole, status: MoodStatus): void {
    this.pending.statuses[role] = status;
    this.onPendingChange?.(this.getPending());
    this.scheduleFlush();
  }

  upsertWish(wish: WishItem): void {
    this.pending.wishes[wish.id] = wish;
    this.onPendingChange?.(this.getPending());
    this.scheduleFlush();
  }

  recordBonk(next: BonkStats): void {
    this.pending.bonks = next;
    this.onPendingChange?.(this.getPending());
    this.scheduleFlush();
  }

  scheduleFlush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flushNow().catch((err) => {
        this.onSyncError?.(err instanceof Error ? err : new Error(String(err)));
      });
    }, this.debounceMs);
  }

  async flushNow(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.inflight) {
      await this.inflight;
      if (countCouplePending(this.pending) === 0) return;
    }
    if (countCouplePending(this.pending) === 0) return;

    const run = this.executeFlushLoop();
    this.inflight = run;
    try {
      await run;
    } finally {
      this.inflight = null;
    }
  }

  private async executeFlushLoop(): Promise<void> {
    while (countCouplePending(this.pending) > 0) {
      const batch = this.getPending();
      const mergedDoc = await this.writeWithRetry(batch);

      for (const role of ['me', 'partner'] as const) {
        const sent = batch.statuses[role];
        const curr = this.pending.statuses[role];
        if (sent && curr && curr.updated_at === sent.updated_at) {
          delete this.pending.statuses[role];
        }
      }
      for (const [id, sent] of Object.entries(batch.wishes)) {
        const curr = this.pending.wishes[id];
        if (curr && curr.updated_at === sent.updated_at) {
          delete this.pending.wishes[id];
        }
      }
      if (batch.bonks && this.pending.bonks && this.pending.bonks.updated_at === batch.bonks.updated_at) {
        this.pending.bonks = null;
      }
      this.onPendingChange?.(this.getPending());
      this.onSyncSuccess?.(mergedDoc);
    }
  }

  private async writeWithRetry(batch: CouplePendingPatch): Promise<CoupleDocument> {
    let lastErr: unknown;
    for (let attempt = 1; attempt <= this.maxRetries; attempt += 1) {
      try {
        const useCache = attempt === 1 && this.cachedRemote !== null;
        const { data: remote, sha } = useCache
          ? this.cachedRemote!
          : await this.readRemote();

        const nextStatuses: Partial<Record<PersonRole, MoodStatus>> = {
          ...(remote?.statuses ?? {}),
        };
        for (const role of ['me', 'partner'] as const) {
          const localStatus = batch.statuses[role];
          if (!localStatus) continue;
          const existing = nextStatuses[role];
          if (!existing || parseUtcMs(localStatus.updated_at) >= parseUtcMs(existing.updated_at)) {
            nextStatuses[role] = localStatus;
          }
        }

        const combinedWishes = new Map<string, WishItem>();
        for (const w of remote?.wishes ?? []) {
          if (w && w.id) combinedWishes.set(w.id, w);
        }
        for (const [id, localWish] of Object.entries(batch.wishes)) {
          const existing = combinedWishes.get(id);
          if (!existing || parseUtcMs(localWish.updated_at) >= parseUtcMs(existing.updated_at)) {
            combinedWishes.set(id, localWish);
          }
        }

        const today = getShanghaiTodayYmd();
        const mergedBonks = mergeBonks(remote, batch, today);

        const nextDoc: CoupleDocument = {
          schema_version: 1,
          updated_at: new Date().toISOString(),
          statuses: nextStatuses,
          wishes: pruneWishTombstones(Array.from(combinedWishes.values())),
          bonks: mergedBonks,
        };
        const nextSha = await this.writeRemote(nextDoc, sha);
        this.cachedRemote = { data: nextDoc, sha: nextSha || null };
        return nextDoc;
      } catch (err) {
        lastErr = err;
        this.cachedRemote = null;
        const status = (err as { status?: number })?.status;
        if (!isRetryableStatus(status) || attempt >= this.maxRetries) {
          throw err;
        }
        await delay(250 * Math.pow(2, attempt - 1));
      }
    }
    throw lastErr;
  }
}
