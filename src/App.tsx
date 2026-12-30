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
  BellIcon,
  InboxIcon,
  NoteIcon,
  PlusIcon,
  RefreshIcon,
  SettingsIcon,
} from './components/Icons';
import { NoteEditorModal } from './components/NoteEditorModal';
import { NotesView } from './components/NotesView';
import { SetupView } from './components/SetupView';
import { WarningBanner } from './components/WarningBanner';
import { DEMO_FEED, DEMO_NOTES } from './lib/demoData';
import { fetchGiteeJson, writeGiteeJson } from './lib/gitee';
import { generateNoteId, mergeNotes, NoteSyncQueue, sortQuickNotes } from './lib/notes';
import {
  getExistingPushSubscription,
  isWebPushSupported,
  sendTestPush,
  subscribeWebPush,
  syncReminderToWorker,
} from './lib/push';
import { downloadNoteIcs } from './lib/reminders';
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
  FeedDocument,
  GiteeConfig,
  MergedCard,
  MergedNote,
  NotesDocument,
  NotesTab,
  PhoneCheckEntry,
  PhoneChecksDocument,
  PushWorkerConfig,
  QuickNote,
} from './types';

const STORAGE_KEYS = {
  config: 'briefing_cards_config_v1',
  feed: 'briefing_cards_feed_v1',
  checks: 'briefing_cards_checks_v1',
  pending: 'briefing_cards_pending_v1',
  notesDoc: 'briefing_cards_notes_v1',
  pendingNotes: 'briefing_cards_pending_notes_v1',
  firedReminders: 'briefing_cards_fired_rem_v1',
  space: 'briefing_cards_space_v1',
  pushConfig: 'briefing_cards_push_cfg_v1',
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

function getNotificationPermission(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') return 'unsupported';
  return Notification.permission;
}

type ToastInput =
  | { kind: 'card'; cardId: string; previousDone: boolean; message: string }
  | { kind: 'note'; previousNote: QuickNote; message: string }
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
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingNote, setEditingNote] = useState<QuickNote | null>(null);

  // Reminder & background push state
  const [dueAlertNote, setDueAlertNote] = useState<MergedNote | null>(null);
  const [notifPerm, setNotifPerm] = useState<NotificationPermission | 'unsupported'>(() =>
    getNotificationPermission(),
  );
  const [pushConfig, setPushConfig] = useState<PushWorkerConfig | null>(() =>
    demo ? null : readStorage<PushWorkerConfig | null>(STORAGE_KEYS.pushConfig, null),
  );
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushError, setPushError] = useState('');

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
  const activeIdsRef = useRef<Set<string>>(new Set());
  const tabGroupRef = useRef<HTMLDivElement | null>(null);
  const tabBtnRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const allCards = useMemo(() => {
    if (!feed) return [];
    return sortCards(mergeCardsWithChecks(feed, phoneChecks, pending));
  }, [feed, phoneChecks, pending]);

  const requiredCards = useMemo(() => filterCardsByTab(allCards, 'required'), [allCards]);
  const optionalCards = useMemo(() => filterCardsByTab(allCards, 'optional'), [allCards]);
  const doneCards = useMemo(() => filterCardsByTab(allCards, 'done'), [allCards]);

  const allNotes = useMemo(
    () => sortQuickNotes(mergeNotes(notesDoc, pendingNotes)),
    [notesDoc, pendingNotes],
  );
  const openNotes = useMemo(() => allNotes.filter((n) => !n.done), [allNotes]);
  const doneNotes = useMemo(() => allNotes.filter((n) => n.done), [allNotes]);
  const hasScheduledNote = useMemo(() => openNotes.some((n) => Boolean(n.remind_at)), [openNotes]);

  useEffect(() => {
    activeIdsRef.current = new Set((feed?.cards ?? []).map((c) => c.id));
  }, [feed]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (demo) return;
    void getExistingPushSubscription().then((sub) => {
      setPushSubscribed(Boolean(sub));
    });
  }, [demo]);

  const showSetup = !demo && (!config || showSettings);
  const activeSubTabKey = space === 'briefing' ? `b:${tab}` : `n:${notesTab}`;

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
    showSetup,
  ]);

  const checkQueue = useMemo(() => {
    if (demo || !config) return null;
    return new CheckSyncQueue({
      debounceMs: 300,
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
      debounceMs: 300,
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

  const refreshFromRemote = useCallback(async () => {
    if (demo || !config) return;
    setLoading(true);
    setSyncError('');
    try {
      if (checkQueue && Object.keys(checkQueue.getPending()).length > 0) {
        await checkQueue.flushNow().catch(() => undefined);
      }
      if (noteQueue && Object.keys(noteQueue.getPending()).length > 0) {
        await noteQueue.flushNow().catch(() => undefined);
      }
      const [feedRes, checksRes, notesRes, pushCfgRes] = await Promise.all([
        fetchGiteeJson<FeedDocument>(config, 'feed.json'),
        fetchGiteeJson<PhoneChecksDocument>(config, 'phone-checks.json'),
        fetchGiteeJson<NotesDocument>(config, 'notes.json'),
        fetchGiteeJson<PushWorkerConfig>(config, 'push-config.json').catch(() => ({ data: null, sha: null })),
      ]);
      if (feedRes.data) {
        setFeed(feedRes.data);
        writeStorage(STORAGE_KEYS.feed, feedRes.data);
      }
      if (checksRes.data) {
        setPhoneChecks(checksRes.data);
        writeStorage(STORAGE_KEYS.checks, checksRes.data);
      }
      if (notesRes.data) {
        setNotesDoc(notesRes.data);
        writeStorage(STORAGE_KEYS.notesDoc, notesRes.data);
      }
      if (pushCfgRes.data?.worker_url && pushCfgRes.data?.push_token) {
        setPushConfig(pushCfgRes.data);
        writeStorage(STORAGE_KEYS.pushConfig, pushCfgRes.data);
      }
      lastRefreshRef.current = Date.now();
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : '拉取远端数据失败，当前展示本地缓存');
    } finally {
      setLoading(false);
    }
  }, [checkQueue, config, demo, noteQueue]);

  useEffect(() => {
    if (!demo && config) {
      void refreshFromRemote();
    }
  }, [config, demo, refreshFromRemote]);

  useEffect(() => {
    if (demo || !config) return;
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastRefreshRef.current > 60_000) {
        void refreshFromRemote();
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
  }, [config, demo, refreshFromRemote]);

  // Foreground / active-tab due reminder checker (every 15s)
  useEffect(() => {
    if (showSetup) return;
    const checkDue = () => {
      const nowMs = Date.now();
      const fired = readStorage<Record<string, number>>(STORAGE_KEYS.firedReminders, {});
      let changed = false;
      for (const note of openNotes) {
        if (!note.remind_at) continue;
        const targetMs = Date.parse(note.remind_at);
        if (Number.isNaN(targetMs) || targetMs > nowMs) continue;
        const fireKey = `${note.id}@${note.remind_at}`;
        if (fired[fireKey]) continue;

        fired[fireKey] = nowMs;
        changed = true;
        setDueAlertNote(note);
        triggerHaptic();
        try {
          if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
            new Notification('随记提醒', {
              body: note.body ? `${note.title} — ${note.body}` : note.title,
              tag: fireKey,
            });
          }
        } catch {
          // Ignore Notification constructor errors in restricted WebViews.
        }
        break;
      }
      if (changed) {
        writeStorage(STORAGE_KEYS.firedReminders, fired);
      }
    };
    checkDue();
    const timer = setInterval(checkDue, 15_000);
    return () => clearInterval(timer);
  }, [openNotes, showSetup]);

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
    [checkQueue, demo, showToast],
  );

  const commitNoteMutation = useCallback(
    (nextNote: QuickNote) => {
      if (demo) {
        setPendingNotes((prev) => ({ ...prev, [nextNote.id]: nextNote }));
      } else {
        if (noteQueue) {
          noteQueue.upsert(nextNote);
        }
        if (pushConfig) {
          void syncReminderToWorker(pushConfig, nextNote).catch(() => undefined);
        }
      }
    },
    [demo, noteQueue, pushConfig],
  );

  const handleSaveNote = useCallback(
    (draft: { title: string; body: string; remind_at: string | null }, alsoDownloadIcs: boolean) => {
      const nowIso = new Date().toISOString();
      const nextNote: QuickNote = editingNote
        ? {
            ...editingNote,
            title: draft.title,
            body: draft.body,
            remind_at: draft.remind_at,
            updated_at: nowIso,
          }
        : {
            id: generateNoteId(),
            title: draft.title,
            body: draft.body,
            remind_at: draft.remind_at,
            done: false,
            deleted: false,
            created_at: nowIso,
            updated_at: nowIso,
          };

      triggerHaptic();
      commitNoteMutation(nextNote);
      setEditorOpen(false);
      setEditingNote(null);

      if (alsoDownloadIcs && nextNote.remind_at) {
        try {
          downloadNoteIcs(nextNote);
        } catch {
          // Ignore ICS download errors in headless contexts.
        }
      }

      showToast({
        kind: 'info',
        message: alsoDownloadIcs ? '已保存并导出日历提醒' : editingNote ? '随记已更新' : '已记下一条随记',
      });
    },
    [commitNoteMutation, editingNote, showToast],
  );

  const handleToggleNoteDone = useCallback(
    (note: MergedNote) => {
      const nowIso = new Date().toISOString();
      const prevSnapshot: QuickNote = {
        id: note.id,
        title: note.title,
        body: note.body,
        remind_at: note.remind_at,
        done: note.done,
        deleted: note.deleted,
        created_at: note.created_at,
        updated_at: note.updated_at,
      };
      const updated: QuickNote = {
        ...prevSnapshot,
        done: !note.done,
        updated_at: nowIso,
      };
      triggerHaptic();
      commitNoteMutation(updated);
      if (dueAlertNote?.id === note.id && updated.done) {
        setDueAlertNote(null);
      }
      showToast({
        kind: 'note',
        previousNote: prevSnapshot,
        message: updated.done ? '随记已标记完成' : '随记已恢复为待办',
      });
    },
    [commitNoteMutation, dueAlertNote, showToast],
  );

  const handleDeleteNote = useCallback(
    (note: QuickNote) => {
      const nowIso = new Date().toISOString();
      const prevSnapshot: QuickNote = { ...note };
      commitNoteMutation({ ...note, deleted: true, updated_at: nowIso });
      setEditorOpen(false);
      setEditingNote(null);
      if (dueAlertNote?.id === note.id) {
        setDueAlertNote(null);
      }
      showToast({
        kind: 'note',
        previousNote: prevSnapshot,
        message: '已删除随记',
      });
    },
    [commitNoteMutation, dueAlertNote, showToast],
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
    }
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast(null);
  }, [checkQueue, commitNoteMutation, demo, toast]);

  const handleRequestNotification = async () => {
    if (typeof Notification === 'undefined') return;
    try {
      const res = await Notification.requestPermission();
      setNotifPerm(res);
      if (res === 'granted') {
        showToast({ kind: 'info', message: '网页提醒通知已开启' });
      }
    } catch {
      // Ignore permission errors.
    }
  };

  const handleEnableBackgroundPush = async () => {
    if (!pushConfig || pushBusy) return;
    setPushBusy(true);
    setPushError('');
    try {
      const res = await subscribeWebPush(pushConfig);
      if (!res.ok) {
        const msg = res.error || '后台推送开启失败';
        setPushError(msg);
        showToast({ kind: 'info', message: msg });
        return;
      }
      setPushSubscribed(true);
      setPushError('');
      setNotifPerm('granted');
      // Sync existing scheduled open notes to Cloudflare Worker
      const scheduled = openNotes.filter((n) => Boolean(n.remind_at) && !n.done && !n.deleted);
      await Promise.all(scheduled.map((n) => syncReminderToWorker(pushConfig, n).catch(() => undefined)));
      showToast({ kind: 'info', message: '后台推送已开启，退出 Edge 也会到点提醒' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '后台推送开启失败';
      setPushError(msg);
      showToast({ kind: 'info', message: msg });
    } finally {
      setPushBusy(false);
    }
  };

  const handleTestBackgroundPush = async () => {
    if (!pushConfig || pushBusy) return;
    setPushBusy(true);
    try {
      const res = await sendTestPush(pushConfig);
      if (res.ok) {
        showToast({ kind: 'info', message: '测试通知已发送，请查看手机通知栏' });
      } else {
        showToast({ kind: 'info', message: res.error ? `发送失败（${res.error}）` : '暂无已订阅设备，请先开启后台推送' });
      }
    } catch (err) {
      showToast({ kind: 'info', message: err instanceof Error ? err.message : '发送测试通知失败' });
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
  const visibleNotes = notesTab === 'open' ? openNotes : doneNotes;
  const pendingCount = Object.keys(pending).length + Object.keys(pendingNotes).length;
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
      : demo
        ? '演示模式 · 同步至 Obsidian 00-收件箱'
        : loading
          ? '同步中…'
          : '双向同步 · Obsidian 手机随记';

  const indicatorStyle = {
    '--indicator-x': `${indicator.x}px`,
    '--indicator-w': `${indicator.w}px`,
  } as CSSProperties;

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="top-title-group">
          <h1 className="app-title">{space === 'briefing' ? '班级待办' : '随记'}</h1>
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
          {space === 'notes' && hasScheduledNote && notifPerm === 'default' && (
            <button
              type="button"
              className="notif-chip"
              onClick={() => void handleRequestNotification()}
              title="允许浏览器到点弹提醒"
            >
              <BellIcon width={13} height={13} />
              <span>开通知</span>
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

      {dueAlertNote && (
        <div className="reminder-alert" role="alert">
          <div className="reminder-alert-main">
            <span className="reminder-alert-label">
              <BellIcon width={13} height={13} />
              到点提醒
            </span>
            <strong className="reminder-alert-title">{dueAlertNote.title}</strong>
          </div>
          <div className="reminder-alert-actions">
            <button
              type="button"
              className="reminder-btn-done"
              onClick={() => handleToggleNoteDone(dueAlertNote)}
            >
              完成
            </button>
            <button
              type="button"
              className="reminder-btn-dismiss"
              onClick={() => setDueAlertNote(null)}
            >
              知道了
            </button>
          </div>
        </div>
      )}

      {syncError && (
        <div className="error-strip" role="alert">
          <span>{syncError}</span>
          <button type="button" onClick={() => void refreshFromRemote()}>
            重试
          </button>
        </div>
      )}

      {space === 'briefing' && <WarningBanner warnings={feed?.warnings ?? []} />}

      {space === 'notes' && !demo && pushConfig && isWebPushSupported() && (
        <div className="push-bar-wrap">
          <div className={`push-bar ${pushSubscribed ? 'is-ready' : ''}`}>
            <div className="push-bar-info">
              <span className={`push-dot ${pushSubscribed ? 'is-on' : ''}`} aria-hidden="true" />
              <span className="push-bar-text">
                {pushSubscribed ? 'Edge 后台推送已开启' : '开启后台推送，退出 Edge 也能到点提醒'}
              </span>
            </div>
            {pushSubscribed ? (
              <button
                type="button"
                className="push-bar-btn is-secondary"
                onClick={() => void handleTestBackgroundPush()}
                disabled={pushBusy}
              >
                {pushBusy ? '发送中…' : '测试推送'}
              </button>
            ) : (
              <button
                type="button"
                className="push-bar-btn"
                onClick={() => void handleEnableBackgroundPush()}
                disabled={pushBusy}
              >
                {pushBusy ? '连接中…' : '一键开启'}
              </button>
            )}
          </div>
          {pushError && (
            <div className="push-bar-error" role="alert">
              {pushError}
            </div>
          )}
        </div>
      )}

      <div className="toolbar">
        <div
          className="tab-group"
          role="tablist"
          aria-label={space === 'briefing' ? '待办分类' : '随记分类'}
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

      <main className="main-stage">
        <div key={space} className="view-transition">
          {space === 'briefing' ? (
            <CardList cards={visibleCards} tab={tab} onToggleDone={handleToggleCardDone} />
          ) : (
            <NotesView
              notes={visibleNotes}
              tab={notesTab}
              onToggleDone={handleToggleNoteDone}
              onEdit={(n) => {
                setEditingNote(n);
                setEditorOpen(true);
              }}
              onOpenNew={() => {
                setEditingNote(null);
                setEditorOpen(true);
              }}
            />
          )}
        </div>
      </main>

      {space === 'notes' && (
        <button
          type="button"
          className="fab-add"
          onClick={() => {
            setEditingNote(null);
            setEditorOpen(true);
          }}
          aria-label="新建随记"
          title="记一条随记"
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
            <span>班级待办</span>
            {requiredCards.length > 0 && <em className="nav-badge">{requiredCards.length}</em>}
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
        </div>
      </nav>

      {editorOpen && (
        <NoteEditorModal
          initialNote={editingNote}
          onSave={handleSaveNote}
          onDelete={editingNote ? handleDeleteNote : undefined}
          onClose={() => {
            setEditorOpen(false);
            setEditingNote(null);
          }}
        />
      )}
    </div>
  );
}
