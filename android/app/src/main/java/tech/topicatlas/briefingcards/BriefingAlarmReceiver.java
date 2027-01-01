package tech.topicatlas.briefingcards;

import android.Manifest;
import android.app.AlarmManager;
import android.app.Notification;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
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
        if (pm != null) {
            try {
                PowerManager.WakeLock wakeLock = pm.newWakeLock(
                    PowerManager.SCREEN_BRIGHT_WAKE_LOCK | PowerManager.ACQUIRE_CAUSES_WAKEUP,
                    "briefingcards:AlarmScreenWakeLock"
                );
                // Let the timed wakelock auto-release after 5s so the lock screen actually lights up.
                wakeLock.acquire(5_000L);
            } catch (Exception ignored) {
                try {
                    PowerManager.WakeLock partial = pm.newWakeLock(
                        PowerManager.PARTIAL_WAKE_LOCK,
                        "briefingcards:AlarmWakeLock"
                    );
                    partial.acquire(5_000L);
                } catch (Exception ignored2) {}
            }
        }

        int id = intent.getIntExtra("id", (int) (System.currentTimeMillis() & 0x7fffffff));
        String title = intent.getStringExtra("title");
        String body = intent.getStringExtra("body");
        if (title == null || title.trim().isEmpty()) title = "随记提醒";
        else title = title.trim();
        String cleanBody = body == null ? "" : body.trim();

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
        int iconRes = BriefingAlarmStore.resolveNotificationIconRes(context);
        Bitmap largeIcon = null;
        try {
            largeIcon = BitmapFactory.decodeResource(context.getResources(), iconRes);
        } catch (Exception ignored) {}

        NotificationCompat.Builder publicBuilder = new NotificationCompat.Builder(context, BriefingAlarmStore.CHANNEL_ID)
            .setSmallIcon(iconRes)
            .setContentTitle(title)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC);
        if (largeIcon != null) {
            publicBuilder.setLargeIcon(largeIcon);
        }
        if (!cleanBody.isEmpty()) {
            publicBuilder.setContentText(cleanBody);
        }
        Notification publicVersion = publicBuilder.build();

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, BriefingAlarmStore.CHANNEL_ID)
            .setSmallIcon(iconRes)
            .setContentTitle(title)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setPublicVersion(publicVersion)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setSound(soundUri)
            .setVibrate(new long[] { 0, 260, 120, 260 })
            .setShowWhen(true)
            .setAutoCancel(true)
            .setContentIntent(contentPi);
        if (largeIcon != null) {
            builder.setLargeIcon(largeIcon);
        }

        if (!cleanBody.isEmpty()) {
            builder.setContentText(cleanBody)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(cleanBody).setBigContentTitle(title));
        }

        NotificationManagerCompat.from(context).notify(id, builder.build());

        if (id != BriefingAlarmStore.TEST_ALARM_ID) {
            BriefingAlarmStore.removeById(context, id);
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
