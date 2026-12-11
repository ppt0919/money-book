package com.kern.moneybook;

import android.annotation.SuppressLint;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.provider.Settings;
import android.text.TextUtils;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
import androidx.appcompat.app.AppCompatActivity;

import org.json.JSONArray;

import android.net.Uri;
import android.os.Environment;
import android.util.Base64;
import android.content.ContentValues;
import android.provider.MediaStore;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;
import java.nio.charset.StandardCharsets;

public class MainActivity extends AppCompatActivity {
    private WebView webView;
    private WebBridge bridge;
    private static final String PENDING_FILE = "pending_pay.json";

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        webView = new WebView(this);
        setContentView(webView);

        WebSettings ws = webView.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);          // localStorage 支持（关键）
        ws.setDatabaseEnabled(true);
        ws.setAllowFileAccess(true);
        ws.setAllowContentAccess(true);
        ws.setCacheMode(WebSettings.LOAD_DEFAULT);
        ws.setMediaPlaybackRequiresUserGesture(false);
        ws.setUseWideViewPort(true);
        ws.setLoadWithOverviewMode(true);
        ws.setSupportZoom(false);               // 禁用缩放，配合 viewport
        ws.setBuiltInZoomControls(false);
        ws.setTextZoom(100);                    // 不随系统字体缩放而破版

        // 暴露给网页的原生桥：查询/开启微信支付通知监听权限
        bridge = new WebBridge();
        webView.addJavascriptInterface(bridge, "NativeBridge");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                // 页面加载完成后，注入原生侧待处理的微信支付账单
                flushPendingPay();
            }
        });
        webView.setWebChromeClient(new android.webkit.WebChromeClient() {
            // 彻底消除安卓 WebView 的「网页为…的网页显示」系统对话框。
            // 我们的极简记账 App 全部用应用内弹层（confirmModal/promptModal 等），
            // 因此这里把 JS 的 alert/confirm/prompt 全部拦截：alert/prompt 直接拦掉不再显示，
            // confirm 直接返回 true（等同于确认），保证任何遗漏的原生调用都不会弹"网页"标题。

            @Override
            public boolean onJsAlert(WebView view, String url, String message, android.webkit.JsResult result) {
                result.confirm();   // 静默关掉，不弹系统框
                return true;
            }

            @Override
            public boolean onJsConfirm(WebView view, String url, String message, android.webkit.JsResult result) {
                result.confirm();   // 视为确认，不弹系统框
                return true;
            }

            @Override
            public boolean onJsPrompt(WebView view, String url, String message, String defaultValue,
                                      android.webkit.JsPromptResult result) {
                result.confirm(defaultValue);   // 返回默认值，不弹系统框
                return true;
            }
        });

        webView.loadUrl("file:///android_asset/index.html");

        // 安排周期账单每日提醒（数据由网页侧 syncRecurring 同步过来）
        try { com.kern.moneybook.RecurringReminder.schedule(this); } catch (Exception ignore) {}
    }

    @Override
    protected void onResume() {
        super.onResume();
        // 每次回到前台也尝试注入（通知可能是在 App 后台时收到的）
        if (webView != null) {
            webView.post(this::flushPendingPay);
        }
        // 回到前台顺带补检查一次周期账单是否到期（App 未开时靠闹钟，开了就立刻补一次）
        try { com.kern.moneybook.RecurringReminder.checkAndNotify(this); } catch (Exception ignore) {}
    }

    /** 读取 pending_pay.json，注入 WebView 的 localStorage；确认网页已处理后清空文件（未就绪则保留重试） */
    private void flushPendingPay() {
        File f = new File(getFilesDir(), PENDING_FILE);
        if (!f.exists()) return;
        String json;
        try (FileInputStream in = new FileInputStream(f)) {
            byte[] buf = new byte[(int) f.length()];
            int r = in.read(buf);
            if (r <= 0) { f.delete(); return; }
            json = new String(buf, 0, r, "UTF-8");
        } catch (Exception e) {
            return;
        }
        // 校验是合法 JSON 数组
        try { new JSONArray(json); } catch (Exception e) { f.delete(); return; }
        if (TextUtils.isEmpty(json) || json.equals("[]")) { f.delete(); return; }

        final String payload = json;
        // 调用网页里的 window.receiveWeChatPay(json)。用 JSONObject.quote 安全转义字符串。
        String quoted;
        try { quoted = org.json.JSONObject.quote(payload); }
        catch (Exception e) { quoted = "\"[]\""; }
        // 返回值约定：1=网页已处理（无论新增几笔，含全部判重）；0=网页未就绪（receiveWeChatPay 还不存在）；-1=执行异常。
        // 只有明确“已处理”才删除待处理文件，否则保留，等页面加载完成 / 下次回到前台再注入，避免冷启动竞态丢单。
        String js = "(function(){try{"
                + "if(typeof window.receiveWeChatPay==='function'){window.receiveWeChatPay(" + quoted + ");return 1;}"
                + "return 0;}catch(e){return -1;}})()";
        webView.evaluateJavascript(js, value -> {
            String v = value == null ? "" : value.trim();
            if ("1".equals(v)) {
                // 网页已处理（含全部按规则判重的情况），删除待处理文件，避免重复注入
                try { f.delete(); } catch (Exception ignore) {}
            }
            // v 为 0 / -1 / null（页面 JS 尚未加载）时保留文件，交给 onPageFinished 或下次 onResume 重试
        });
    }

    /** 判断本 App 是否已获得「通知使用权」 */
    private boolean isNotificationAccessGranted() {
        String flat = Settings.Secure.getString(getContentResolver(), "enabled_notification_listeners");
        if (flat == null) return false;
        String pkg = getPackageName();
        return flat.contains(pkg);
    }

    private void openNotificationAccessSettings() {
        try {
            Intent intent = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
            startActivity(intent);
        } catch (Exception e) {
            Toast.makeText(this, "请到 设置→通知→通知使用权 里开启「记账本」", Toast.LENGTH_LONG).show();
        }
    }

    /** 网页可调用：NativeBridge.isWxPayGranted() / NativeBridge.openWxPaySettings() */
    class WebBridge {
        @JavascriptInterface
        public boolean isWxPayGranted() {
            return isNotificationAccessGranted();
        }

        @JavascriptInterface
        public void openWxPaySettings() {
            runOnUiThread(MainActivity.this::openNotificationAccessSettings);
        }

        @JavascriptInterface
        public String platform() {
            return "android";
        }

        /** 网页保存账本时，把周期账单数组同步到原生（用于到期本地通知） */
        @JavascriptInterface
        public void syncRecurring(String json) {
            try {
                java.io.File f = new java.io.File(getFilesDir(), "recurring.json");
                java.io.FileOutputStream out = new java.io.FileOutputStream(f);
                out.write(json.getBytes("UTF-8"));
                out.close();
                // 数据变了，重排闹钟并立即检查一次
                runOnUiThread(() -> {
                    try { RecurringReminder.schedule(MainActivity.this); } catch (Exception ignore) {}
                });
            } catch (Exception ignore) {}
        }

        /** 读取/设置「周期提醒」总开关 */
        @JavascriptInterface
        public boolean getRecurringNotifyEnabled() {
            return getSharedPreferences("moneybook", MODE_PRIVATE).getBoolean("recurring_notify_enabled", true);
        }

        @JavascriptInterface
        public void setRecurringNotifyEnabled(boolean on) {
            getSharedPreferences("moneybook", MODE_PRIVATE).edit()
                    .putBoolean("recurring_notify_enabled", on).apply();
        }

        /**
         * 网页导出备份：把 base64 字节写入手机「下载/Download」目录。
         * 返回 true 表示保存成功。mime 可为 application/json 或 application/zip。
         */
        @JavascriptInterface
        public boolean saveBase64File(String filename, String base64, String mime) {
            try {
                byte[] data = Base64.decode(base64, Base64.DEFAULT);
                if (android.os.Build.VERSION.SDK_INT >= 29) {
                    // Android 10+ 用 MediaStore 写入 Downloads（无需存储权限）
                    ContentValues cv = new ContentValues();
                    cv.put(MediaStore.MediaColumns.DISPLAY_NAME, filename);
                    cv.put(MediaStore.MediaColumns.MIME_TYPE, mime == null ? "application/octet-stream" : mime);
                    cv.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                    Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                    if (uri == null) return false;
                    OutputStream os = getContentResolver().openOutputStream(uri);
                    os.write(data);
                    os.close();
                    return true;
                } else {
                    File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                    if (!dir.exists()) dir.mkdirs();
                    File out = new File(dir, filename);
                    FileOutputStream fos = new FileOutputStream(out);
                    fos.write(data);
                    fos.close();
                    return true;
                }
            } catch (Exception e) {
                return false;
            }
        }

        /**
         * 读取用户选中的文件：若是 .zip 压缩包，取出其中第一个 .json 备份并返回其文本；
         * 若是普通 .json，直接返回全文。失败返回空串。
         */
        @JavascriptInterface
        public String readBackupText(String contentUri) {
            try {
                InputStream in = getContentResolver().openInputStream(Uri.parse(contentUri));
                if (in == null) return "";
                byte[] all = readAll(in);
                in.close();
                // 判断 zip：前两字节 'PK'
                if (all.length > 4 && all[0] == 0x50 && all[1] == 0x4B) {
                    ZipInputStream zis = new ZipInputStream(new java.io.ByteArrayInputStream(all));
                    ZipEntry e;
                    while ((e = zis.getNextEntry()) != null) {
                        String n = e.getName().toLowerCase();
                        if (!e.isDirectory() && n.endsWith(".json")) {
                            byte[] buf = readAll(zis);
                            zis.closeEntry();
                            zis.close();
                            return new String(buf, StandardCharsets.UTF_8);
                        }
                    }
                    // 没找到 .json：取第一个非目录条目
                    zis.close();
                    ZipInputStream z2 = new ZipInputStream(new java.io.ByteArrayInputStream(all));
                    ZipEntry e2;
                    while ((e2 = z2.getNextEntry()) != null) {
                        if (!e2.isDirectory()) {
                            byte[] buf = readAll(z2);
                            z2.close();
                            return new String(buf, StandardCharsets.UTF_8);
                        }
                    }
                    z2.close();
                    return "";
                }
                // 普通 JSON
                return new String(all, StandardCharsets.UTF_8).replace("\uFEFF", "");
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public void pickBackupFile() {
            runOnUiThread(() -> {
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                try {
                    startActivityForResult(intent, REQ_PICK_BACKUP);
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "无法打开文件选择器", Toast.LENGTH_SHORT).show();
                }
            });
        }
    }

    private static final int REQ_PICK_BACKUP = 1001;

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_PICK_BACKUP && resultCode == RESULT_OK && data != null && data.getData() != null) {
            final Uri uri = data.getData();
            final String name = queryDisplayName(uri);
            new Thread(() -> {
                String text = bridge.readBackupText(uri.toString());
                final String t = text;
                runOnUiThread(() -> {
                    if (t == null || t.isEmpty()) {
                        Toast.makeText(MainActivity.this, "读取失败：不是有效的备份文件", Toast.LENGTH_LONG).show();
                        return;
                    }
                    String quotedText = org.json.JSONObject.quote(t);
                    String quotedName = org.json.JSONObject.quote(name);
                    webView.evaluateJavascript(
                        "try{ if(window.onNativeBackupText){ window.onNativeBackupText(" + quotedText + "," + quotedName + "); } }catch(e){}", null);
                });
            }).start();
        }
    }

    /** 查询选中文件的显示名 */
    private String queryDisplayName(Uri uri) {
        try (android.database.Cursor c = getContentResolver().query(uri, null, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                int idx = c.getColumnIndex(android.provider.OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) return c.getString(idx);
            }
        } catch (Exception ignore) {}
        return "backup.json";
    }

    /** 把一个流读全（供 readBackupText 使用） */
    private static byte[] readAll(InputStream in) throws Exception {
        java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int r;
        while ((r = in.read(buf)) > 0) bos.write(buf, 0, r);
        return bos.toByteArray();
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }
}
