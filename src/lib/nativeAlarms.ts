import { Capacitor } from '@capacitor/core';
import { LocalNotifications, type LocalNotificationSchema } from '@capacitor/local-notifications';
import type { MergedNote, PersonRole } from '../types';
import { resolveNoteBadgeRole } from './notes';

export const ALARM_CHANNEL_ID = 'briefing-alarms-v1';

let channelReady = false;

export function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function noteIdToAlarmInt(id: string): number {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i += 1) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % 2_000_000_000 + 1;
}

export async function ensureNativeAlarmChannel(): Promise<void> {
  if (!isNativeApp() || channelReady) return;
  try {
    await LocalNotifications.createChannel({
      id: ALARM_CHANNEL_ID,
      name: '随记准点提醒',
      description: '到点响铃、震动并弹出锁屏通知',
      importance: 5,
      visibility: 1,
      vibration: true,
      lights: true,
      lightColor: '#2f6b57',
    });
    channelReady = true;
  } catch {
    // Ignore on platforms that do not support notification channels.
  }
}

export async function getNativeAlarmPermissionGranted(): Promise<boolean> {
  if (!isNativeApp()) return false;
  try {
    const res = await LocalNotifications.checkPermissions();
    return res.display === 'granted';
  } catch {
    return false;
  }
}

export async function requestNativeAlarmPermission(): Promise<boolean> {
  if (!isNativeApp()) return false;
  try {
    await ensureNativeAlarmChannel();
    const res = await LocalNotifications.requestPermissions();
    return res.display === 'granted';
  } catch {
    return false;
  }
}

export function selectAlarmsForRole(
  notes: MergedNote[],
  viewerRole: PersonRole,
  nowMs: number = Date.now(),
): Array<{ id: number; noteId: string; title: string; body: string; atMs: number }> {
  const result: Array<{ id: number; noteId: string; title: string; body: string; atMs: number }> = [];
  for (const n of notes) {
    if (n.deleted || n.done || !n.remind_at) continue;
    const badgeRole = resolveNoteBadgeRole(n);
    if (badgeRole !== 'both' && badgeRole !== viewerRole) continue;
    const atMs = Date.parse(n.remind_at);
    if (Number.isNaN(atMs) || atMs <= nowMs + 1000) continue;
    result.push({
      id: noteIdToAlarmInt(n.id),
      noteId: n.id,
      title: n.title || '随记提醒',
      body: n.body?.trim() || '你有一条到点提醒，点此查看。',
      atMs,
    });
  }
  return result;
}

export async function syncNativeAlarms(notes: MergedNote[], viewerRole: PersonRole): Promise<void> {
  if (!isNativeApp()) return;
  const granted = await getNativeAlarmPermissionGranted();
  if (!granted) return;
  await ensureNativeAlarmChannel();

  const desired = selectAlarmsForRole(notes, viewerRole);
  const pendingRes = await LocalNotifications.getPending().catch(() => ({ notifications: [] }));
  const pendingIds = (pendingRes.notifications || []).map((n) => n.id);
  // Cancel existing alarms (keep test alarm id 2147483001 untouched if scheduled).
  const toCancel = pendingIds
    .filter((id) => id !== 2_147_483_001)
    .map((id) => ({ id }));
  if (toCancel.length > 0) {
    await LocalNotifications.cancel({ notifications: toCancel }).catch(() => undefined);
  }

  if (desired.length === 0) return;

  const schemas: LocalNotificationSchema[] = desired.map((item) => ({
    id: item.id,
    title: item.title,
    body: item.body,
    channelId: ALARM_CHANNEL_ID,
    schedule: { at: new Date(item.atMs), allowWhileIdle: true },
    extra: { noteId: item.noteId },
  }));

  await LocalNotifications.schedule({ notifications: schemas });
}

export async function sendTestNativeAlarm(): Promise<{ ok: boolean; error?: string }> {
  if (!isNativeApp()) return { ok: false, error: '当前不在独立 App 环境' };
  const granted = await requestNativeAlarmPermission();
  if (!granted) {
    return { ok: false, error: '未授予通知权限，请在系统设置中开启「近期待办」的通知与声音' };
  }
  try {
    await ensureNativeAlarmChannel();
    await LocalNotifications.schedule({
      notifications: [
        {
          id: 2_147_483_001,
          title: '近期待办 · 闹钟测试',
          body: '本地系统闹钟提醒正常，关掉 App 也会准点响！',
          channelId: ALARM_CHANNEL_ID,
          schedule: { at: new Date(Date.now() + 3000), allowWhileIdle: true },
        },
      ],
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
