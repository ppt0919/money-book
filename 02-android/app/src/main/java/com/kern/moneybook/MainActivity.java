package com.kern.moneybook;

import android.annotation.SuppressLint;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.graphics.Color;
import android.view.View;
import androidx.activity.EdgeToEdge;
import androidx.activity.SystemBarStyle;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
import com.getcapacitor.BridgeActivity;
import android.content.pm.*;


import android.net.Uri;
import android.os.Environment;
import android.util.Base64;
import android.content.ContentValues;
import android.provider.MediaStore;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.nio.charset.StandardCharsets;

public class MainActivity extends BridgeActivity {
    private WebView webView;
    private final WebBridge legacyBridge=new WebBridge();
    private static final String ADD="com.kern.moneybook.ADD";
    private volatile String legacy, action="";
    private final Runnable notifyWeb=()->webView.post(()->webView.evaluateJavascript(
        "window.onBookResume && window.onBookResume()",null));

    @Override protected void onCreate(Bundle state) {
        if(ADD.equals(getIntent().getAction()) && state==null) action="entry";
        registerPlugin(BookStorage.class);
        super.onCreate(state);
        if(webView==null) return;
        if(android.os.Build.VERSION.SDK_INT>=25) {
            try {
                ShortcutInfo add=new ShortcutInfo.Builder(this,"entry").setShortLabel("记一笔")
                    .setIcon(android.graphics.drawable.Icon.createWithResource(this,R.mipmap.ic_launcher))
                    .setIntent(new Intent(this,MainActivity.class).setAction(ADD)).build();
                getSystemService(ShortcutManager.class).setDynamicShortcuts(java.util.Collections.singletonList(add));
            } catch(RuntimeException ignored) {}
        }
        try { RecurringReminder.schedule(this); } catch(Exception ignored) {}
    }

    @Override protected void load() {
        webView=findViewById(com.getcapacitor.android.R.id.webview);
        webView.addJavascriptInterface(legacyBridge,"NativeBridge");
        super.load();
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void readLegacy() {
        WebView reader=new WebView(this);
        reader.getSettings().setAllowFileAccess(true);
        reader.getSettings().setJavaScriptEnabled(true);
        reader.getSettings().setDomStorageEnabled(true);
        reader.getSettings().setBlockNetworkLoads(true);
        reader.setWebViewClient(new WebViewClient(){
            @Override public void onPageFinished(WebView view,String url){
                if(!"file:///android_asset/index.html".equals(url)) return;
                view.evaluateJavascript("Object.fromEntries(Object.keys(localStorage).filter(k=>k.startsWith('moneybook.')||k.startsWith('recentCats_')).map(k=>[k,localStorage.getItem(k)]))",
                    value->{legacy=value; reader.destroy();});
            }
        });
        reader.loadUrl("file:///android_asset/index.html");
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if(ADD.equals(intent.getAction())) action="entry";
        if(webView!=null) notifyWeb.run();
    }
    @Override public void onResume() {
        super.onResume();
        if(webView!=null) notifyWeb.run();
        try { RecurringReminder.checkAndNotify(this); } catch(Exception ignored) {}
    }
    private boolean edgeToEdge;
    private int safeTop = -1, safeBottom = -1;

    // Only extend the WebView once the loaded resource bundle can handle insets.
    private void configureSystemBars(boolean dark) {
        SystemBarStyle style = dark ? SystemBarStyle.dark(Color.TRANSPARENT)
            : SystemBarStyle.light(Color.TRANSPARENT, Color.BLACK);
        EdgeToEdge.enable(this, style, style);
        View content = findViewById(android.R.id.content);
        if (!edgeToEdge) {
            edgeToEdge = true;
            ViewCompat.setOnApplyWindowInsetsListener(content, (view, insets) -> {
                Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars()
                    | WindowInsetsCompat.Type.displayCutout());
                int keyboard = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom;
                // Resize for the keyboard once. The page paints behind both system bars.
                view.setPadding(bars.left, 0, bars.right, keyboard);
                int bottom = Math.max(0, bars.bottom - keyboard);
                if (safeTop != bars.top || safeBottom != bottom) {
                    safeTop = bars.top;
                    safeBottom = bottom;
                    sendSafeArea();
                }
                return WindowInsetsCompat.CONSUMED;
            });
        } else if (safeTop >= 0) {
            // A WebView reload loses its CSS variables even if the window did not resize.
            sendSafeArea();
        }
        ViewCompat.requestApplyInsets(content);
    }

    private void sendSafeArea() {
        webView.evaluateJavascript("window.onBookInsets && window.onBookInsets("
            + safeTop + "," + safeBottom + ")", null);
    }

    class WebBridge {
        @JavascriptInterface public void setSystemBars(boolean dark) {
            runOnUiThread(() -> configureSystemBars(dark));
        }

        @JavascriptInterface public void startLegacyRead() { runOnUiThread(MainActivity.this::readLegacy); }
        @JavascriptInterface public String legacyData(){ return legacy; }
        @JavascriptInterface public String takeAction(){ String result=action; action=""; return result; }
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
                if(filename==null || !filename.equals(new File(filename).getName()) ||
                    !(filename.endsWith(".json")||filename.endsWith(".zip")))return false;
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
        private String readBackupText(String contentUri) {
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
                String text = legacyBridge.readBackupText(uri.toString());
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

}
