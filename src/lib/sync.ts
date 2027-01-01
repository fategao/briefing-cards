import { decodeUtf8Base64 } from './gitee';
import type {
  CardTab,
  FeedDocument,
  GiteeConfig,
  MergedCard,
  PhoneCheckEntry,
  PhoneChecksDocument,
} from '../types';

function parseUtcMs(ts?: string | null): number {
  if (!ts) return 0;
  const parsed = Date.parse(ts);
  return Number.isNaN(parsed) ? 0 : parsed;
}

export function mergeCardsWithChecks(
  feed: FeedDocument,
  phoneChecks: PhoneChecksDocument | null,
  pending: Record<string, PhoneCheckEntry>,
): MergedCard[] {
  const remoteChecks = phoneChecks?.checks ?? {};

  return feed.cards.map((card) => {
    let effectiveDone = card.done;
    let effectiveTs = card.state_updated_at || '';
    let effectiveMs = parseUtcMs(effectiveTs);

    const remote = remoteChecks[card.id];
    if (remote && typeof remote.done === 'boolean') {
      const remoteMs = parseUtcMs(remote.updated_at);
      if (remoteMs > effectiveMs) {
        effectiveDone = remote.done;
        effectiveTs = remote.updated_at;
        effectiveMs = remoteMs;
      }
    }

    const localPending = pending[card.id];
    let pendingSync = false;
    if (localPending && typeof localPending.done === 'boolean') {
      const pendingMs = parseUtcMs(localPending.updated_at);
      if (pendingMs >= effectiveMs) {
        effectiveDone = localPending.done;
        effectiveTs = localPending.updated_at;
        pendingSync = true;
      }
    }

    return {
      ...card,
      done: effectiveDone,
      effective_updated_at: effectiveTs,
      pending_sync: pendingSync,
    };
  });
}

function deadlineSortKey(deadlineIso: string | null): number {
  if (!deadlineIso) return Number.POSITIVE_INFINITY;
  // Date-only strings default to end of that day in Asia/Shanghai (+08:00).
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(deadlineIso)
    ? `${deadlineIso}T23:59:59+08:00`
    : deadlineIso;
  const ms = Date.parse(normalized);
  return Number.isNaN(ms) ? Number.POSITIVE_INFINITY : ms;
}

export function sortCards(cards: MergedCard[]): MergedCard[] {
  return [...cards].sort((a, b) => {
    if (a.high_risk !== b.high_risk) {
      return a.high_risk ? -1 : 1;
    }
    const da = deadlineSortKey(a.deadline_iso);
    const db = deadlineSortKey(b.deadline_iso);
    if (da !== db) {
      return da - db;
    }
    return a.order - b.order;
  });
}

export function filterCardsByTab(cards: MergedCard[], tab: CardTab): MergedCard[] {
  if (tab === 'required') {
    return cards.filter((c) => c.section === 'required' && !c.done);
  }
  if (tab === 'optional') {
    return cards.filter((c) => c.section === 'optional' && !c.done);
  }
  return cards.filter((c) => c.done || c.section === 'expired');
}

function toShanghaiDayNumber(ms: number): number {
  const shanghaiOffsetMs = 8 * 60 * 60 * 1000;
  return Math.floor((ms + shanghaiOffsetMs) / (24 * 60 * 60 * 1000));
}

