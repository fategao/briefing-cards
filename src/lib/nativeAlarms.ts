import { Capacitor, registerPlugin } from '@capacitor/core';
import { LocalNotifications, type LocalNotificationSchema } from '@capacitor/local-notifications';
import type { MergedNote, PersonRole } from '../types';
import { getOtherRoleLabel, resolveNoteBadgeRole } from './notes';

export const ALARM_CHANNEL_ID = 'briefing-alarms-v1';
const TEST_ALARM_ID = 2_147_483_001;

interface BriefingAlarmNativePlugin {
  getAppVersion(): Promise<{ versionCode: number; versionName: string }>;
  downloadAndInstallApk(options: { url: string }): Promise<{
    ok: boolean;
    needsInstallPermission?: boolean;
    error?: string;
  }>;
  checkPermission(): Promise<{ granted: boolean }>;
  requestPermission(): Promise<{ granted: boolean }>;
  syncAlarms(options: {
    alarms: Array<{ id: number; noteId: string; title: string; body: string; atMs: number }>;
  }): Promise<{ count: number }>;
  scheduleTest(): Promise<{ ok: boolean }>;
}

export interface NativeApkUpdateInfo {
  versionCode: number;
  versionName: string;
  downloadUrl: string;
}

const DEFAULT_APK_UPDATE_ORIGIN = 'https://push.topicatlas.tech';

const BriefingAlarm = registerPlugin<BriefingAlarmNativePlugin>('BriefingAlarm');

let channelReady = false;
let syncChain: Promise<number> = Promise.resolve(0);

export function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

