import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { CardList } from './components/CardList';
import {
  InboxIcon,
  NoteIcon,
  PlusIcon,
  RefreshIcon,
  SettingsIcon,
  TodayIcon,
  WishIcon,
} from './components/Icons';
import { CoupleMascot } from './components/CoupleMascot';
import { MoodStrip } from './components/MoodStrip';
import { NoteEditorModal } from './components/NoteEditorModal';
import { NotesView } from './components/NotesView';
import { SetupView } from './components/SetupView';
import { TodayView } from './components/TodayView';
import { WarningBanner } from './components/WarningBanner';
import { WishEditorModal } from './components/WishEditorModal';
import { WishesView } from './components/WishesView';
import { DEMO_COUPLE, DEMO_FEED, DEMO_NOTES } from './lib/demoData';
import {
  countCouplePending,
  CoupleSyncQueue,
  emptyCouplePending,
  isCardDueTodayOrOverdue,
  isNoteDueTodayOrOverdue,
  mergeBonks,
  mergeStatuses,
  mergeWishes,
  sortWishes,
  type CouplePendingPatch,
} from './lib/couple';
import { fetchGiteeJson, writeGiteeJson } from './lib/gitee';
import {
  generateNoteId,
  mergeNotes,
  NoteSyncQueue,
  resolveDefaultRemindTarget,
  resolveNoteBadgeRole,
  sortQuickNotes,
} from './lib/notes';
import { computeSnoozeIso, getShanghaiTodayYmd } from './lib/reminders';
import {
  checkNativeApkUpdate,
  downloadAndInstallNativeApk,
  getNativeAlarmPermissionGranted,
  isNativeApp,
  requestNativeAlarmPermission,
  sendTestNativeAlarm,
  syncNativeAlarms,
  syncNativeAppIcon,
  type NativeApkUpdateInfo,
} from './lib/nativeAlarms';
import {
  CheckSyncQueue,
  filterCardsByTab,
  mergeCardsWithChecks,
  parseSetupHash,
  sortCards,
} from './lib/sync';
import type {
  AppSpace,
  CardTab,
  CoupleDocument,
  FeedDocument,
  GiteeConfig,
  MergedCard,
  MergedNote,
  MergedWish,
  MoodStatus,
  NotesDocument,
  NotesOwnerFilter,
  NotesTab,
  PersonRole,
  PhoneCheckEntry,
  PhoneChecksDocument,
  QuickNote,
  RemindTarget,
  WishCategory,
  WishCategoryFilter,
  WishItem,
  WishTab,
} from './types';

const STORAGE_KEYS = {
  config: 'briefing_cards_config_v1',
  feed: 'briefing_cards_feed_v1',
  checks: 'briefing_cards_checks_v1',
  pending: 'briefing_cards_pending_v1',
  notesDoc: 'briefing_cards_notes_v1',
  pendingNotes: 'briefing_cards_pending_notes_v1',
  coupleDoc: 'briefing_cards_couple_v1',
  pendingCouple: 'briefing_cards_pending_couple_v1',
  space: 'briefing_cards_space_v1',
} as const;

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeStorage(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors in restricted WebViews.
  }
}

function isDemoMode(): boolean {
  try {
    return new URLSearchParams(window.location.search).get('demo') === '1';
  } catch {
    return false;
  }
}

function loadInitialConfig(): GiteeConfig | null {
  try {
    const fromHash = parseSetupHash(window.location.hash);
    if (fromHash && fromHash.token) {
      const merged: GiteeConfig = {
        owner: fromHash.owner || 'ghostwfdaefd',
        repo: fromHash.repo || 'wiki',
        branch: fromHash.branch || 'cards-data',
        token: fromHash.token,
        role: fromHash.role || 'me',
      };
      writeStorage(STORAGE_KEYS.config, merged);
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
      return merged;
    }
  } catch {
    // Ignore malformed location hash.
  }
  const saved = readStorage<GiteeConfig | null>(STORAGE_KEYS.config, null);
  return saved && saved.token ? saved : null;
}

function triggerHaptic(): void {
  try {
    if (
      typeof navigator !== 'undefined' &&
      typeof navigator.vibrate === 'function' &&
      (!('userActivation' in navigator) || navigator.userActivation.hasBeenActive)
    ) {
      navigator.vibrate(8);
    }
  } catch {
    // Ignore unsupported vibration API.
  }
}

type ToastInput =
  | { kind: 'card'; cardId: string; previousDone: boolean; message: string }
  | { kind: 'note'; previousNote: QuickNote; message: string }
  | { kind: 'wish'; previousWish: WishItem; message: string }
  | { kind: 'info'; message: string };

type ToastState = ToastInput & { key: number };