export function formatDeadlineBadge(
  deadlineIso: string | null,
  deadlineText: string,
  now: Date = new Date(),
): { label: string; tone: 'urgent' | 'soon' | 'normal' | 'overdue' } {
  if (!deadlineIso) {
    const trimmed = deadlineText.trim();
    if (!trimmed) return { label: '', tone: 'normal' };
    return {
      label: trimmed.length > 18 ? `${trimmed.slice(0, 18)}…` : trimmed,
      tone: 'normal',
    };
  }

  const dateMatch = deadlineIso.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/);
  if (!dateMatch) {
    return { label: deadlineText.slice(0, 18), tone: 'normal' };
  }

  const [, y, m, d, hh, mm] = dateMatch;
  const targetMs = Date.parse(`${y}-${m}-${d}T${hh ?? '23'}:${mm ?? '59'}:00+08:00`);
  const diffDays = toShanghaiDayNumber(targetMs) - toShanghaiDayNumber(now.getTime());
  const hm = hh && mm ? ` ${hh}:${mm}` : '';

  if (diffDays < 0) {
    return { label: `已过 ${m}-${d}`, tone: 'overdue' };
  }
  if (diffDays === 0) {
    return { label: hm ? `今天${hm}` : '今天截止', tone: 'urgent' };
  }
  if (diffDays === 1) {
    return { label: hm ? `明天${hm}` : '明天截止', tone: 'urgent' };
  }
  if (diffDays <= 3) {
    return { label: `${diffDays} 天后${hm}`, tone: 'soon' };
  }
  return { label: `${m}-${d}${hm}`, tone: 'normal' };
}

export function pruneStaleChecks(
  checks: Record<string, PhoneCheckEntry>,
  activeIds: Set<string>,
  nowMs: number = Date.now(),
  maxAgeDays: number = 90,
): Record<string, PhoneCheckEntry> {
  const cutoffMs = nowMs - maxAgeDays * 24 * 60 * 60 * 1000;
  const result: Record<string, PhoneCheckEntry> = {};
  for (const [id, entry] of Object.entries(checks)) {
    if (activeIds.has(id)) {
      result[id] = entry;
      continue;
    }
    const ts = parseUtcMs(entry.updated_at);
    if (ts >= cutoffMs) {
      result[id] = entry;
    }
  }
  return result;
}

export function parseSetupHash(hash: string): Partial<GiteeConfig> | null {
  if (!hash || !hash.startsWith('#setup=')) return null;
  const raw = hash.slice('#setup='.length).trim();
  if (!raw) return null;
  try {
    const stdB64 = raw.replace(/-/g, '+').replace(/_/g, '/');
    const pad = stdB64.length % 4 === 0 ? '' : '='.repeat(4 - (stdB64.length % 4));
    const parsed = JSON.parse(decodeUtf8Base64(stdB64 + pad)) as Record<string, unknown>;
    const cfg: Partial<GiteeConfig> = {};
    if (typeof parsed.owner === 'string' && parsed.owner.trim()) cfg.owner = parsed.owner.trim();
    if (typeof parsed.repo === 'string' && parsed.repo.trim()) cfg.repo = parsed.repo.trim();
    if (typeof parsed.branch === 'string' && parsed.branch.trim()) cfg.branch = parsed.branch.trim();
    if (typeof parsed.token === 'string' && parsed.token.trim()) cfg.token = parsed.token.trim();
    if (parsed.role === 'me' || parsed.role === 'partner') cfg.role = parsed.role;
    return cfg.token ? cfg : null;
  } catch {
    return null;
  }
}

export interface CheckSyncQueueOptions {
  debounceMs?: number;
  maxRetries?: number;
  initialPending?: Record<string, PhoneCheckEntry>;
  readRemote: () => Promise<{ data: PhoneChecksDocument | null; sha: string | null }>;
  writeRemote: (doc: PhoneChecksDocument, sha: string | null) => Promise<string>;
  getActiveIds: () => Set<string>;
  onPendingChange?: (pending: Record<string, PhoneCheckEntry>) => void;
  onSyncSuccess?: (doc: PhoneChecksDocument) => void;
  onSyncError?: (error: Error) => void;
}

