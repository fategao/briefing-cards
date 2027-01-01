package tech.topicatlas.briefingcards;

import android.Manifest;
import android.content.Context;
import android.os.Build;
import androidx.core.app.NotificationManagerCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.json.JSONObject;

@CapacitorPlugin(
    name = "BriefingAlarm",
    permissions = {
        @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
    }
)
public class BriefingAlarmPlugin extends Plugin {

    private boolean isNotificationGranted() {
        Context ctx = getContext();
        if (ctx == null) return false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (getPermissionState("notifications") != PermissionState.GRANTED) {
                return false;
            }
        }
        return NotificationManagerCompat.from(ctx).areNotificationsEnabled();
    }

    @PluginMethod
    public void checkPermission(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", isNotificationGranted());
        call.resolve(ret);
    }

    @PluginMethod
    public void requestPermission(PluginCall call) {
        Context ctx = getContext();
        if (ctx != null) {
            BriefingAlarmStore.ensureChannel(ctx);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            && getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "notificationsPermsCallback");
            return;
        }
        JSObject ret = new JSObject();
        ret.put("granted", isNotificationGranted());
        call.resolve(ret);
    }

    @PermissionCallback
    private void notificationsPermsCallback(PluginCall call) {
        Context ctx = getContext();
        if (ctx != null) {
            BriefingAlarmStore.ensureChannel(ctx);
        }
        JSObject ret = new JSObject();
        ret.put("granted", isNotificationGranted());
        call.resolve(ret);
    }

    @PluginMethod
    public void syncAlarms(PluginCall call) {
        Context ctx = getContext();
        if (ctx == null) {
            call.reject("Context unavailable");
            return;
        }
        BriefingAlarmStore.ensureChannel(ctx);

        JSArray rawArr = call.getArray("alarms");
        long now = System.currentTimeMillis();
        List<BriefingAlarmStore.AlarmItem> desired = new ArrayList<>();
        Set<Integer> desiredIds = new HashSet<>();

        if (rawArr != null) {
            for (int i = 0; i < rawArr.length(); i++) {
                JSONObject o = rawArr.optJSONObject(i);
                if (o == null) continue;
                int id = o.optInt("id", 0);
                long atMs = o.optLong("atMs", 0L);
                if (id <= 0 || id == BriefingAlarmStore.TEST_ALARM_ID || atMs <= now + 1000L) continue;
                desiredIds.add(id);
                desired.add(new BriefingAlarmStore.AlarmItem(
                    id,
                    o.optString("noteId", ""),
                    o.optString("title", "随记提醒"),
                    o.optString("body", ""),
                    atMs
                ));
            }
        }

        List<BriefingAlarmStore.AlarmItem> existing = BriefingAlarmStore.loadAll(ctx);
        Map<Integer, BriefingAlarmStore.AlarmItem> existingMap = new HashMap<>();
        for (BriefingAlarmStore.AlarmItem item : existing) {
            existingMap.put(item.id, item);
            if (!desiredIds.contains(item.id)) {
                BriefingAlarmStore.cancelAlarmClock(ctx, item.id);
            }
        }

        for (BriefingAlarmStore.AlarmItem item : desired) {
            BriefingAlarmStore.AlarmItem prev = existingMap.get(item.id);
            if (prev != null && prev.sameScheduleAs(item)) {
                continue;
            }
            if (prev != null) {
                BriefingAlarmStore.cancelAlarmClock(ctx, item.id);
            }
            BriefingAlarmStore.scheduleAlarmClock(ctx, item);
        }

        BriefingAlarmStore.saveAll(ctx, desired);

        JSObject ret = new JSObject();
        ret.put("count", desired.size());
        call.resolve(ret);
    }

    @PluginMethod
    public void scheduleTest(PluginCall call) {
        Context ctx = getContext();
        if (ctx == null) {
            call.reject("Context unavailable");
            return;
        }
        BriefingAlarmStore.ensureChannel(ctx);
        BriefingAlarmStore.AlarmItem testItem = new BriefingAlarmStore.AlarmItem(
            BriefingAlarmStore.TEST_ALARM_ID,
            "test",
            "近期待办 · 提醒测试",
            "准点触发 + 清脆提示音 + 锁屏完整详情正常！",
            System.currentTimeMillis() + 3_000L
        );
        BriefingAlarmStore.scheduleAlarmClock(ctx, testItem);
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }
}
