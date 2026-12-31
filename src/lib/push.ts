import type { PersonRole, PushWorkerConfig, QuickNote } from '../types';

/** Per-step timeouts (ms). Every Web Push step is bounded so the UI never hangs on 连接中… */
export const PUSH_STEP_TIMEOUTS = {
  permission: 15_000,
  vapidKey: 12_000,
  serviceWorker: 10_000,
  subscribe: 15_000,
  report: 12_000,
  reminder: 12_000,
  testPush: 12_000,
} as const;

export function urlBase64ToUint8Array(base64Url: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64Url.length % 4)) % 4);
  const base64 = (base64Url + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const buffer = new ArrayBuffer(raw.length);
  const output = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i += 1) {
    output[i] = raw.charCodeAt(i);
  }
  return output;
}

export function isWebPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    typeof Notification !== 'undefined'
  );
}

function isAbortError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as { name?: string }).name === 'AbortError'
  );
}

function timeoutMessage(step: string, timeoutMs: number, hint = '请稍后重试'): string {
  return `${step}超时（${Math.round(timeoutMs / 1000)} 秒未响应），${hint}`;
}

/**
 * Reject with a clear Chinese timeout error when the wrapped promise is too slow.
 * The underlying promise is not cancellable, but the caller always stops waiting.
 */
export function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  step: string,
  hint = '请稍后重试',
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error(timeoutMessage(step, timeoutMs, hint)));
    }, timeoutMs);

    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

/** fetch() bounded by AbortController; aborts are surfaced as Chinese timeout errors. */
export async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs: number = PUSH_STEP_TIMEOUTS.report,
  step = '网络请求',
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (isAbortError(err)) {
      throw new Error(timeoutMessage(step, timeoutMs, '请检查网络后重试'));
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function ensureServiceWorkerReady(
  timeoutMs = PUSH_STEP_TIMEOUTS.serviceWorker,
): Promise<ServiceWorkerRegistration> {
  const readyPromise = (async () => {
    const existing = await navigator.serviceWorker.getRegistration();
    if (!existing) {
      await navigator.serviceWorker.register('./sw.js');
    }
    return await navigator.serviceWorker.ready;
  })();
  return await withTimeout(
    readyPromise,
    timeoutMs,
    'Service Worker 激活',
    '请刷新页面后重试',
  );
}

export async function getExistingPushSubscription(): Promise<PushSubscription | null> {
  if (!isWebPushSupported()) return null;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) return null;
    return await reg.pushManager.getSubscription();
  } catch {
    return null;
  }
}

function workerEndpoint(cfg: PushWorkerConfig, path: string): string {
  return `${cfg.worker_url.replace(/\/+$/, '')}${path}`;
}

function formatErr(err: unknown): string {
  if (err instanceof Error) {
    return err.name && err.name !== 'Error' ? `${err.name}: ${err.message}` : err.message;
  }
  return String(err);
}

