import type { PushWorkerConfig, QuickNote } from '../types';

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

export async function getExistingPushSubscription(): Promise<PushSubscription | null> {
  if (!isWebPushSupported()) return null;
  try {
    const reg = await navigator.serviceWorker.ready;
    return await reg.pushManager.getSubscription();
  } catch {
    return null;
  }
}

function workerEndpoint(cfg: PushWorkerConfig, path: string): string {
  return `${cfg.worker_url.replace(/\/+$/, '')}${path}`;
}

export async function subscribeWebPush(
  cfg: PushWorkerConfig,
): Promise<{ ok: boolean; count?: number; error?: string }> {
  if (!isWebPushSupported()) {
    return { ok: false, error: '当前浏览器环境不支持后台推送（请用手机 Edge 打开）' };
  }

  const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  if (perm !== 'granted') {
    return { ok: false, error: '通知权限被拒绝，请在 Edge 网站设置中开启通知' };
  }

  const keyRes = await fetch(workerEndpoint(cfg, '/vapid-public-key'), {
    headers: { Authorization: `Bearer ${cfg.push_token}` },
  });
  if (!keyRes.ok) {
    return { ok: false, error: `获取推送公钥失败（HTTP ${keyRes.status}）` };
  }
  const keyJson = (await keyRes.json()) as { ok?: boolean; publicKey?: string };
  if (!keyJson.publicKey) {
    return { ok: false, error: '推送服务未返回有效公钥' };
  }

  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(keyJson.publicKey),
    });
  }

  const subRes = await fetch(workerEndpoint(cfg, '/subscribe'), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.push_token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ subscription: sub.toJSON() }),
  });

  if (!subRes.ok) {
    return { ok: false, error: `注册设备订阅失败（HTTP ${subRes.status}）` };
  }
  const subJson = (await subRes.json()) as { ok?: boolean; count?: number };
  return { ok: Boolean(subJson.ok), count: subJson.count };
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
    }),
  });
}

export async function sendTestPush(
  cfg: PushWorkerConfig,
): Promise<{ ok: boolean; sent: number; total: number; error?: string }> {
  const res = await fetch(workerEndpoint(cfg, '/test-push'), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.push_token}`,
      'Content-Type': 'application/json',
    },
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
