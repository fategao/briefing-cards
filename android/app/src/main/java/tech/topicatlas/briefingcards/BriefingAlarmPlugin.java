package tech.topicatlas.briefingcards;

import android.Manifest;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

@CapacitorPlugin(
    name = "BriefingAlarm",
    permissions = {
        @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
    }
)
public class BriefingAlarmPlugin extends Plugin {

    private final ExecutorService downloadExecutor = Executors.newSingleThreadExecutor();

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
    public void getAppVersion(PluginCall call) {
        Context ctx = getContext();
        if (ctx == null) {
            call.reject("Context unavailable");
            return;
        }
        try {
            PackageInfo info = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            long versionCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? info.getLongVersionCode()
                : info.versionCode;
            JSObject ret = new JSObject();
            ret.put("versionCode", versionCode);
            ret.put("versionName", info.versionName == null ? "1.0" : info.versionName);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to read app version: " + e.getMessage());
        }
    }

    @PluginMethod
    public void downloadAndInstallApk(PluginCall call) {
        final Context ctx = getContext();
        if (ctx == null) {
            call.reject("Context unavailable");
            return;
        }
        final String downloadUrl = call.getString("url", "");
        if (downloadUrl == null || !downloadUrl.startsWith("https://")) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("error", "无效的更新包地址");
            call.resolve(ret);
            return;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            && !ctx.getPackageManager().canRequestPackageInstalls()) {
            Intent settingsIntent = new Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:" + ctx.getPackageName())
            );
            settingsIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(settingsIntent);
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("needsInstallPermission", true);
            ret.put("error", "请先开启「允许安装未知应用」，返回后再点一次立即更新");
            call.resolve(ret);
            return;
        }

        downloadExecutor.execute(() -> {
            HttpURLConnection conn = null;
            try {
                File cacheDir = ctx.getCacheDir();
                File[] oldFiles = cacheDir.listFiles();
                if (oldFiles != null) {
                    for (File f : oldFiles) {
                        if (f.getName().startsWith("briefing-cards-update") && f.getName().endsWith(".apk")) {
                            //noinspection ResultOfMethodCallIgnored
                            f.delete();
                        }
                    }
                }
                File outFile = new File(cacheDir, "briefing-cards-update-" + System.currentTimeMillis() + ".apk");

                URL url = new URL(downloadUrl);
                conn = (HttpURLConnection) url.openConnection();
                conn.setUseCaches(false);
                conn.setInstanceFollowRedirects(true);
                conn.setConnectTimeout(15_000);
                conn.setReadTimeout(60_000);
                String uaVersion = "1.9";
                try {
                    PackageInfo pi = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
                    if (pi.versionName != null && !pi.versionName.isEmpty()) {
                        uaVersion = pi.versionName;
                    }
                } catch (Exception ignored) {}
                conn.setRequestProperty("Cache-Control", "no-cache");
                conn.setRequestProperty("Pragma", "no-cache");
                conn.setRequestProperty("User-Agent", "briefing-cards-app/" + uaVersion);
                int code = conn.getResponseCode();
                if (code < 200 || code >= 300) {
                    JSObject ret = new JSObject();
                    ret.put("ok", false);
                    ret.put("error", "下载更新包失败（HTTP " + code + "）");
                    call.resolve(ret);
                    return;
                }

                try (InputStream in = conn.getInputStream(); FileOutputStream out = new FileOutputStream(outFile)) {
                    byte[] buf = new byte[16 * 1024];
                    int len;
                    while ((len = in.read(buf)) != -1) {
                        out.write(buf, 0, len);
                    }
                    out.flush();
                }

                Uri apkUri = FileProvider.getUriForFile(
                    ctx,
                    ctx.getPackageName() + ".fileprovider",
                    outFile
                );
                Intent installIntent = new Intent(Intent.ACTION_VIEW);
                installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
                installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(installIntent);

                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            } catch (Exception e) {
                JSObject ret = new JSObject();
                ret.put("ok", false);
                ret.put("error", "更新失败：" + e.getMessage());
                call.resolve(ret);
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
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
            "测试提醒",
            "",
            System.currentTimeMillis() + 3_000L
        );
        BriefingAlarmStore.scheduleAlarmClock(ctx, testItem);
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void setAppIcon(PluginCall call) {
        Context ctx = getContext();
        if (ctx == null) {
            call.reject("Context unavailable");
            return;
        }
        String role = call.getString("role", "me");
        boolean usePartner = "partner".equals(role);
        BriefingAlarmStore.setAppRole(ctx, usePartner ? "partner" : "me");
        PackageManager pm = ctx.getPackageManager();
        ComponentName meAlias = new ComponentName(ctx, "tech.topicatlas.briefingcards.LauncherMe");
        ComponentName partnerAlias = new ComponentName(ctx, "tech.topicatlas.briefingcards.LauncherPartner");

        int desiredMe = usePartner
            ? PackageManager.COMPONENT_ENABLED_STATE_DISABLED
            : PackageManager.COMPONENT_ENABLED_STATE_ENABLED;
        int desiredPartner = usePartner
            ? PackageManager.COMPONENT_ENABLED_STATE_ENABLED
            : PackageManager.COMPONENT_ENABLED_STATE_DISABLED;

        boolean changed = false;
        if (pm.getComponentEnabledSetting(meAlias) != desiredMe) {
            pm.setComponentEnabledSetting(meAlias, desiredMe, PackageManager.DONT_KILL_APP);
            changed = true;
        }
        if (pm.getComponentEnabledSetting(partnerAlias) != desiredPartner) {
            pm.setComponentEnabledSetting(partnerAlias, desiredPartner, PackageManager.DONT_KILL_APP);
            changed = true;
        }

        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("role", usePartner ? "partner" : "me");
        ret.put("changed", changed);
        call.resolve(ret);
    }

    @PluginMethod
    public void openNotificationSettings(PluginCall call) {
        Context ctx = getContext();
        if (ctx == null) {
            call.reject("Context unavailable");
            return;
        }
        BriefingAlarmStore.ensureChannel(ctx);
        try {
            Intent intent;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                intent = new Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS);
                intent.putExtra(Settings.EXTRA_APP_PACKAGE, ctx.getPackageName());
                intent.putExtra(Settings.EXTRA_CHANNEL_ID, BriefingAlarmStore.CHANNEL_ID);
            } else {
                intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                intent.putExtra("app_package", ctx.getPackageName());
                intent.putExtra("app_uid", ctx.getApplicationInfo().uid);
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception e) {
            try {
                Intent fallback = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                fallback.putExtra(Settings.EXTRA_APP_PACKAGE, ctx.getPackageName());
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(fallback);
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            } catch (Exception e2) {
                JSObject ret = new JSObject();
                ret.put("ok", false);
                ret.put("error", e2.getMessage());
                call.resolve(ret);
            }
        }
    }
}
