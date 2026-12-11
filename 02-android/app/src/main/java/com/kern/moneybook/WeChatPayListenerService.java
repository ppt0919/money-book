package com.kern.moneybook;

import android.app.Notification;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * WeChatPayListenerService —— 监听系统通知，识别「微信支付」扣款通知并解析成账单。
 *
 * 原理：用户在系统设置里授予「通知使用权」后，本服务能收到所有 App 的通知。
 * 当收到微信（com.tencent.mm）的支付通知（标题含"微信支付/支付成功/付款成功"等，
 * 正文含金额）时，解析出金额并追加写入 pending_pay.json，供 MainActivity 启动时
 * 注入到 WebView 的 localStorage 账本里。
 *
 * 说明：仅「读取通知」不涉及登录协议/账号，封号风险≈0。
 */
public class WeChatPayListenerService extends NotificationListenerService {

    private static final String TAG = "WxPayListener";
    // 微信包名
    private static final String PKG_WECHAT = "com.tencent.mm";
    private static final String PENDING_FILE = "pending_pay.json";

    // 金额：¥35.00 / 35.00元 / 付款35元 等
    private static final Pattern AMOUNT_RE = Pattern.compile(
            "(?:[¥￥]\\s*([0-9]+(?:\\.[0-9]{1,2})?))|(?:([0-9]+(?:\\.[0-9]{1,2})?)\\s*元)");
    // 判断是否为「支付/扣款/付款」类（排除收款、转入、退款）
    private static final Pattern PAY_RE = Pattern.compile(
            "支付成功|付款成功|已支付|扣款|消费|支付¥|付款¥|自动扣费|花呗|转账");
    private static final Pattern NOT_PAY_RE = Pattern.compile(
            "收款|退款|转入|收入|到账|红包|转账给你|收到");

    private SharedPreferences prefs;

    @Override
    public void onCreate() {
        super.onCreate();
        prefs = getSharedPreferences("moneybook", Context.MODE_PRIVATE);
    }

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        if (sbn == null) return;
        // 只关心微信
        String pkg = sbn.getPackageName();
        if (!PKG_WECHAT.equals(pkg)) return;
        // 开关：用户可在 App 设置里关闭
        if (prefs != null && !prefs.getBoolean("wxpay_enabled", true)) return;

        Notification n = sbn.getNotification();
        if (n == null) return;
        Bundle ext = n.extras;
        if (ext == null) return;

        CharSequence titleCs = ext.getCharSequence(Notification.EXTRA_TITLE);
        CharSequence textCs = ext.getCharSequence(Notification.EXTRA_TEXT);
        CharSequence bigCs = ext.getCharSequence(Notification.EXTRA_BIG_TEXT);
        CharSequence subCs = ext.getCharSequence(Notification.EXTRA_SUB_TEXT);

        String title = titleCs == null ? "" : titleCs.toString();
        String text = textCs == null ? "" : textCs.toString();
        String big = bigCs == null ? "" : bigCs.toString();
        String sub = subCs == null ? "" : subCs.toString();

        // 折叠/多条通知、会话式通知：很多机型把金额藏在 EXTRA_TEXT_LINES 或 MessagingStyle 里，
        // 单读 EXTRA_TEXT/BIG_TEXT 会漏，这里一并收集（EXTRA_TEXT_LINES / MessagingStyle 需 API 24+）。
        StringBuilder linesSb = new StringBuilder();
        if (android.os.Build.VERSION.SDK_INT >= 24) {
            CharSequence[] lines = ext.getCharSequenceArray(Notification.EXTRA_TEXT_LINES);
            if (lines != null) {
                for (CharSequence cs : lines) {
                    if (cs != null) linesSb.append(' ').append(cs.toString());
                }
            }
            try {
                android.os.Parcelable[] msgs = ext.getParcelableArray(Notification.EXTRA_MESSAGES);
                if (msgs != null) {
                    for (android.os.Parcelable p : msgs) {
                        if (p instanceof Bundle) {
                            CharSequence t = ((Bundle) p).getCharSequence("text");
                            if (t != null) linesSb.append(' ').append(t.toString());
                        }
                    }
                }
            } catch (Throwable ignore) {}
        }
        String extraLines = linesSb.toString();

        String all = title + " " + sub + " " + text + " " + big + " " + extraLines;
        Log.d(TAG, "wechat notif: " + all);

