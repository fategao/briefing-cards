import type { PersonRole, PushWorkerConfig, QuickNote } from '../types';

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

async function ensureServiceWorkerReady(timeoutMs = 10_000): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration();
  if (!existing) {
    await navigator.serviceWorker.register('./sw.js');
  }
  return await Promise.race([
    navigator.serviceWorker.ready,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('Service Worker 激活超时，请刷新页面重试')), timeoutMs),
    ),
  ]);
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
    perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  } catch (err) {
    return { ok: false, error: `[通知权限] ${formatErr(err)}` };
  }
  if (perm !== 'granted') {
    return { ok: false, error: `[通知权限] 当前状态为 ${perm}，请在 Edge 网站设置中允许通知` };
  }

  let publicKey = '';
  try {
    const keyRes = await fetch(workerEndpoint(cfg, '/vapid-public-key'), {
      headers: { Authorization: `Bearer ${cfg.push_token}` },
    });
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
    reg = await ensureServiceWorkerReady();
  } catch (err) {
    return { ok: false, error: `[SW激活] ${formatErr(err)}` };
  }

  let sub: PushSubscription;
  try {
    const desiredKey = urlBase64ToUint8Array(publicKey);
    const existing = await reg.pushManager.getSubscription();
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
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: desiredKey,
      });
    }
  } catch (err) {
    return { ok: false, error: `[Edge推送注册] ${formatErr(err)}` };
  }

  try {
    const subRes = await fetch(workerEndpoint(cfg, '/subscribe'), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.push_token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ subscription: sub.toJSON(), role }),
    });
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
    await fetch(workerEndpoint(cfg, `/reminders/${encodeURIComponent(note.id)}`), {
      method: 'DELETE',
      headers,
    });
    return;
  }

  const targetMs = Date.parse(note.remind_at);
  if (Number.isNaN(targetMs) || targetMs < Date.now() - 60_000) {
    return;
  }

  await fetch(workerEndpoint(cfg, '/reminders'), {
    method: 'POST',
    headers,
    body: JSON.stringify({
      id: note.id,
      title: note.title,
      body: note.body,
      remindAt: note.remind_at,
      remindTo: note.remind_to ?? note.owner ?? 'me',
    }),
  });
}

export async function sendTestPush(
  cfg: PushWorkerConfig,
  role?: PersonRole,
): Promise<{ ok: boolean; sent: number; total: number; error?: string }> {
  const res = await fetch(workerEndpoint(cfg, '/test-push'), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.push_token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(role ? { role } : {}),
  });
  if (!res.ok) {
    return { ok: false, sent: 0, total: 0, error: `HTTP ${res.status}` };
  }
  const data = (await res.json()) as { ok?: boolean; sent?: number; total?: number };
  return {
    ok: Boolean(data.ok),
    sent: data.sent ?? 0,
    total: data.total ?? 0,
  };
}