export function App() {
  const demo = useMemo(() => isDemoMode(), []);
  const [config, setConfig] = useState<GiteeConfig | null>(() => (demo ? null : loadInitialConfig()));
  const [showSettings, setShowSettings] = useState(false);

  const [space, setSpace] = useState<AppSpace>(() =>
    demo ? 'briefing' : readStorage<AppSpace>(STORAGE_KEYS.space, 'briefing'),
  );

  // Briefing state
  const [feed, setFeed] = useState<FeedDocument | null>(() =>
    demo ? DEMO_FEED : readStorage<FeedDocument | null>(STORAGE_KEYS.feed, null),
  );
  const [phoneChecks, setPhoneChecks] = useState<PhoneChecksDocument | null>(() =>
    demo ? null : readStorage<PhoneChecksDocument | null>(STORAGE_KEYS.checks, null),
  );
  const [pending, setPending] = useState<Record<string, PhoneCheckEntry>>(() =>
    demo ? {} : readStorage<Record<string, PhoneCheckEntry>>(STORAGE_KEYS.pending, {}),
  );
  const [tab, setTab] = useState<CardTab>('required');

  // Quick Notes state
  const [notesDoc, setNotesDoc] = useState<NotesDocument | null>(() =>
    demo ? DEMO_NOTES : readStorage<NotesDocument | null>(STORAGE_KEYS.notesDoc, null),
  );
  const [pendingNotes, setPendingNotes] = useState<Record<string, QuickNote>>(() =>
    demo ? {} : readStorage<Record<string, QuickNote>>(STORAGE_KEYS.pendingNotes, {}),
  );
  const [notesTab, setNotesTab] = useState<NotesTab>('open');
  const [ownerFilter, setOwnerFilter] = useState<NotesOwnerFilter>('all');
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingNote, setEditingNote] = useState<QuickNote | null>(null);

  // Couple state (mood stickers + wishlist)
  const [coupleDoc, setCoupleDoc] = useState<CoupleDocument | null>(() =>
    demo ? DEMO_COUPLE : readStorage<CoupleDocument | null>(STORAGE_KEYS.coupleDoc, null),
  );
  const [pendingCouple, setPendingCouple] = useState<CouplePendingPatch>(() =>
    demo ? emptyCouplePending() : readStorage<CouplePendingPatch>(STORAGE_KEYS.pendingCouple, emptyCouplePending()),
  );
  const [wishTab, setWishTab] = useState<WishTab>('open');
  const [wishCategoryFilter, setWishCategoryFilter] = useState<WishCategoryFilter>('all');
  const [wishEditorOpen, setWishEditorOpen] = useState(false);
  const [editingWish, setEditingWish] = useState<WishItem | null>(null);

  // Native alarm & in-app update state
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushError, setPushError] = useState('');
  const [nativeAlarmCount, setNativeAlarmCount] = useState<number>(0);
  const [apkUpdate, setApkUpdate] = useState<NativeApkUpdateInfo | null>(null);
  const [apkUpdating, setApkUpdating] = useState(false);

  const [loading, setLoading] = useState(false);
  const [syncError, setSyncError] = useState('');
  const [toast, setToast] = useState<ToastState | null>(null);

  const [indicator, setIndicator] = useState<{ x: number; w: number; ready: boolean }>({
    x: 3,
    w: 0,
    ready: false,
  });

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastSeqRef = useRef<number>(0);
  const lastRefreshRef = useRef<number>(0);
  const refreshInflightRef = useRef<boolean>(false);
  const spaceRef = useRef<AppSpace>(space);
  const activeIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    spaceRef.current = space;
  }, [space]);
  const tabGroupRef = useRef<HTMLDivElement | null>(null);
  const tabBtnRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const allCards = useMemo(() => {
    if (!feed) return [];
    return sortCards(mergeCardsWithChecks(feed, phoneChecks, pending));
  }, [feed, phoneChecks, pending]);

  const requiredCards = useMemo(() => filterCardsByTab(allCards, 'required'), [allCards]);
  const optionalCards = useMemo(() => filterCardsByTab(allCards, 'optional'), [allCards]);
  const doneCards = useMemo(() => filterCardsByTab(allCards, 'done'), [allCards]);

  const viewerRole: PersonRole = demo ? 'me' : config?.role ?? 'me';

  const allNotes = useMemo(
    () => sortQuickNotes(mergeNotes(notesDoc, pendingNotes)),
    [notesDoc, pendingNotes],
  );
  const openNotes = useMemo(() => allNotes.filter((n) => !n.done), [allNotes]);
  const doneNotes = useMemo(() => allNotes.filter((n) => n.done), [allNotes]);

  const coupleStatuses = useMemo(
    () => mergeStatuses(coupleDoc, pendingCouple),
    [coupleDoc, pendingCouple],
  );
  const coupleBonks = useMemo(
    () => mergeBonks(coupleDoc, pendingCouple),
    [coupleDoc, pendingCouple],
  );
  const allWishes = useMemo(
    () => sortWishes(mergeWishes(coupleDoc, pendingCouple)),
    [coupleDoc, pendingCouple],
  );
  const openWishes = useMemo(() => allWishes.filter((w) => !w.done), [allWishes]);
  const doneWishes = useMemo(() => allWishes.filter((w) => w.done), [allWishes]);

  const todayCards = useMemo(
    () => allCards.filter((c) => isCardDueTodayOrOverdue(c)),
    [allCards],
  );
  const todayNotes = useMemo(
    () => openNotes.filter((n) => isNoteDueTodayOrOverdue(n)),
    [openNotes],
  );
  const todayCount = todayCards.length + todayNotes.length;

  useEffect(() => {
    activeIdsRef.current = new Set((feed?.cards ?? []).map((c) => c.id));
  }, [feed]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const nativeApp = useMemo(() => isNativeApp(), []);

  const refreshNativeStatus = useCallback(() => {
    if (demo || !nativeApp) return;
    void getNativeAlarmPermissionGranted().then((ok) => {
      setPushSubscribed(ok);
    });
    void checkNativeApkUpdate().then((info) => {
      if (info) setApkUpdate(info);
    });
  }, [demo, nativeApp]);

  useEffect(() => {
    refreshNativeStatus();
  }, [refreshNativeStatus]);

  useEffect(() => {
    if (demo || !nativeApp || !config) return;
    void syncNativeAppIcon(viewerRole);
  }, [demo, nativeApp, config, viewerRole]);

  useEffect(() => {
    if (demo || !nativeApp) return;
    void syncNativeAlarms(openNotes, viewerRole)
      .then((count) => setNativeAlarmCount(count))
      .catch(() => undefined);
  }, [demo, nativeApp, openNotes, viewerRole, pushSubscribed]);

  const showSetup = !demo && (!config || showSettings);
  const activeSubTabKey =
    space === 'briefing'
      ? `b:${tab}`
      : space === 'notes'
        ? `n:${notesTab}`
        : space === 'wishes'
          ? `w:${wishTab}`
          : '';

  useLayoutEffect(() => {
    if (showSetup) return;
    const measure = () => {
      const group = tabGroupRef.current;
      const btn = tabBtnRefs.current[activeSubTabKey];
      if (!group || !btn) return;
      const x = btn.offsetLeft;
      const w = btn.offsetWidth;
      setIndicator((prev) => (prev.x === x && prev.w === w && prev.ready ? prev : { x, w, ready: true }));
    };
    measure();
    const group = tabGroupRef.current;
    if (!group || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(group);
    return () => observer.disconnect();
  }, [
    activeSubTabKey,
    requiredCards.length,
    optionalCards.length,
    doneCards.length,
    openNotes.length,
    doneNotes.length,
    openWishes.length,
    doneWishes.length,
    showSetup,
  ]);

  const checkQueue = useMemo(() => {
    if (demo || !config) return null;
    return new CheckSyncQueue({
      debounceMs: 120,
      maxRetries: 3,
      initialPending: readStorage<Record<string, PhoneCheckEntry>>(STORAGE_KEYS.pending, {}),
      readRemote: () => fetchGiteeJson<PhoneChecksDocument>(config, 'phone-checks.json'),
      writeRemote: (doc, sha) =>
        writeGiteeJson(config, 'phone-checks.json', doc, 'sync: phone card checkmarks', sha),
      getActiveIds: () => activeIdsRef.current,
      onPendingChange: (nextPending) => {
        setPending(nextPending);
        writeStorage(STORAGE_KEYS.pending, nextPending);
      },
      onSyncSuccess: (doc) => {
        setPhoneChecks(doc);
        writeStorage(STORAGE_KEYS.checks, doc);
        setSyncError('');
      },
      onSyncError: (err) => {
        setSyncError(`勾选暂存本地，待联网重试（${err.message.slice(0, 60)}）`);
      },
    });
  }, [config, demo]);

  const noteQueue = useMemo(() => {
    if (demo || !config) return null;
    return new NoteSyncQueue({
      debounceMs: 120,
      maxRetries: 3,
      initialPending: readStorage<Record<string, QuickNote>>(STORAGE_KEYS.pendingNotes, {}),
      readRemote: () => fetchGiteeJson<NotesDocument>(config, 'notes.json'),
      writeRemote: (doc, sha) =>
        writeGiteeJson(config, 'notes.json', doc, 'sync: phone quick notes', sha),
      onPendingChange: (nextPending) => {
        setPendingNotes(nextPending);
        writeStorage(STORAGE_KEYS.pendingNotes, nextPending);
      },
      onSyncSuccess: (doc) => {
        setNotesDoc(doc);
        writeStorage(STORAGE_KEYS.notesDoc, doc);
        setSyncError('');
      },
      onSyncError: (err) => {
        setSyncError(`随记暂存本地，待联网重试（${err.message.slice(0, 60)}）`);
      },
    });
  }, [config, demo]);

  const coupleQueue = useMemo(() => {
    if (demo || !config) return null;
    return new CoupleSyncQueue({
      debounceMs: 120,
      maxRetries: 3,
      initialPending: readStorage<CouplePendingPatch>(STORAGE_KEYS.pendingCouple, emptyCouplePending()),
      readRemote: () => fetchGiteeJson<CoupleDocument>(config, 'couple.json'),
      writeRemote: (doc, sha) =>
        writeGiteeJson(config, 'couple.json', doc, 'sync: couple status and wishes', sha),
      onPendingChange: (nextPending) => {
        setPendingCouple(nextPending);
        writeStorage(STORAGE_KEYS.pendingCouple, nextPending);
      },
      onSyncSuccess: (doc) => {
        setCoupleDoc(doc);
        writeStorage(STORAGE_KEYS.coupleDoc, doc);
        setSyncError('');
      },
      onSyncError: (err) => {
        setSyncError(`状态/心愿暂存本地，待联网重试（${err.message.slice(0, 60)}）`);
      },
    });
  }, [config, demo]);

  const refreshFromRemote = useCallback(async (opts?: { activeOnly?: boolean }) => {
    if (demo || !config || refreshInflightRef.current) return;
    refreshInflightRef.current = true;
    setLoading(true);
    setSyncError('');
    try {
      const flushTasks: Promise<unknown>[] = [];
      if (checkQueue && Object.keys(checkQueue.getPending()).length > 0) {
        flushTasks.push(checkQueue.flushNow().catch(() => undefined));
      }
      if (noteQueue && Object.keys(noteQueue.getPending()).length > 0) {
        flushTasks.push(noteQueue.flushNow().catch(() => undefined));
      }
      if (coupleQueue && countCouplePending(coupleQueue.getPending()) > 0) {
        flushTasks.push(coupleQueue.flushNow().catch(() => undefined));
      }
      if (flushTasks.length > 0) {
        await Promise.all(flushTasks);
      }

      const activeOnly = Boolean(opts?.activeOnly);
      const tasks: Promise<void>[] = [];

      const loadNotes = () =>
        fetchGiteeJson<NotesDocument>(config, 'notes.json').then((notesRes) => {
          noteQueue?.setRemoteSnapshot(notesRes.data, notesRes.sha);
          if (notesRes.data) {
            setNotesDoc(notesRes.data);
            writeStorage(STORAGE_KEYS.notesDoc, notesRes.data);
          }
        });

      const loadFeed = () =>
        fetchGiteeJson<FeedDocument>(config, 'feed.json').then((feedRes) => {
          if (feedRes.data) {
            setFeed(feedRes.data);
            writeStorage(STORAGE_KEYS.feed, feedRes.data);
          }
        });

      const loadChecks = () =>
        fetchGiteeJson<PhoneChecksDocument>(config, 'phone-checks.json').then((checksRes) => {
          checkQueue?.setRemoteSnapshot(checksRes.data, checksRes.sha);
          if (checksRes.data) {
            setPhoneChecks(checksRes.data);
            writeStorage(STORAGE_KEYS.checks, checksRes.data);
          }
        });

      const loadCouple = () =>
        fetchGiteeJson<CoupleDocument>(config, 'couple.json').then((coupleRes) => {
          coupleQueue?.setRemoteSnapshot(coupleRes.data, coupleRes.sha);
          if (coupleRes.data) {
            setCoupleDoc(coupleRes.data);
            writeStorage(STORAGE_KEYS.coupleDoc, coupleRes.data);
          }
        });

      const cur = spaceRef.current;
      if (cur === 'notes') {
        tasks.push(loadNotes(), loadCouple());
        if (!activeOnly) tasks.push(loadFeed(), loadChecks());
      } else if (cur === 'wishes') {
        tasks.push(loadCouple());
        if (!activeOnly) tasks.push(loadFeed(), loadChecks(), loadNotes());
      } else if (cur === 'today') {
        tasks.push(loadFeed(), loadChecks(), loadNotes(), loadCouple());
      } else {
        tasks.push(loadFeed(), loadChecks());
        if (!activeOnly) tasks.push(loadNotes(), loadCouple());
      }

      const results = await Promise.allSettled(tasks);
      const firstRejected = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
      if (firstRejected) {
        throw firstRejected.reason;
      }
      lastRefreshRef.current = Date.now();
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : '拉取远端数据失败，当前展示本地缓存');
    } finally {
      refreshInflightRef.current = false;
      setLoading(false);
    }
  }, [checkQueue, config, coupleQueue, demo, noteQueue]);

  useEffect(() => {
    if (!demo && config) {
      void refreshFromRemote();
    }
  }, [config, demo, refreshFromRemote]);

  useEffect(() => {
    if (demo || !config) return;
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        refreshNativeStatus();
        if (Date.now() - lastRefreshRef.current > 10_000) {
          void refreshFromRemote({ activeOnly: true });
        }
      }
    };
    const onOnline = () => {
      void refreshFromRemote();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
    };
  }, [config, demo, refreshFromRemote, refreshNativeStatus]);

  const showToast = useCallback((next: ToastInput) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastSeqRef.current += 1;
    setToast({ ...next, key: toastSeqRef.current });
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
    }, 3500);
  }, []);

  const handleToggleCardDone = useCallback(
    (card: MergedCard) => {
      // Partner role is read-only: never mutate card completion state.
      if (viewerRole === 'partner') return;
      const nextDone = !card.done;
      const ts = new Date().toISOString();
      triggerHaptic();

      if (demo) {
        setPending((prev) => ({
          ...prev,
          [card.id]: { done: nextDone, updated_at: ts },
        }));
      } else if (checkQueue) {
        checkQueue.enqueue(card.id, nextDone, ts);
      }

      showToast({
        kind: 'card',
        cardId: card.id,
        previousDone: card.done,
        message: nextDone ? '已标记完成' : '已恢复为未完成',
      });
    },
    [checkQueue, demo, showToast, viewerRole],
  );

  const commitNoteMutation = useCallback(
    (nextNote: QuickNote) => {
      if (demo) {
        setPendingNotes((prev) => ({ ...prev, [nextNote.id]: nextNote }));
      } else if (noteQueue) {
        noteQueue.upsert(nextNote);
      }
    },
    [demo, noteQueue],
  );

  const handleSaveNote = useCallback(
    (draft: { title: string; body: string; remind_at: string | null; remind_to: RemindTarget }) => {
      const nowIso = new Date().toISOString();
      const resolvedOwner: PersonRole =
        draft.remind_to === 'me' || draft.remind_to === 'partner'
          ? draft.remind_to
          : editingNote?.owner ?? viewerRole;
      const nextNote: QuickNote = editingNote
        ? {
            ...editingNote,
            title: draft.title,
            body: draft.body,
            remind_at: draft.remind_at,
            remind_to: draft.remind_to,
            owner: resolvedOwner,
            updated_at: nowIso,
          }
        : {
            id: generateNoteId(),
            title: draft.title,
            body: draft.body,
            remind_at: draft.remind_at,
            remind_to: draft.remind_to,
            owner: resolvedOwner,
            done: false,
            deleted: false,
            created_at: nowIso,
            updated_at: nowIso,
          };

      triggerHaptic();
      commitNoteMutation(nextNote);
      setEditorOpen(false);
      setEditingNote(null);

      showToast({
        kind: 'info',
        message: editingNote ? '随记已更新' : '已记下一条随记',
      });
    },
    [commitNoteMutation, editingNote, showToast, viewerRole],
  );

  const handleToggleNoteDone = useCallback(
    (note: MergedNote) => {
      const nowIso = new Date().toISOString();
      const { pending_sync: _ignored, ...prevSnapshot } = note;
      const updated: QuickNote = {
        ...prevSnapshot,
        done: !note.done,
        updated_at: nowIso,
      };
      triggerHaptic();
      commitNoteMutation(updated);
      showToast({
        kind: 'note',
        previousNote: prevSnapshot,
        message: updated.done ? '随记已标记完成' : '随记已恢复为待办',
      });
    },
    [commitNoteMutation, showToast],
  );

  const handleDeleteNote = useCallback(
    (note: QuickNote) => {
      const nowIso = new Date().toISOString();
      const prevSnapshot: QuickNote = { ...note };
      commitNoteMutation({ ...note, deleted: true, updated_at: nowIso });
      setEditorOpen(false);
      setEditingNote(null);
      showToast({
        kind: 'note',
        previousNote: prevSnapshot,
        message: '已删除随记',
      });
    },
    [commitNoteMutation, showToast],
  );

  const handleSnoozeNote = useCallback(
    (note: MergedNote, mode: '1h' | 'tomorrow9') => {
      const nowIso = new Date().toISOString();
      const { pending_sync: _ignored, ...prevSnapshot } = note;
      const nextRemindAt = computeSnoozeIso(mode);
      commitNoteMutation({
        ...prevSnapshot,
        remind_at: nextRemindAt,
        updated_at: nowIso,
      });
      triggerHaptic();
      showToast({
        kind: 'note',
        previousNote: prevSnapshot,
        message: mode === '1h' ? '已推迟 1 小时提醒' : '已顺延到明天 09:00',
      });
    },
    [commitNoteMutation, showToast],
  );

  const commitWishMutation = useCallback(
    (nextWish: WishItem) => {
      if (demo) {
        setPendingCouple((prev) => ({
          ...prev,
          wishes: { ...prev.wishes, [nextWish.id]: nextWish },
        }));
      } else if (coupleQueue) {
        coupleQueue.upsertWish(nextWish);
      }
    },
    [coupleQueue, demo],
  );

  const handleUpdateMyStatus = useCallback(
    (status: MoodStatus) => {
      triggerHaptic();
      if (demo) {
        setPendingCouple((prev) => ({
          ...prev,
          statuses: { ...prev.statuses, [viewerRole]: status },
        }));
      } else if (coupleQueue) {
        coupleQueue.setStatus(viewerRole, status);
      }
      showToast({ kind: 'info', message: `已更新状态：${status.label}` });
    },
    [coupleQueue, demo, showToast, viewerRole],
  );

  const handleBonkPartner = useCallback(() => {
    const today = getShanghaiTodayYmd();
    const cur = mergeBonks(coupleDoc, pendingCouple, today);
    const next = {
      date: today,
      to_partner: viewerRole === 'me' ? cur.to_partner + 1 : cur.to_partner,
      to_me: viewerRole === 'partner' ? cur.to_me + 1 : cur.to_me,
      updated_at: new Date().toISOString(),
    };
    if (demo) {
      setPendingCouple((prev) => ({ ...prev, bonks: next }));
    } else if (coupleQueue) {
      coupleQueue.recordBonk(next);
    }
  }, [coupleDoc, coupleQueue, demo, pendingCouple, viewerRole]);

  const handleSaveWish = useCallback(
    (draft: { title: string; category: WishCategory; note: string }) => {
      const nowIso = new Date().toISOString();
      const nextWish: WishItem = editingWish
        ? {
            ...editingWish,
            title: draft.title,
            category: draft.category,
            note: draft.note,
            updated_at: nowIso,
          }
        : {
            id: generateNoteId(),
            title: draft.title,
            category: draft.category,
            note: draft.note,
            done: false,
            done_at: null,
            deleted: false,
            created_by: viewerRole,
            created_at: nowIso,
            updated_at: nowIso,
          };
      triggerHaptic();
      commitWishMutation(nextWish);
      setWishEditorOpen(false);
      setEditingWish(null);
      showToast({ kind: 'info', message: editingWish ? '心愿已更新' : '已记下一个心愿' });
    },
    [commitWishMutation, editingWish, showToast, viewerRole],
  );

  const handleToggleWishDone = useCallback(
    (wish: MergedWish) => {
      const nowIso = new Date().toISOString();
      const { pending_sync: _ignored, ...prevSnapshot } = wish;
      const nextDone = !wish.done;
      commitWishMutation({
        ...prevSnapshot,
        done: nextDone,
        done_at: nextDone ? getShanghaiTodayYmd() : null,
        updated_at: nowIso,
      });
      triggerHaptic();
      showToast({
        kind: 'wish',
        previousWish: prevSnapshot,
        message: nextDone ? '心愿已实现 ✨' : '已恢复为待实现心愿',
      });
    },
    [commitWishMutation, showToast],
  );

  const handleDeleteWish = useCallback(
    (wish: WishItem) => {
      const nowIso = new Date().toISOString();
      const prevSnapshot: WishItem = { ...wish };
      commitWishMutation({ ...wish, deleted: true, updated_at: nowIso });
      setWishEditorOpen(false);
      setEditingWish(null);
      showToast({
        kind: 'wish',
        previousWish: prevSnapshot,
        message: '已删除心愿',
      });
    },
    [commitWishMutation, showToast],
  );

  const handleUndo = useCallback(() => {
    if (!toast) return;
    const ts = new Date().toISOString();
    triggerHaptic();
    if (toast.kind === 'card') {
      if (demo) {
        setPending((prev) => ({
          ...prev,
          [toast.cardId]: { done: toast.previousDone, updated_at: ts },
        }));
      } else if (checkQueue) {
        checkQueue.enqueue(toast.cardId, toast.previousDone, ts);
      }
    } else if (toast.kind === 'note') {
      commitNoteMutation({ ...toast.previousNote, updated_at: ts });
    } else if (toast.kind === 'wish') {
      commitWishMutation({ ...toast.previousWish, updated_at: ts });
    }
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast(null);
  }, [checkQueue, commitNoteMutation, commitWishMutation, demo, toast]);

  const handleEnableBackgroundPush = async (): Promise<{ ok: boolean; message: string }> => {
    if (!nativeApp || pushBusy) return { ok: false, message: '' };
    setPushBusy(true);
    setPushError('');
    try {
      const granted = await requestNativeAlarmPermission();
      if (!granted) {
        const msg = '未授予通知权限，请在系统设置中开启「近期待办」的通知与声音';
        setPushError(msg);
        showToast({ kind: 'info', message: msg });
        return { ok: false, message: msg };
      }
      setPushSubscribed(true);
      const count = await syncNativeAlarms(openNotes, viewerRole);
      setNativeAlarmCount(count);
      const okMsg = `本地系统闹钟已开启（已挂起 ${count} 个提醒）`;
      showToast({ kind: 'info', message: okMsg });
      return { ok: true, message: okMsg };
    } catch (err) {
      const msg = err instanceof Error ? err.message : '开启本地闹钟失败';
      setPushError(msg);
      return { ok: false, message: msg };
    } finally {
      setPushBusy(false);
    }
  };

  const handleTestBackgroundPush = async (): Promise<{ ok: boolean; message: string }> => {
    if (!nativeApp || pushBusy) return { ok: false, message: '' };
    setPushBusy(true);
    try {
      const res = await sendTestNativeAlarm();
      let count = nativeAlarmCount;
      if (res.ok) {
        setPushSubscribed(true);
        count = await syncNativeAlarms(openNotes, viewerRole).catch(() => 0);
        setNativeAlarmCount(count);
      }
      const msg = res.ok
        ? `3 秒后触发测试闹钟（已挂起 ${count} 个待办闹钟）`
        : res.error || '测试闹钟失败';
      showToast({ kind: 'info', message: msg });
      return { ok: res.ok, message: msg };
    } finally {
      setPushBusy(false);
    }
  };

  const switchSpace = (next: AppSpace) => {
    setSpace(next);
    if (!demo) writeStorage(STORAGE_KEYS.space, next);
  };

  if (showSetup) {
    return (
      <SetupView
        initialConfig={config}
        pushAvailable={nativeApp}
        isNativeApp={nativeApp}
        nativeAlarmCount={nativeAlarmCount}
        pushSubscribed={pushSubscribed}
        pushBusy={pushBusy}
        onEnablePush={handleEnableBackgroundPush}
        onTestPush={handleTestBackgroundPush}
        onSave={(cfg) => {
          writeStorage(STORAGE_KEYS.config, cfg);
          setConfig(cfg);
          setShowSettings(false);
        }}
        onCancel={config ? () => setShowSettings(false) : undefined}
      />
    );
  }

  const visibleCards = tab === 'required' ? requiredCards : tab === 'optional' ? optionalCards : doneCards;
  const tabNotes = notesTab === 'open' ? openNotes : doneNotes;
  const visibleNotes = tabNotes.filter((n) => {
    const badgeRole = resolveNoteBadgeRole(n);
    if (badgeRole === 'both') return true;
    if (ownerFilter === 'self') return badgeRole === viewerRole;
    if (ownerFilter === 'other') return badgeRole !== viewerRole;
    return true;
  });
  const tabWishes = wishTab === 'open' ? openWishes : doneWishes;
  const visibleWishes =
    wishCategoryFilter === 'all'
      ? tabWishes
      : tabWishes.filter((w) => w.category === wishCategoryFilter);

  const pendingCount =
    Object.keys(pending).length + Object.keys(pendingNotes).length + countCouplePending(pendingCouple);
  const updatedShort = feed?.briefing_updated_text
    ? feed.briefing_updated_text.slice(5)
    : loading
      ? '同步中…'
      : '尚未同步';

  const statusText =
    space === 'briefing'
      ? demo
        ? `${updatedShort} · 演示数据`
        : loading
          ? '刷新中…'
          : `${updatedShort} 更新`
      : space === 'today'
        ? demo
          ? '今日聚焦 · 演示数据'
          : loading
            ? '同步中…'
            : `今天共 ${todayCount} 项待处理`
        : space === 'wishes'
          ? demo
            ? '小愿望清单 · 演示数据'
            : loading
              ? '同步中…'
              : `已实现 ${doneWishes.length} 个小纪念`
          : demo
            ? '演示模式 · 同步至 Obsidian 规划与备忘'
            : loading
              ? '同步中…'
              : '双向同步 · Obsidian 手机随记';

  const titleText =
    space === 'briefing'
      ? '班级待办'
      : space === 'today'
        ? '今天'
        : space === 'wishes'
          ? '小愿望'
          : '随记';

  const moodBar = (
    <MoodStrip
      viewerRole={viewerRole}
      statuses={coupleStatuses}
      onUpdateMyStatus={handleUpdateMyStatus}
    />
  );

  const otherRole: PersonRole = viewerRole === 'me' ? 'partner' : 'me';
  const todayMoodAndMascot = (
    <>
      {moodBar}
      <CoupleMascot
        viewerRole={viewerRole}
        bonks={coupleBonks}
        partnerStatus={coupleStatuses[otherRole]}
        todayAllClear={todayCount === 0}
        onBonk={handleBonkPartner}
      />
    </>
  );

  const indicatorStyle = {
    '--indicator-x': `${indicator.x}px`,
    '--indicator-w': `${indicator.w}px`,
  } as CSSProperties;

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="top-title-group">
          <h1 className="app-title">{titleText}</h1>
          <span className="sync-meta">{statusText}</span>
        </div>

        <div className="top-actions">
          {!demo && pendingCount > 0 && (
            <button
              type="button"
              className="pending-chip"
              onClick={() => void refreshFromRemote()}
              title="补传本地变更"
            >
              待同步 {pendingCount}
            </button>
          )}
          <button
            type="button"
            className="icon-btn"
            onClick={() => void refreshFromRemote()}
            disabled={loading || demo}
            aria-label="刷新最新数据"
            title="刷新"
          >
            <RefreshIcon className={loading ? 'spin' : ''} />
          </button>
          {!demo && (
            <button
              type="button"
              className="icon-btn"
              onClick={() => setShowSettings(true)}
              aria-label="设置数据源"
              title="设置"
            >
              <SettingsIcon />
            </button>
          )}
        </div>
      </header>

      {syncError && (
        <div className="error-strip" role="alert">
          <span>{syncError}</span>
          <button type="button" onClick={() => void refreshFromRemote()}>
            重试
          </button>
        </div>
      )}

      {apkUpdate && (
        <div className="push-bar-wrap">
          <div className="push-bar">
            <div className="push-bar-info">
              <span className="push-dot is-on" aria-hidden="true" />
              <span className="push-bar-text">发现新版本 v{apkUpdate.versionName}，点此直接更新</span>
            </div>
            <button
              type="button"
              className="push-bar-btn"
              disabled={apkUpdating}
              onClick={async () => {
                if (apkUpdating) return;
                setApkUpdating(true);
                try {
                  const res = await downloadAndInstallNativeApk(apkUpdate.downloadUrl);
                  if (!res.ok && res.error) {
                    showToast({ kind: 'info', message: res.error });
                  }
                } finally {
                  setApkUpdating(false);
                }
              }}
            >
              {apkUpdating ? '下载中…' : '立即更新'}
            </button>
          </div>
        </div>
      )}

      {space === 'briefing' && <WarningBanner warnings={feed?.warnings ?? []} />}

      {space === 'notes' && !demo && nativeApp && !pushSubscribed && (
        <div className="push-bar-wrap">
          <div className="push-bar">
            <div className="push-bar-info">
              <span className="push-dot" aria-hidden="true" />
              <span className="push-bar-text">开启系统闹钟权限，关掉 App 也会准点响铃</span>
            </div>
            <button
              type="button"
              className="push-bar-btn"
              onClick={() => void handleEnableBackgroundPush()}
              disabled={pushBusy}
            >
              {pushBusy ? '连接中…' : '一键开启'}
            </button>
          </div>
          {pushError && (
            <div className="push-bar-error" role="alert">
              {pushError}
            </div>
          )}
        </div>
      )}

      {space !== 'today' && (
        <div className="toolbar">
          <div
            className="tab-group"
            role="tablist"
            aria-label={space === 'briefing' ? '待办分类' : space === 'wishes' ? '心愿分类' : '随记分类'}
            ref={tabGroupRef}
          >
            <span
              className={`tab-indicator ${indicator.ready ? 'is-ready' : ''}`}
              style={indicatorStyle}
              aria-hidden="true"
            />
            {space === 'briefing' ? (
              <>
                <button
                  ref={(el) => {
                    tabBtnRefs.current['b:required'] = el;
                  }}
                  type="button"
                  role="tab"
                  aria-selected={tab === 'required'}
                  className={`tab-btn ${tab === 'required' ? 'is-active' : ''}`}
                  onClick={() => setTab('required')}
                >
                  近期必做 <span className="tab-num">{requiredCards.length}</span>
                </button>
                <button
                  ref={(el) => {
                    tabBtnRefs.current['b:optional'] = el;
                  }}
                  type="button"
                  role="tab"
                  aria-selected={tab === 'optional'}
                  className={`tab-btn ${tab === 'optional' ? 'is-active' : ''}`}
                  onClick={() => setTab('optional')}
                >
                  可选 <span className="tab-num">{optionalCards.length}</span>
                </button>
                <button
                  ref={(el) => {
                    tabBtnRefs.current['b:done'] = el;
                  }}
                  type="button"
                  role="tab"
                  aria-selected={tab === 'done'}
                  className={`tab-btn ${tab === 'done' ? 'is-active' : ''}`}
                  onClick={() => setTab('done')}
                >
                  已完成 <span className="tab-num">{doneCards.length}</span>
                </button>
              </>
            ) : space === 'wishes' ? (
              <>
                <button
                  ref={(el) => {
                    tabBtnRefs.current['w:open'] = el;
                  }}
                  type="button"
                  role="tab"
                  aria-selected={wishTab === 'open'}
                  className={`tab-btn ${wishTab === 'open' ? 'is-active' : ''}`}
                  onClick={() => setWishTab('open')}
                >
                  心愿 <span className="tab-num">{openWishes.length}</span>
                </button>
                <button
                  ref={(el) => {
                    tabBtnRefs.current['w:done'] = el;
                  }}
                  type="button"
                  role="tab"
                  aria-selected={wishTab === 'done'}
                  className={`tab-btn ${wishTab === 'done' ? 'is-active' : ''}`}
                  onClick={() => setWishTab('done')}
                >
                  已实现 <span className="tab-num">{doneWishes.length}</span>
                </button>
              </>
            ) : (
              <>
                <button
                  ref={(el) => {
                    tabBtnRefs.current['n:open'] = el;
                  }}
                  type="button"
                  role="tab"
                  aria-selected={notesTab === 'open'}
                  className={`tab-btn ${notesTab === 'open' ? 'is-active' : ''}`}
                  onClick={() => setNotesTab('open')}
                >
                  待办 <span className="tab-num">{openNotes.length}</span>
                </button>
                <button
                  ref={(el) => {
                    tabBtnRefs.current['n:done'] = el;
                  }}
                  type="button"
                  role="tab"
                  aria-selected={notesTab === 'done'}
                  className={`tab-btn ${notesTab === 'done' ? 'is-active' : ''}`}
                  onClick={() => setNotesTab('done')}
                >
                  已完成 <span className="tab-num">{doneNotes.length}</span>
                </button>
              </>
            )}
          </div>
        </div>
      )}

      <main className="main-stage">
        <div key={space} className="view-transition">
          {space === 'briefing' ? (
            <CardList
              cards={visibleCards}
              tab={tab}
              onToggleDone={handleToggleCardDone}
              readOnly={viewerRole === 'partner'}
            />
          ) : space === 'today' ? (
            <TodayView
              moodBar={todayMoodAndMascot}
              dueCards={todayCards}
              dueNotes={todayNotes}
              viewerRole={viewerRole}
              onToggleCardDone={handleToggleCardDone}
              onToggleNoteDone={handleToggleNoteDone}
              onEditNote={(n) => {
                setEditingNote(n);
                setEditorOpen(true);
              }}
              onSnoozeNote={handleSnoozeNote}
            />
          ) : space === 'wishes' ? (
            <WishesView
              wishes={visibleWishes}
              tab={wishTab}
              viewerRole={viewerRole}
              categoryFilter={wishCategoryFilter}
              onCategoryFilterChange={setWishCategoryFilter}
              onToggleDone={handleToggleWishDone}
              onEdit={(w) => {
                setEditingWish(w);
                setWishEditorOpen(true);
              }}
              onOpenNew={() => {
                setEditingWish(null);
                setWishEditorOpen(true);
              }}
            />
          ) : (
            <NotesView
              moodBar={moodBar}
              notes={visibleNotes}
              tab={notesTab}
              viewerRole={viewerRole}
              ownerFilter={ownerFilter}
              onOwnerFilterChange={setOwnerFilter}
              onToggleDone={handleToggleNoteDone}
              onEdit={(n) => {
                setEditingNote(n);
                setEditorOpen(true);
              }}
              onSnooze={handleSnoozeNote}
              onOpenNew={() => {
                setEditingNote(null);
                setEditorOpen(true);
              }}
            />
          )}
        </div>
      </main>

      {(space === 'notes' || space === 'wishes') && (
        <button
          type="button"
          className="fab-add"
          onClick={() => {
            if (space === 'wishes') {
              setEditingWish(null);
              setWishEditorOpen(true);
            } else {
              setEditingNote(null);
              setEditorOpen(true);
            }
          }}
          aria-label={space === 'wishes' ? '新建心愿' : '新建随记'}
          title={space === 'wishes' ? '写一个小愿望' : '记一条随记'}
        >
          <PlusIcon />
        </button>
      )}

      {toast && (
        <div key={toast.key} className="toast" role="status" aria-live="polite">
          <span>{toast.message}</span>
          {toast.kind !== 'info' && (
            <button type="button" className="toast-undo" onClick={handleUndo}>
              撤销
            </button>
          )}
          <span className="toast-progress" aria-hidden="true" />
        </div>
      )}

      <nav className="bottom-nav" aria-label="主导航">
        <div className="bottom-nav-inner">
          <button
            type="button"
            data-nav="briefing"
            className={`bottom-nav-btn ${space === 'briefing' ? 'is-active' : ''}`}
            onClick={() => switchSpace('briefing')}
            aria-current={space === 'briefing' ? 'page' : undefined}
          >
            <InboxIcon />
            <span>待办</span>
            {requiredCards.length > 0 && <em className="nav-badge">{requiredCards.length}</em>}
          </button>

          <button
            type="button"
            data-nav="today"
            className={`bottom-nav-btn ${space === 'today' ? 'is-active' : ''}`}
            onClick={() => switchSpace('today')}
            aria-current={space === 'today' ? 'page' : undefined}
          >
            <TodayIcon />
            <span>今天</span>
            {todayCount > 0 && <em className="nav-badge">{todayCount}</em>}
          </button>

          <button
            type="button"
            data-nav="notes"
            className={`bottom-nav-btn ${space === 'notes' ? 'is-active' : ''}`}
            onClick={() => switchSpace('notes')}
            aria-current={space === 'notes' ? 'page' : undefined}
          >
            <NoteIcon />
            <span>随记</span>
            {openNotes.length > 0 && <em className="nav-badge">{openNotes.length}</em>}
          </button>

          <button
            type="button"
            data-nav="wishes"
            className={`bottom-nav-btn ${space === 'wishes' ? 'is-active' : ''}`}
            onClick={() => switchSpace('wishes')}
            aria-current={space === 'wishes' ? 'page' : undefined}
          >
            <WishIcon />
            <span>愿望</span>
            {openWishes.length > 0 && <em className="nav-badge">{openWishes.length}</em>}
          </button>
        </div>
      </nav>

      {editorOpen && (
        <NoteEditorModal
          initialNote={editingNote}
          viewerRole={viewerRole}
          defaultTarget={resolveDefaultRemindTarget(viewerRole, ownerFilter)}
          onSave={handleSaveNote}
          onDelete={editingNote ? handleDeleteNote : undefined}
          onClose={() => {
            setEditorOpen(false);
            setEditingNote(null);
          }}
        />
      )}

      {wishEditorOpen && (
        <WishEditorModal
          initialWish={editingWish}
          defaultCategory={wishCategoryFilter === 'all' ? 'go' : wishCategoryFilter}
          onSave={handleSaveWish}
          onDelete={editingWish ? handleDeleteWish : undefined}
          onClose={() => {
            setWishEditorOpen(false);
            setEditingWish(null);
          }}
        />
      )}
    </div>
  );
}