function hasCustomAlarmPlugin(): boolean {
  try {
    return isNativeApp() && Capacitor.isPluginAvailable('BriefingAlarm');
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
  if (!isNativeApp() || hasCustomAlarmPlugin() || channelReady) return;
  try {
    await LocalNotifications.createChannel({
      id: ALARM_CHANNEL_ID,
      name: '随记准点提醒',
      description: '到点响铃、震动并弹出锁屏通知',
      importance: 4,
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
    if (hasCustomAlarmPlugin()) {
      const res = await BriefingAlarm.checkPermission();
      return Boolean(res.granted);
    }
    const res = await LocalNotifications.checkPermissions();
    return res.display === 'granted';
  } catch {
    return false;
  }
}

export async function requestNativeAlarmPermission(): Promise<boolean> {
  if (!isNativeApp()) return false;
  try {
    if (hasCustomAlarmPlugin()) {
      const res = await BriefingAlarm.requestPermission();
      return Boolean(res.granted);
    }
    await ensureNativeAlarmChannel();
    const res = await LocalNotifications.requestPermissions();
    return res.display === 'granted';
  } catch {
    return false;
  }
}

function formatReminderTimeLabel(remindAt: string): string {
  const m = remindAt.match(/T(\d{2}:\d{2})/);
  if (m) return m[1];
  const d = new Date(remindAt);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function selectAlarmsForRole(
  notes: MergedNote[],
  viewerRole: PersonRole,
  nowMs: number = Date.now(),
): Array<{ id: number; noteId: string; title: string; body: string; atMs: number }> {
  const result: Array<{ id: number; noteId: string; title: string; body: string; atMs: number }> = [];
  const otherLabel = getOtherRoleLabel(viewerRole);
  for (const n of notes) {
    if (n.deleted || n.done || !n.remind_at) continue;
    const badgeRole = resolveNoteBadgeRole(n);
    if (badgeRole !== 'both' && badgeRole !== viewerRole) continue;
    const atMs = Date.parse(n.remind_at);
    if (Number.isNaN(atMs) || atMs <= nowMs + 1000) continue;

    const ownerTag = badgeRole === 'both' ? '共同' : badgeRole === viewerRole ? '我' : otherLabel;
    const timeLabel = formatReminderTimeLabel(n.remind_at);
    const rawTitle = (n.title || '随记提醒').trim();
    const richTitle = `【${ownerTag}】${rawTitle}`;
    const metaLine = timeLabel ? `提醒时间：${timeLabel} · 归属：${ownerTag}` : `归属：${ownerTag}`;
    const cleanBody = n.body?.trim();
    const richBody = cleanBody ? `${metaLine}\n备注：${cleanBody}` : `${metaLine}\n点击打开「近期待办」查看或勾选完成`;

    result.push({
      id: noteIdToAlarmInt(n.id),
      noteId: n.id,
      title: richTitle,
      body: richBody,
      atMs,
    });
  }
  return result;
}

/**
 * Serialized alarm sync. Uses custom BriefingAlarmPlugin (AlarmManager.setAlarmClock
 * + VISIBILITY_PUBLIC + BigTextStyle + gentle TYPE_NOTIFICATION sound + WakeLock)
 * when running inside v1.1+ APK, with fallback to LocalNotifications on older builds.
 */
export function syncNativeAlarms(notes: MergedNote[], viewerRole: PersonRole): Promise<number> {
  if (!isNativeApp()) return Promise.resolve(0);
  const run = async (): Promise<number> => {
    const granted = await getNativeAlarmPermissionGranted();
    if (!granted) return 0;

    const desired = selectAlarmsForRole(notes, viewerRole);

    if (hasCustomAlarmPlugin()) {
      const res = await BriefingAlarm.syncAlarms({ alarms: desired });
      return res.count ?? desired.length;
    }

    await ensureNativeAlarmChannel();
    const desiredIds = new Set(desired.map((d) => d.id));
    const pendingRes = await LocalNotifications.getPending().catch(() => ({ notifications: [] }));
    const pendingIds = (pendingRes.notifications || []).map((n) => n.id);

    const toCancel = pendingIds
      .filter((id) => id !== TEST_ALARM_ID && !desiredIds.has(id))
      .map((id) => ({ id }));
    if (toCancel.length > 0) {
      await LocalNotifications.cancel({ notifications: toCancel }).catch(() => undefined);
    }

    if (desired.length > 0) {
      await LocalNotifications.cancel({
        notifications: desired.map((d) => ({ id: d.id })),
      }).catch(() => undefined);

      const schemas: LocalNotificationSchema[] = desired.map((item) => ({
        id: item.id,
        title: item.title,
        body: item.body,
        largeBody: item.body,
        channelId: ALARM_CHANNEL_ID,
        autoCancel: true,
        schedule: { at: new Date(item.atMs), allowWhileIdle: true },
        extra: { noteId: item.noteId },
      }));

      await LocalNotifications.schedule({ notifications: schemas });
    }

    const afterRes = await LocalNotifications.getPending().catch(() => ({ notifications: [] }));
    return (afterRes.notifications || []).filter((n) => n.id !== TEST_ALARM_ID).length;
  };

  syncChain = syncChain.then(run, run);
  return syncChain;
}

export async function checkNativeApkUpdate(
  workerBaseUrl?: string,
): Promise<NativeApkUpdateInfo | null> {
  if (!hasCustomAlarmPlugin()) return null;
  try {
    const local = await BriefingAlarm.getAppVersion();
    const base = (workerBaseUrl || DEFAULT_APK_UPDATE_ORIGIN).replace(/\/+$/, '');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8_000);
    let res: Response;
    try {
      res = await fetch(`${base}/apk/version`, { signal: controller.signal, cache: 'no-store' });
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) return null;
    const remote = (await res.json()) as {
      ok?: boolean;
      versionCode?: number;
      versionName?: string;
      downloadUrl?: string;
    };
    if (!remote.ok || !remote.versionCode || !remote.downloadUrl) return null;
    if (remote.versionCode > (local.versionCode || 0)) {
      return {
        versionCode: remote.versionCode,
        versionName: remote.versionName || `v${remote.versionCode}`,
        downloadUrl: remote.downloadUrl,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export async function downloadAndInstallNativeApk(
  downloadUrl: string,
): Promise<{ ok: boolean; needsInstallPermission?: boolean; error?: string }> {
  if (!hasCustomAlarmPlugin()) {
    return { ok: false, error: '当前版本不支持应用内更新，请手动安装最新版 APK' };
  }
  try {
    return await BriefingAlarm.downloadAndInstallApk({ url: downloadUrl });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function sendTestNativeAlarm(): Promise<{ ok: boolean; error?: string }> {
  if (!isNativeApp()) return { ok: false, error: '当前不在独立 App 环境' };
  const granted = await requestNativeAlarmPermission();
  if (!granted) {
    return { ok: false, error: '未授予通知权限，请在系统设置中开启「近期待办」的通知与声音' };
  }
  try {
    if (hasCustomAlarmPlugin()) {
      await BriefingAlarm.scheduleTest();
      return { ok: true };
    }
    await ensureNativeAlarmChannel();
    await LocalNotifications.schedule({
      notifications: [
        {
          id: TEST_ALARM_ID,
          title: '近期待办 · 提醒测试',
          body: '准点触发 + 清脆提示音 + 锁屏完整详情正常！',
          largeBody: '准点触发 + 清脆提示音 + 锁屏完整详情正常！',
          channelId: ALARM_CHANNEL_ID,
          autoCancel: true,
          schedule: { at: new Date(Date.now() + 3000), allowWhileIdle: true },
        },
      ],
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
