import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { CardDeck } from './components/CardDeck';
import { CardList } from './components/CardList';
import { DeckIcon, ListIcon, RefreshIcon, SettingsIcon } from './components/Icons';
import { SetupView } from './components/SetupView';
import { WarningBanner } from './components/WarningBanner';
import { DEMO_FEED } from './lib/demoData';
import { fetchGiteeJson, writeGiteeJson } from './lib/gitee';
import {
  CheckSyncQueue,
  filterCardsByTab,
  mergeCardsWithChecks,
  parseSetupHash,
  sortCards,
} from './lib/sync';
import type {
  CardTab,
  FeedDocument,
  GiteeConfig,
  MergedCard,
  PhoneCheckEntry,
  PhoneChecksDocument,
  ViewMode,
} from './types';

const STORAGE_KEYS = {
  config: 'briefing_cards_config_v1',
  feed: 'briefing_cards_feed_v1',
  checks: 'briefing_cards_checks_v1',
  pending: 'briefing_cards_pending_v1',
  viewMode: 'briefing_cards_view_v1',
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
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(8);
    }
  } catch {
    // Ignore unsupported vibration API.
  }
}

interface ToastState {
  key: number;
  cardId: string;
  previousDone: boolean;
  message: string;
}

export function App() {
  const demo = useMemo(() => isDemoMode(), []);
  const [config, setConfig] = useState<GiteeConfig | null>(() => (demo ? null : loadInitialConfig()));
  const [showSettings, setShowSettings] = useState(false);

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
  const [viewMode, setViewMode] = useState<ViewMode>(() =>
    readStorage<ViewMode>(STORAGE_KEYS.viewMode, 'deck'),
  );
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
  const tabBtnRefs = useRef<Partial<Record<CardTab, HTMLButtonElement | null>>>({});

  const allCards = useMemo(() => {
    if (!feed) return [];
    return sortCards(mergeCardsWithChecks(feed, phoneChecks, pending));
  }, [feed, phoneChecks, pending]);

  const requiredCards = useMemo(() => filterCardsByTab(allCards, 'required'), [allCards]);
  const optionalCards = useMemo(() => filterCardsByTab(allCards, 'optional'), [allCards]);
  const doneCards = useMemo(() => filterCardsByTab(allCards, 'done'), [allCards]);

  useEffect(() => {
    activeIdsRef.current = new Set((feed?.cards ?? []).map((c) => c.id));
  }, [feed]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const showSetup = !demo && (!config || showSettings);

  useLayoutEffect(() => {
    if (showSetup) return;
    const measure = () => {
      const group = tabGroupRef.current;
      const btn = tabBtnRefs.current[tab];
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
  }, [tab, requiredCards.length, optionalCards.length, doneCards.length, showSetup]);

  const queue = useMemo(() => {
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

  const refreshFromRemote = useCallback(async () => {
    if (demo || !config) return;
    setLoading(true);
    setSyncError('');
    try {
      if (queue && Object.keys(queue.getPending()).length > 0) {
        await queue.flushNow().catch(() => undefined);
      }
      const [feedRes, checksRes] = await Promise.all([
        fetchGiteeJson<FeedDocument>(config, 'feed.json'),
        fetchGiteeJson<PhoneChecksDocument>(config, 'phone-checks.json'),
      ]);
      if (feedRes.data) {
        setFeed(feedRes.data);
        writeStorage(STORAGE_KEYS.feed, feedRes.data);
      }
      if (checksRes.data) {
        setPhoneChecks(checksRes.data);
        writeStorage(STORAGE_KEYS.checks, checksRes.data);
      }
      lastRefreshRef.current = Date.now();
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : '拉取远端数据失败，当前展示本地缓存');
    } finally {
      setLoading(false);
    }
  }, [config, demo, queue]);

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

  const handleToggleDone = useCallback(
    (card: MergedCard) => {
      const nextDone = !card.done;
      const ts = new Date().toISOString();
      triggerHaptic();

      if (demo) {
        setPending((prev) => ({
          ...prev,
          [card.id]: { done: nextDone, updated_at: ts },
        }));
      } else if (queue) {
        queue.enqueue(card.id, nextDone, ts);
      }

      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      toastSeqRef.current += 1;
      setToast({
        key: toastSeqRef.current,
        cardId: card.id,
        previousDone: card.done,
        message: nextDone ? '已标记完成' : '已恢复为未完成',
      });
      toastTimerRef.current = setTimeout(() => {
        setToast(null);
      }, 3500);
    },
    [demo, queue],
  );

  const handleUndo = useCallback(() => {
    if (!toast) return;
    const ts = new Date().toISOString();
    triggerHaptic();
    if (demo) {
      setPending((prev) => ({
        ...prev,
        [toast.cardId]: { done: toast.previousDone, updated_at: ts },
      }));
    } else if (queue) {
      queue.enqueue(toast.cardId, toast.previousDone, ts);
    }
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast(null);
  }, [demo, queue, toast]);

  const toggleViewMode = () => {
    const next: ViewMode = viewMode === 'deck' ? 'list' : 'deck';
    setViewMode(next);
    writeStorage(STORAGE_KEYS.viewMode, next);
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
  const pendingCount = Object.keys(pending).length;
  const updatedShort = feed?.briefing_updated_text
    ? feed.briefing_updated_text.slice(5)
    : loading
      ? '同步中…'
      : '尚未同步';

  const statusText = demo
    ? `${updatedShort} · 演示数据`
    : loading
      ? '刷新中…'
      : `${updatedShort} 更新`;

  const indicatorStyle = {
    '--indicator-x': `${indicator.x}px`,
    '--indicator-w': `${indicator.w}px`,
  } as CSSProperties;

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="top-title-group">
          <h1 className="app-title">近期待办</h1>
          <span className="sync-meta">{statusText}</span>
        </div>

        <div className="top-actions">
          {!demo && pendingCount > 0 && (
            <button
              type="button"
              className="pending-chip"
              onClick={() => void refreshFromRemote()}
              title="补传勾选"
            >
              待同步 {pendingCount}
            </button>
          )}
          <button
            type="button"
            className="icon-btn"
            onClick={() => void refreshFromRemote()}
            disabled={loading || demo}
            aria-label="刷新最新卡片"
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

      <WarningBanner warnings={feed?.warnings ?? []} />

      <div className="toolbar">
        <div className="tab-group" role="tablist" aria-label="待办分类" ref={tabGroupRef}>
          <span
            className={`tab-indicator ${indicator.ready ? 'is-ready' : ''}`}
            style={indicatorStyle}
            aria-hidden="true"
          />
          <button
            ref={(el) => {
              tabBtnRefs.current.required = el;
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
              tabBtnRefs.current.optional = el;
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
              tabBtnRefs.current.done = el;
            }}
            type="button"
            role="tab"
            aria-selected={tab === 'done'}
            className={`tab-btn ${tab === 'done' ? 'is-active' : ''}`}
            onClick={() => setTab('done')}
          >
            已完成 <span className="tab-num">{doneCards.length}</span>
          </button>
        </div>

        <button
          type="button"
          className="mode-toggle"
          onClick={toggleViewMode}
          aria-label={viewMode === 'deck' ? '切换为清单模式' : '切换为翻卡模式'}
          title={viewMode === 'deck' ? '清单视图' : '翻卡视图'}
        >
          {viewMode === 'deck' ? <ListIcon /> : <DeckIcon />}
          <span>{viewMode === 'deck' ? '清单' : '翻卡'}</span>
        </button>
      </div>

      <main className="main-stage">
        <div key={viewMode} className="view-transition">
          {viewMode === 'deck' ? (
            <CardDeck cards={visibleCards} tab={tab} onToggleDone={handleToggleDone} />
          ) : (
            <CardList cards={visibleCards} tab={tab} onToggleDone={handleToggleDone} />
          )}
        </div>
      </main>

      {toast && (
        <div key={toast.key} className="toast" role="status" aria-live="polite">
          <span>{toast.message}</span>
          <button type="button" className="toast-undo" onClick={handleUndo}>
            撤销
          </button>
          <span className="toast-progress" aria-hidden="true" />
        </div>
      )}
    </div>
  );
}