export async function subscribeWebPush(
  cfg: PushWorkerConfig,
  role: PersonRole = 'me',
): Promise<{ ok: boolean; count?: number; error?: string }> {
  if (!isWebPushSupported()) {
    return { ok: false, error: '当前浏览器不支持 PushManager / ServiceWorker（请用手机 Edge 打开）' };
  }

  let perm: NotificationPermission;
  try {
    perm =
      Notification.permission === 'granted'
        ? 'granted'
        : await withTimeout(
            Promise.resolve(Notification.requestPermission()),
            PUSH_STEP_TIMEOUTS.permission,
            '通知权限申请',
            '请在弹窗中确认授权',
          );
  } catch (err) {
    return { ok: false, error: `[通知权限] ${formatErr(err)}` };
  }
  if (perm !== 'granted') {
    return { ok: false, error: `[通知权限] 当前状态为 ${perm}，请在 Edge 网站设置中允许通知` };
  }

  let publicKey = '';
  try {
    const keyRes = await fetchWithTimeout(
      workerEndpoint(cfg, '/vapid-public-key'),
      {
        headers: { Authorization: `Bearer ${cfg.push_token}` },
      },
      PUSH_STEP_TIMEOUTS.vapidKey,
      '获取公钥',
    );
    if (!keyRes.ok) {
      return { ok: false, error: `[获取公钥] HTTP ${keyRes.status}` };
    }
    const keyJson = (await keyRes.json()) as { ok?: boolean; publicKey?: string };
    if (!keyJson.publicKey) {
      return { ok: false, error: '[获取公钥] 服务端未返回有效公钥' };
    }
    publicKey = keyJson.publicKey;
  } catch (err) {
    return { ok: false, error: `[获取公钥] ${formatErr(err)}` };
  }

  let reg: ServiceWorkerRegistration;
  try {
    reg = await withTimeout(
      ensureServiceWorkerReady(PUSH_STEP_TIMEOUTS.serviceWorker),
      PUSH_STEP_TIMEOUTS.serviceWorker,
      'Service Worker 激活',
      '请刷新页面后重试',
    );
  } catch (err) {
    return { ok: false, error: `[SW激活] ${formatErr(err)}` };
  }

  let sub: PushSubscription;
  try {
    const desiredKey = urlBase64ToUint8Array(publicKey);
    const existing = await withTimeout(
      reg.pushManager.getSubscription(),
      PUSH_STEP_TIMEOUTS.subscribe,
      '推送订阅查询',
    );
    let keyMatches = false;
    if (existing?.options?.applicationServerKey) {
      const existingBytes = new Uint8Array(existing.options.applicationServerKey);
      keyMatches =
        existingBytes.length === desiredKey.length &&
        existingBytes.every((b, idx) => b === desiredKey[idx]);
    } else if (existing) {
      keyMatches = true;
    }

    if (existing && keyMatches) {
      sub = existing;
    } else {
      if (existing) {
        await existing.unsubscribe().catch(() => undefined);
      }
      sub = await withTimeout(
        reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: desiredKey,
        }),
        PUSH_STEP_TIMEOUTS.subscribe,
        'Edge 推送注册',
      );
    }
  } catch (err) {
    return { ok: false, error: `[Edge推送注册] ${formatErr(err)}` };
  }

  try {
    const subRes = await fetchWithTimeout(
      workerEndpoint(cfg, '/subscribe'),
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.push_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ subscription: sub.toJSON(), role }),
      },
      PUSH_STEP_TIMEOUTS.report,
      '上报订阅',
    );
    if (!subRes.ok) {
      return { ok: false, error: `[上报订阅] HTTP ${subRes.status}` };
    }
    const subJson = (await subRes.json()) as { ok?: boolean; count?: number };
    return { ok: Boolean(subJson.ok), count: subJson.count };
  } catch (err) {
    return { ok: false, error: `[上报订阅] ${formatErr(err)}` };
  }
}

export async function syncReminderToWorker(cfg: PushWorkerConfig, note: QuickNote): Promise<void> {
  if (!cfg.worker_url || !cfg.push_token) return;
  const headers = {
    Authorization: `Bearer ${cfg.push_token}`,
    'Content-Type': 'application/json',
  };

  if (note.deleted || note.done || !note.remind_at) {
    try {
      await fetchWithTimeout(
        workerEndpoint(cfg, `/reminders/${encodeURIComponent(note.id)}`),
        {
          method: 'DELETE',
          headers,
        },
        PUSH_STEP_TIMEOUTS.reminder,
        '取消提醒',
      );
    } catch (err) {
      throw new Error(`[取消提醒] ${formatErr(err)}`);
    }
    return;
  }

  const targetMs = Date.parse(note.remind_at);
  if (Number.isNaN(targetMs) || targetMs < Date.now() - 60_000) {
    return;
  }

  try {
    await fetchWithTimeout(
      workerEndpoint(cfg, '/reminders'),
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          id: note.id,
          title: note.title,
          body: note.body,
          remindAt: note.remind_at,
          remindTo: note.remind_to ?? note.owner ?? 'me',
        }),
      },
      PUSH_STEP_TIMEOUTS.reminder,
      '提醒同步',
    );
  } catch (err) {
    throw new Error(`[提醒同步] ${formatErr(err)}`);
  }
}

export async function sendTestPush(
  cfg: PushWorkerConfig,
  role?: PersonRole,
): Promise<{ ok: boolean; sent: number; total: number; error?: string }> {
  let res: Response;
  try {
    res = await fetchWithTimeout(
      workerEndpoint(cfg, '/test-push'),
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.push_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(role ? { role } : {}),
      },
      PUSH_STEP_TIMEOUTS.testPush,
      '测试推送',
    );
  } catch (err) {
    return { ok: false, sent: 0, total: 0, error: `[测试推送] ${formatErr(err)}` };
  }
  if (!res.ok) {
    return { ok: false, sent: 0, total: 0, error: `[测试推送] HTTP ${res.status}` };
  }
  const data = (await res.json()) as { ok?: boolean; sent?: number; total?: number };
  return {
    ok: Boolean(data.ok),
    sent: data.sent ?? 0,
    total: data.total ?? 0,
  };
}
