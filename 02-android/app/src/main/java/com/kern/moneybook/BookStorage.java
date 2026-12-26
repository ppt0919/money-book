package com.kern.moneybook;

import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name="BookStorage")
public class BookStorage extends Plugin {
    private SQLiteDatabase open() {
        SQLiteDatabase db = getContext().openOrCreateDatabase("moneybook.sqlite", 0, null);
        db.execSQL("CREATE TABLE IF NOT EXISTS records(k TEXT PRIMARY KEY, v TEXT NOT NULL)");
        return db;
    }

    @PluginMethod public void read(PluginCall call) {
        try (SQLiteDatabase db=open();
             Cursor c=db.rawQuery("SELECT k,substr(v,1,100000),length(v) FROM records",null)) {
            JSObject rows = new JSObject();
            while(c.moveToNext()) {
                String key=c.getString(0);
                StringBuilder value=new StringBuilder(c.getString(1));
                // Keep each part under the Android CursorWindow limit even for full snapshots.
                for (int i=100001; i<=c.getInt(2); i+=100000) {
                    try(Cursor part=db.rawQuery("SELECT substr(v,?,100000) FROM records WHERE k=?",
                            new String[]{String.valueOf(i),key})) {
                        if (!part.moveToFirst()) throw new IllegalStateException();
                        value.append(part.getString(0));
                    }
                }
                rows.put(key,value.toString());
            }
            JSObject result=new JSObject();
            result.put("records", rows);
            call.resolve(result);
        } catch(Exception e) { call.reject("本机 SQLite 读取失败"); }
    }

    @PluginMethod public void write(PluginCall call) {
        try (SQLiteDatabase db=open()) {
            db.beginTransaction();
            try {
                int expected=call.getInt("expected",0);
                try(Cursor c=db.rawQuery("SELECT v FROM records WHERE k='rev'",null)) {
                    int rev=c.moveToFirst()?c.getInt(0):0;
                    if(expected!=-1 && expected!=rev) {
                        call.reject("另一窗口已修改账本，请刷新后再试");
                        return;
                    }
                }
                JSArray remove=call.getArray("remove");
                for(int i=0;i<remove.length();i++) db.delete("records","k=?",new String[]{remove.getString(i)});
                JSObject values=call.getObject("values");
                java.util.Iterator<String> keys=values.keys();
                while(keys.hasNext()) {
                    String key=keys.next();
                    db.execSQL("INSERT OR REPLACE INTO records VALUES(?,?)",new Object[]{key,values.getString(key)});
                }
                db.setTransactionSuccessful();
            } finally { db.endTransaction(); }
            call.resolve();
        } catch(Exception e) { call.reject("本机 SQLite 写入失败"); }
    }
}