        // 必须看起来像微信支付的扣款通知
        if (!(title.contains("微信支付") || all.contains("微信支付") || sub.contains("微信支付"))) {
            return;
        }
        if (!PAY_RE.matcher(all).find()) return;
        if (NOT_PAY_RE.matcher(all).find()) return; // 收款/退款/红包不记支出

        Double amount = extractAmount(all);
        if (amount == null || amount <= 0) return;

        // 商户/备注：优先 big text，其次 text，再其次折叠通知的行文本；清洗掉金额与“N条新消息”等噪声
        String note = cleanNote(!big.isEmpty() ? big : (!text.isEmpty() ? text : extraLines));
        if (note.isEmpty()) note = cleanNote(title);
        if (note.isEmpty()) note = "微信支付";
        if (note.length() > 30) note = note.substring(0, 30);

        String date = new SimpleDateFormat("yyyy-MM-dd", Locale.CHINA).format(new Date());

        appendPending(amount, note, date);
    }

    private Double extractAmount(String s) {
        Matcher m = AMOUNT_RE.matcher(s);
        while (m.find()) {
            String g = m.group(1) != null ? m.group(1) : m.group(2);
            if (g != null) {
                try { return Double.parseDouble(g); } catch (NumberFormatException ignore) {}
            }
        }
        return null;
    }

    /**
     * 清洗通知文本作为备注：去掉金额、支付动词，以及“3条新消息 / 3条 / 条 / 微信”等折叠通知噪声，
     * 避免把“条”这种字样当成商户备注（历史 bug）。清洗后若为空由调用方回退“微信支付”。
     */
    private String cleanNote(String s) {
        if (s == null) return "";
        String t = s;
        t = t.replaceAll("[¥￥]", " ");
        // 金额（含“元”）；先删数字避免“3条”被拆成“条”
        t = t.replaceAll("\\d+(?:\\.\\d{1,2})?\\s*元?", " ");
        // 折叠/分组通知噪声（长的优先，最后再兜底单字“条”）
        t = t.replaceAll("[0-9]+\\s*条(?:新消息|消息|通知)?", " ");
        t = t.replaceAll("条新消息|条消息|新消息|查看全部|查看更多|点击查看|详情|通知|微信支付|微信|条", " ");
        // 支付类动词（尽量保留商户名）
        t = t.replaceAll("支付成功|付款成功|已支付|支付|付款|扣款|消费|自动扣费|花呗|转账|成功", " ");
        // 合并空白、去首尾标点
        t = t.replaceAll("\\s+", " ").trim();
        t = t.replaceAll("^[·•\\-—:：,，.。\\s]+|[·•\\-—:：,，.。\\s]+$", " ").trim();
        return t;
    }

    /** 追加写入 pending_pay.json（数组），供 MainActivity 读取后注入 WebView */
    private synchronized void appendPending(double amount, String note, String date) {
        File f = new File(getFilesDir(), PENDING_FILE);
        JSONArray arr = new JSONArray();
        if (f.exists()) {
            try (FileInputStream in = new FileInputStream(f)) {
                byte[] buf = new byte[(int) f.length()];
                int r = in.read(buf);
                if (r > 0) {
                    JSONArray old = new JSONArray(new String(buf, 0, r, "UTF-8"));
                    arr = old;
                }
            } catch (Exception e) {
                Log.w(TAG, "read pending failed", e);
            }
        }
        // 去重：最近一条若金额+备注+日期完全相同（10 秒内重复通知），跳过
        try {
            if (arr.length() > 0) {
                JSONObject last = arr.getJSONObject(arr.length() - 1);
                if (Math.abs(last.optDouble("amount") - amount) < 0.001
                        && last.optString("note").equals(note)
                        && System.currentTimeMillis() - last.optLong("ts") < 10000) {
                    return;
                }
            }
        } catch (JSONException ignore) {}

        try {
            JSONObject tx = new JSONObject();
            tx.put("type", "expense");
            tx.put("categoryId", "wechat");
            tx.put("amount", Math.round(amount * 100) / 100.0);
            tx.put("note", note);
            tx.put("date", date);
            tx.put("ts", System.currentTimeMillis());
            arr.put(tx);

            try (FileOutputStream out = new FileOutputStream(f)) {
                out.write(arr.toString().getBytes("UTF-8"));
            }
            Log.d(TAG, "pending pay appended: " + amount + " " + note);
        } catch (Exception e) {
            Log.w(TAG, "write pending failed", e);
        }
    }
}
