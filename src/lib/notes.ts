import type { MergedNote, NotesDocument, NotesOwnerFilter, PersonRole, QuickNote, RemindTarget } from '../types';

export function getOtherRoleLabel(viewerRole: PersonRole): string {
  return viewerRole === 'me' ? '小姜' : '小高';
}

export function resolveDefaultRemindTarget(
  viewerRole: PersonRole,
  ownerFilter: NotesOwnerFilter,
): RemindTarget {
  if (ownerFilter === 'other') {
    return viewerRole === 'me' ? 'partner' : 'me';
  }
  return viewerRole;
}

export function resolveNoteBadgeRole(
  note: Pick<QuickNote, 'owner' | 'remind_at' | 'remind_to'>,
): 'me' | 'partner' | 'both' {
  const ownerRole: PersonRole = note.owner === 'partner' ? 'partner' : 'me';
  const target: RemindTarget = note.remind_to ?? ownerRole;
  if (target === 'both' || target === 'me' || target === 'partner') {
    return target;
  }
  return ownerRole;
}

function isRetryableStatus(status?: number): boolean {
  return status === 409 || status === 400 || status === 422 || status === 429 || status === 502 || status === 503 || status === 504;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseUtcMs(ts?: string | null): number {
  if (!ts) return 0;
  const parsed = Date.parse(ts);
  return Number.isNaN(parsed) ? 0 : parsed;
}

export function generateNoteId(): string {
  const bytes = new Uint8Array(4);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 4; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function mergeNotes(
  remoteDoc: NotesDocument | null,
  pending: Record<string, QuickNote>,
): MergedNote[] {
  const byId = new Map<string, MergedNote>();

  for (const n of remoteDoc?.notes ?? []) {
    if (!n || !n.id) continue;
    byId.set(n.id, { ...n, pending_sync: false });
  }

  for (const [id, localNote] of Object.entries(pending)) {
    const existing = byId.get(id);
    if (!existing || parseUtcMs(localNote.updated_at) >= parseUtcMs(existing.updated_at)) {
      byId.set(id, { ...localNote, pending_sync: true });
    }
  }

  return Array.from(byId.values()).filter((n) => !n.deleted);
}

export function sortQuickNotes(notes: MergedNote[]): MergedNote[] {
  return [...notes].sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    if (!a.done) {
      const aHasRem = Boolean(a.remind_at);
      const bHasRem = Boolean(b.remind_at);
      if (aHasRem !== bHasRem) return aHasRem ? -1 : 1;
      if (aHasRem && bHasRem) {
        const diff = parseUtcMs(a.remind_at) - parseUtcMs(b.remind_at);
        if (diff !== 0) return diff;
      }
      return parseUtcMs(b.created_at) - parseUtcMs(a.created_at);
    }
    return parseUtcMs(b.updated_at) - parseUtcMs(a.updated_at);
  });
}

export function pruneNoteTombstones(
  notes: QuickNote[],
  nowMs: number = Date.now(),
  maxAgeDays: number = 90,
): QuickNote[] {
  const cutoff = nowMs - maxAgeDays * 24 * 60 * 60 * 1000;
  return notes.filter((n) => !n.deleted || parseUtcMs(n.updated_at) >= cutoff);
}

export interface NoteSyncQueueOptions {
  debounceMs?: number;
  maxRetries?: number;
  initialPending?: Record<string, QuickNote>;
  readRemote: () => Promise<{ data: NotesDocument | null; sha: string | null }>;
  writeRemote: (doc: NotesDocument, sha: string | null) => Promise<string>;
  onPendingChange?: (pending: Record<string, QuickNote>) => void;
  onSyncSuccess?: (doc: NotesDocument) => void;
  onSyncError?: (error: Error) => void;
}

export class NoteSyncQueue {
  private pending: Record<string, QuickNote>;
  private readonly debounceMs: number;
  private readonly maxRetries: number;
  private readonly readRemote: NoteSyncQueueOptions['readRemote'];
  private readonly writeRemote: NoteSyncQueueOptions['writeRemote'];
  private readonly onPendingChange?: NoteSyncQueueOptions['onPendingChange'];
  private readonly onSyncSuccess?: NoteSyncQueueOptions['onSyncSuccess'];
  private readonly onSyncError?: NoteSyncQueueOptions['onSyncError'];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private inflight: Promise<void> | null = null;
  private cachedRemote: { data: NotesDocument | null; sha: string | null } | null = null;

  constructor(options: NoteSyncQueueOptions) {
    this.debounceMs = options.debounceMs ?? 120;
    this.maxRetries = options.maxRetries ?? 3;
    this.pending = { ...(options.initialPending ?? {}) };
    this.readRemote = options.readRemote;
    this.writeRemote = options.writeRemote;
    this.onPendingChange = options.onPendingChange;
    this.onSyncSuccess = options.onSyncSuccess;
    this.onSyncError = options.onSyncError;
  }

  getPending(): Record<string, QuickNote> {
    return { ...this.pending };
  }

  setRemoteSnapshot(data: NotesDocument | null, sha: string | null): void {
    this.cachedRemote = { data, sha };
  }

  upsert(note: QuickNote): void {
    this.pending[note.id] = note;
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

      for (const [id, sent] of Object.entries(batch)) {
        const current = this.pending[id];
        if (current && current.updated_at === sent.updated_at) {
          delete this.pending[id];
        }
      }
      this.onPendingChange?.(this.getPending());
      this.onSyncSuccess?.(mergedDoc);
    }
  }

  private async writeWithRetry(batch: Record<string, QuickNote>): Promise<NotesDocument> {
    let lastErr: unknown;
    for (let attempt = 1; attempt <= this.maxRetries; attempt += 1) {
      try {
        const useCache = attempt === 1 && this.cachedRemote !== null;
        const { data: remote, sha } = useCache
          ? this.cachedRemote!
          : await this.readRemote();
        const combined = new Map<string, QuickNote>();
        for (const n of remote?.notes ?? []) {
          if (n && n.id) combined.set(n.id, n);
        }
        for (const [id, localNote] of Object.entries(batch)) {
          const existing = combined.get(id);
          if (!existing || parseUtcMs(localNote.updated_at) >= parseUtcMs(existing.updated_at)) {
            combined.set(id, localNote);
          }
        }
        const nextDoc: NotesDocument = {
          schema_version: 1,
          updated_at: new Date().toISOString(),
          notes: pruneNoteTombstones(Array.from(combined.values())),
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
