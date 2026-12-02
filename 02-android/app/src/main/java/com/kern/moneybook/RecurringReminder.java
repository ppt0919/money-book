package com.kern.moneybook;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.util.Calendar;

/**
 * RecurringReminder —— 周期账单到期本地提醒。
 *
 * 数据来源：网页侧每次保存账本时，通过 NativeBridge.syncRecurring(json) 把周期账单同步到
 *   App 私有目录 recurring.json。这里读取它，用 AlarmManager 每天早上定时检查，
 *   若有「今天到期且今天还没提醒过」的账单，就发一条系统本地通知。完全不联网。
 *
 * 触发时机：
 *   - 每天 09:00 定时（AlarmManager.setInexactRepeating 或 set 后在 receiver 里再排下一天）
 *   - 开机后重排（BOOT_COMPLETED）
 *   - App 每次启动也重排一次，防止被系统清理
 */
public class RecurringReminder {

    public static final String CHANNEL_ID = "recurring_reminder";
    public static final int NOTIF_ID = 9527;
    private static final String PREF = "moneybook";
    private static final String RECURRING_FILE = "recurring.json";

    /** 安排/重排每日闹钟（在 App 启动或数据变更后调用） */
    public static void schedule(Context ctx) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        Intent i = new Intent(ctx, CheckReceiver.class);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
        PendingIntent pi = PendingIntent.getBroadcast(ctx, 0, i, flags);

        Calendar next = Calendar.getInstance();
        next.set(Calendar.HOUR_OF_DAY, 9);
        next.set(Calendar.MINUTE, 0);
        next.set(Calendar.SECOND, 0);
        next.set(Calendar.MILLISECOND, 0);
        if (next.getTimeInMillis() <= System.currentTimeMillis()) {
            next.add(Calendar.DAY_OF_MONTH, 1);
        }
        // 每天 09:00 触发一次（精确度允许宽松，省电）
        am.setInexactRepeating(AlarmManager.RTC_WAKEUP, next.getTimeInMillis(),
                AlarmManager.INTERVAL_DAY, pi);
    }

    /** 读 recurring.json，找出今天到期且今天没提醒过的，发通知 */
    public static void checkAndNotify(Context ctx) {
        SharedPreferences prefs = ctx.getSharedPreferences(PREF, Context.MODE_PRIVATE);
        if (!prefs.getBoolean("recurring_notify_enabled", true)) return;

        String today = todayStr();
        JSONArray arr = readRecurring(ctx);
        if (arr == null || arr.length() == 0) return;

        StringBuilder dueList = new StringBuilder();
        int count = 0;
        String lastNotified = prefs.getString("recurring_last_notified", "");

        for (int i = 0; i < arr.length(); i++) {
            try {
                JSONObject r = arr.getJSONObject(i);
                String nextDate = r.optString("nextDate", "");
                // 到期日 <= 今天（含逾期未记）都提醒；简单起见只提醒当天及逾期
                if (nextDate.isEmpty() || nextDate.compareTo(today) > 0) continue;
                String key = r.optString("id", nextDate) + "@" + today;
                if (lastNotified.contains(key)) continue; // 今天已提醒过
                String name = r.optString("name", "周期账单");
                double amt = r.optDouble("amount", 0);
                if (count > 0) dueList.append("\n");
                dueList.append("· ").append(name).append("  ¥").append(fmt(amt));
                count++;
                lastNotified = lastNotified + key + ",";
            } catch (Exception ignore) {}
        }

        if (count > 0) {
            notify(ctx, count, dueList.toString());
            prefs.edit().putString("recurring_last_notified", lastNotified).apply();
        }
    }

    private static JSONArray readRecurring(Context ctx) {
        File f = new File(ctx.getFilesDir(), RECURRING_FILE);
        if (!f.exists()) return null;
        try (FileInputStream in = new FileInputStream(f)) {
            byte[] buf = new byte[(int) f.length()];
            int r = in.read(buf);
            if (r <= 0) return null;
            return new JSONArray(new String(buf, 0, r, "UTF-8"));
        } catch (Exception e) {
            return null;
        }
    }

    private static String fmt(double v) {
        if (v == Math.floor(v)) return String.valueOf((long) v);
        return String.format(java.util.Locale.CHINA, "%.2f", v);
    }

    private static String todayStr() {
        Calendar c = Calendar.getInstance();
        return String.format(java.util.Locale.CHINA, "%04d-%02d-%02d",
                c.get(Calendar.YEAR), c.get(Calendar.MONTH) + 1, c.get(Calendar.DAY_OF_MONTH));
    }

    public static void notify(Context ctx, int count, String lines) {
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "周期账单提醒",
                    NotificationManager.IMPORTANCE_DEFAULT);
            ch.setDescription("周期账单到期提醒");
            nm.createNotificationChannel(ch);
        }
        // 点击通知回到 App
        Intent open = new Intent(ctx, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int pflags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) pflags |= PendingIntent.FLAG_IMMUTABLE;
        PendingIntent pi = PendingIntent.getActivity(ctx, 0, open, pflags);

        Notification.Builder b;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            b = new Notification.Builder(ctx, CHANNEL_ID);
        } else {
            b = new Notification.Builder(ctx);
        }
        b.setSmallIcon(android.R.drawable.ic_dialog_info)
                .setContentTitle("有 " + count + " 笔周期账单今天到期")
                .setContentText(lines.split("\n")[0])
                .setStyle(new Notification.BigTextStyle().bigText(lines))
                .setContentIntent(pi)
                .setAutoCancel(true);
        nm.notify(NOTIF_ID, b.build());
    }

    /** 每天检查的广播接收器 */
    public static class CheckReceiver extends BroadcastReceiver {
        @Override
        public void onReceive(Context context, Intent intent) {
            checkAndNotify(context);
            schedule(context); // 排下一天（setInexactRepeating 已递归，这里冗余无害）
        }
    }

    /** 开机后重排闹钟 */
    public static class BootReceiver extends BroadcastReceiver {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())) {
                schedule(context);
            }
        }
    }
}
