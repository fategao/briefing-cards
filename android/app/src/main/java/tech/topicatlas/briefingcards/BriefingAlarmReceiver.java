package tech.topicatlas.briefingcards;

import android.Manifest;
import android.app.AlarmManager;
import android.app.Notification;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import java.util.ArrayList;
import java.util.List;

public class BriefingAlarmReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (BriefingAlarmStore.ACTION_FIRE_ALARM.equals(action)) {
            handleFireAlarm(context, intent);
        } else if (
            Intent.ACTION_BOOT_COMPLETED.equals(action)
                || "android.intent.action.QUICKBOOT_POWERON".equals(action)
                || AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED.equals(action)
        ) {
            restoreAllAlarms(context);
        }
    }

    @SuppressWarnings("deprecation")
    private void handleFireAlarm(Context context, Intent intent) {
        PowerManager pm = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
        PowerManager.WakeLock wakeLock = null;
        if (pm != null) {
            try {
                wakeLock = pm.newWakeLock(
                    PowerManager.SCREEN_BRIGHT_WAKE_LOCK | PowerManager.ACQUIRE_CAUSES_WAKEUP,
                    "briefingcards:AlarmScreenWakeLock"
                );
                wakeLock.acquire(5_000L);
            } catch (Exception ignored) {
                try {
                    wakeLock = pm.newWakeLock(
                        PowerManager.PARTIAL_WAKE_LOCK,
                        "briefingcards:AlarmWakeLock"
                    );
                    wakeLock.acquire(8_000L);
                } catch (Exception ignored2) {}
            }
        }

        try {
            int id = intent.getIntExtra("id", (int) (System.currentTimeMillis() & 0x7fffffff));
            String title = intent.getStringExtra("title");
            String body = intent.getStringExtra("body");
            if (title == null || title.isEmpty()) title = "随记提醒";
            if (body == null || body.isEmpty()) body = "你有一条到点提醒，点此查看。";

            BriefingAlarmStore.ensureChannel(context);

            if (
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                    && ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
                        != PackageManager.PERMISSION_GRANTED
            ) {
                return;
            }

            PendingIntent contentPi = BriefingAlarmStore.buildShowPendingIntent(context, id);
            Uri soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);

            Notification notification = new NotificationCompat.Builder(context, BriefingAlarmStore.CHANNEL_ID)
                .setSmallIcon(context.getApplicationInfo().icon)
                .setSubText("随记提醒")
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(
                    new NotificationCompat.BigTextStyle()
                        .bigText(body)
                        .setBigContentTitle(title)
                        .setSummaryText("近期待办")
                )
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_REMINDER)
                .setSound(soundUri)
                .setVibrate(new long[] { 0, 260, 120, 260 })
                .setShowWhen(true)
                .setAutoCancel(true)
                .setContentIntent(contentPi)
                .build();

            NotificationManagerCompat.from(context).notify(id, notification);

            if (id != BriefingAlarmStore.TEST_ALARM_ID) {
                BriefingAlarmStore.removeById(context, id);
            }
        } finally {
            if (wakeLock != null && wakeLock.isHeld()) {
                try {
                    wakeLock.release();
                } catch (Exception ignored) {}
            }
        }
    }

    private void restoreAllAlarms(Context context) {
        long now = System.currentTimeMillis();
        List<BriefingAlarmStore.AlarmItem> all = BriefingAlarmStore.loadAll(context);
        List<BriefingAlarmStore.AlarmItem> future = new ArrayList<>();
        for (BriefingAlarmStore.AlarmItem item : all) {
            if (item.atMs > now + 1000L) {
                BriefingAlarmStore.scheduleAlarmClock(context, item);
                future.add(item);
            }
        }
        BriefingAlarmStore.saveAll(context, future);
    }
}
