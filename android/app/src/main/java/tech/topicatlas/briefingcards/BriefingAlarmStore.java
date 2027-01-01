package tech.topicatlas.briefingcards;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

public final class BriefingAlarmStore {
    public static final String CHANNEL_ID = "briefing-reminders-v3";
    public static final String ACTION_FIRE_ALARM = "tech.topicatlas.briefingcards.ACTION_FIRE_ALARM";
    public static final int TEST_ALARM_ID = 2147483001;

    private static final String PREFS_NAME = "briefing_alarms_v2";
    private static final String KEY_ALARMS = "alarms_json";
    private static final String KEY_APP_ROLE = "app_role";

    public static final class AlarmItem {
        public final int id;
        public final String noteId;
        public final String title;
        public final String body;
        public final long atMs;

        public AlarmItem(int id, String noteId, String title, String body, long atMs) {
            this.id = id;
            this.noteId = noteId == null ? "" : noteId;
            this.title = (title == null || title.isEmpty()) ? "随记提醒" : title;
            this.body = body == null ? "" : body.trim();
            this.atMs = atMs;
        }

        public boolean sameScheduleAs(AlarmItem other) {
            return other != null
                && this.id == other.id
                && this.atMs == other.atMs
                && this.title.equals(other.title)
                && this.body.equals(other.body);
        }
    }

    private BriefingAlarmStore() {}

    public static void setAppRole(Context context, String role) {
        String normalized = "partner".equals(role) ? "partner" : "me";
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().putString(KEY_APP_ROLE, normalized).apply();
    }

    public static String getAppRole(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String saved = prefs.getString(KEY_APP_ROLE, null);
        if ("partner".equals(saved) || "me".equals(saved)) {
            return saved;
        }
        try {
            ComponentName partnerAlias = new ComponentName(context, "tech.topicatlas.briefingcards.LauncherPartner");
            int state = context.getPackageManager().getComponentEnabledSetting(partnerAlias);
            if (state == PackageManager.COMPONENT_ENABLED_STATE_ENABLED) {
                return "partner";
            }
        } catch (Exception ignored) {}
        return "me";
    }

    public static int resolveNotificationIconRes(Context context) {
        if ("partner".equals(getAppRole(context))) {
            return R.mipmap.ic_launcher_partner;
        }
        return R.mipmap.ic_launcher_me;
    }

    public static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        if (nm.getNotificationChannel(CHANNEL_ID) != null) return;

        NotificationChannel ch = new NotificationChannel(
            CHANNEL_ID,
            "随记准点提醒",
            NotificationManager.IMPORTANCE_HIGH
        );
        ch.setDescription("准点消息提示音、震动与锁屏详情显示");
        ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        ch.enableVibration(true);
        ch.setVibrationPattern(new long[] { 0, 260, 120, 260 });
        ch.enableLights(true);
        ch.setLightColor(0xFF2F6B57);

        Uri soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
        AudioAttributes attrs = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION_EVENT)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();
        ch.setSound(soundUri, attrs);
        nm.createNotificationChannel(ch);
    }

    public static List<AlarmItem> loadAll(Context context) {
        List<AlarmItem> list = new ArrayList<>();
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String raw = prefs.getString(KEY_ALARMS, "[]");
        try {
            JSONArray arr = new JSONArray(raw);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.optJSONObject(i);
                if (o == null) continue;
                int id = o.optInt("id", 0);
                long atMs = o.optLong("atMs", 0L);
                if (id <= 0 || atMs <= 0L) continue;
                list.add(new AlarmItem(
                    id,
                    o.optString("noteId", ""),
                    o.optString("title", "随记提醒"),
                    o.optString("body", ""),
                    atMs
                ));
            }
        } catch (Exception ignored) {
            // Return empty list on corrupt prefs.
        }
        return list;
    }

    public static void saveAll(Context context, List<AlarmItem> items) {
        JSONArray arr = new JSONArray();
        for (AlarmItem item : items) {
            try {
                JSONObject o = new JSONObject();
                o.put("id", item.id);
                o.put("noteId", item.noteId);
                o.put("title", item.title);
                o.put("body", item.body);
                o.put("atMs", item.atMs);
                arr.put(o);
            } catch (Exception ignored) {}
        }
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().putString(KEY_ALARMS, arr.toString()).apply();
    }

    public static void removeById(Context context, int id) {
        List<AlarmItem> current = loadAll(context);
        List<AlarmItem> kept = new ArrayList<>();
        boolean changed = false;
        for (AlarmItem item : current) {
            if (item.id == id) {
                changed = true;
            } else {
                kept.add(item);
            }
        }
        if (changed) {
            saveAll(context, kept);
        }
    }

    public static PendingIntent buildFirePendingIntent(Context context, AlarmItem item) {
        Intent intent = new Intent(context, BriefingAlarmReceiver.class);
        intent.setAction(ACTION_FIRE_ALARM);
        intent.putExtra("id", item.id);
        intent.putExtra("noteId", item.noteId);
        intent.putExtra("title", item.title);
        intent.putExtra("body", item.body);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        return PendingIntent.getBroadcast(context, item.id, intent, flags);
    }

    public static PendingIntent buildShowPendingIntent(Context context, int requestCode) {
        Intent launch = new Intent(context, MainActivity.class);
        launch.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        return PendingIntent.getActivity(context, requestCode, launch, flags);
    }

    public static void scheduleAlarmClock(Context context, AlarmItem item) {
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        PendingIntent firePi = buildFirePendingIntent(context, item);
        PendingIntent showPi = buildShowPendingIntent(context, item.id);
        try {
            AlarmManager.AlarmClockInfo info = new AlarmManager.AlarmClockInfo(item.atMs, showPi);
            am.setAlarmClock(info, firePi);
        } catch (SecurityException e) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, item.atMs, firePi);
            } else {
                am.set(AlarmManager.RTC_WAKEUP, item.atMs, firePi);
            }
        }
    }

    public static void cancelAlarmClock(Context context, int id) {
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        Intent intent = new Intent(context, BriefingAlarmReceiver.class);
        intent.setAction(ACTION_FIRE_ALARM);
        int flags = PendingIntent.FLAG_NO_CREATE;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent existing = PendingIntent.getBroadcast(context, id, intent, flags);
        if (existing != null) {
            am.cancel(existing);
            existing.cancel();
        }
    }
}