export class CheckSyncQueue {
  private pending: Record<string, PhoneCheckEntry>;
  private readonly debounceMs: number;
  private readonly maxRetries: number;
  private readonly readRemote: CheckSyncQueueOptions['readRemote'];
  private readonly writeRemote: CheckSyncQueueOptions['writeRemote'];
  private readonly getActiveIds: CheckSyncQueueOptions['getActiveIds'];
  private readonly onPendingChange?: CheckSyncQueueOptions['onPendingChange'];
  private readonly onSyncSuccess?: CheckSyncQueueOptions['onSyncSuccess'];
  private readonly onSyncError?: CheckSyncQueueOptions['onSyncError'];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private inflight: Promise<void> | null = null;
  private cachedRemote: { data: PhoneChecksDocument | null; sha: string | null } | null = null;

  constructor(options: CheckSyncQueueOptions) {
    this.debounceMs = options.debounceMs ?? 120;
    this.maxRetries = options.maxRetries ?? 3;
    this.pending = { ...(options.initialPending ?? {}) };
    this.readRemote = options.readRemote;
    this.writeRemote = options.writeRemote;
    this.getActiveIds = options.getActiveIds;
    this.onPendingChange = options.onPendingChange;
    this.onSyncSuccess = options.onSyncSuccess;
    this.onSyncError = options.onSyncError;
  }

  getPending(): Record<string, PhoneCheckEntry> {
    return { ...this.pending };
  }

  setRemoteSnapshot(data: PhoneChecksDocument | null, sha: string | null): void {
    this.cachedRemote = { data, sha };
  }

  enqueue(cardId: string, done: boolean, updatedAt: string = new Date().toISOString()): void {
    this.pending[cardId] = { done, updated_at: updatedAt };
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
      if (Object.keys(this.pending).length === 0) return;
    }
    if (Object.keys(this.pending).length === 0) return;

    const run = this.executeFlushLoop();
    this.inflight = run;
    try {
      await run;
    } finally {
      this.inflight = null;
    }
  }

  private async executeFlushLoop(): Promise<void> {
    while (Object.keys(this.pending).length > 0) {
      const batch = { ...this.pending };
      const mergedDoc = await this.writeWithRetry(batch);

      // Remove only entries not superseded by an even newer user tap during flight.
      for (const [id, sent] of Object.entries(batch)) {
        const current = this.pending[id];
        if (current && current.updated_at === sent.updated_at && current.done === sent.done) {
          delete this.pending[id];
        }
      }
      this.onPendingChange?.(this.getPending());
      this.onSyncSuccess?.(mergedDoc);
    }
  }

  private async writeWithRetry(batch: Record<string, PhoneCheckEntry>): Promise<PhoneChecksDocument> {
    let lastErr: unknown;
    for (let attempt = 1; attempt <= this.maxRetries; attempt += 1) {
      try {
        const useCache = attempt === 1 && this.cachedRemote !== null;
        const { data: remote, sha } = useCache
          ? this.cachedRemote!
          : await this.readRemote();
        const combined: Record<string, PhoneCheckEntry> = { ...(remote?.checks ?? {}) };

        for (const [id, entry] of Object.entries(batch)) {
          const existing = combined[id];
          if (!existing || parseUtcMs(entry.updated_at) >= parseUtcMs(existing.updated_at)) {
            combined[id] = entry;
          }
        }

        const pruned = pruneStaleChecks(combined, this.getActiveIds());
        const nextDoc: PhoneChecksDocument = {
          schema_version: 1,
          updated_at: new Date().toISOString(),
          checks: pruned,
        };
        const nextSha = await this.writeRemote(nextDoc, sha);
        this.cachedRemote = { data: nextDoc, sha: nextSha || null };
        return nextDoc;
      } catch (err) {
        lastErr = err;
        this.cachedRemote = null;
        const status = (err as { status?: number })?.status;
        const isRetryable =
          status === 409 ||
          status === 400 ||
          status === 422 ||
          status === 429 ||
          status === 502 ||
          status === 503 ||
          status === 504;
        if (!isRetryable || attempt >= this.maxRetries) {
          throw err;
        }
        await new Promise((resolve) => setTimeout(resolve, 250 * Math.pow(2, attempt - 1)));
      }
    }
    throw lastErr;
  }
}
