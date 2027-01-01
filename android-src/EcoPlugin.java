package com.alreader.webreader;

import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import org.json.JSONObject;

/**
 * Связь с приложением «Полка»:
 *  - publish: снимок библиотеки в файл, который Полка читает через EcoProvider;
 *  - take: книга, которую Полка попросила добавить или открыть;
 *  - openPolka: кнопка «Синхронизировать» в настройках.
 */
@CapacitorPlugin(name = "Eco")
public class EcoPlugin extends Plugin {
    static final String POLKA = "app.polka.tracker";
    static final String ACTION_OPEN = "com.alreader.webreader.OPEN_BOOK";
    static final String FILE = "eco_library.json";
    private static String pending;

    @PluginMethod
    public void publish(PluginCall call) {
        String data = call.getString("data");
        if (data == null) { call.reject("no data"); return; }
        try {
            File dir = getContext().getFilesDir();
            File tmp = new File(dir, FILE + ".tmp");
            try (FileOutputStream out = new FileOutputStream(tmp)) {
                out.write(data.getBytes("UTF-8"));
            }
            if (!tmp.renameTo(new File(dir, FILE))) throw new Exception("rename failed");
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void take(PluginCall call) {
        JSObject r = new JSObject();
        synchronized (EcoPlugin.class) {
            if (pending != null) r.put("request", pending);
            pending = null;
        }
        call.resolve(r);
    }

    @PluginMethod
    public void openPolka(PluginCall call) {
        JSObject r = new JSObject();
        Intent i = getContext().getPackageManager().getLaunchIntentForPackage(POLKA);
        if (i != null) {
            i.putExtra("eco_sync", true);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            getContext().startActivity(i);
        }
        r.put("ok", i != null);
        call.resolve(r);
    }

    /** Вызывается из MainActivity: забирает файл из Полки в свой кэш и запоминает просьбу для веб-части. */
    static void handle(Context ctx, Intent intent) {
        if (intent == null || !ACTION_OPEN.equals(intent.getAction())) return;
        intent.setAction(Intent.ACTION_MAIN); // не выполнять повторно при пересоздании окна
        try {
            JSONObject o = new JSONObject();
            String eid = intent.getStringExtra("eid");
            if (eid != null) o.put("eid", eid);
            String title = intent.getStringExtra("title");
            if (title != null) o.put("title", title);
            String author = intent.getStringExtra("author");
            if (author != null) o.put("author", author);
            Uri uri = intent.getData();
            if (uri != null) {
                String name = displayName(ctx, uri);
                File dir = new File(ctx.getCacheDir(), "eco_in");
                if (!dir.isDirectory() && !dir.mkdirs()) return;
                File[] old = dir.listFiles();
                if (old != null) for (File f : old) f.delete();
                File dst = new File(dir, name);
                try (InputStream in = ctx.getContentResolver().openInputStream(uri);
                     OutputStream out = new FileOutputStream(dst)) {
                    byte[] buf = new byte[64 * 1024];
                    int n;
                    while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                }
                o.put("name", name);
                o.put("path", dst.getAbsolutePath());
            }
            synchronized (EcoPlugin.class) {
                pending = o.toString();
            }
        } catch (Exception e) {
            android.util.Log.w("Eco", e);
        }
    }

    private static String displayName(Context ctx, Uri uri) {
        String name = null;
        try (Cursor c = ctx.getContentResolver().query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (c != null && c.moveToFirst()) name = c.getString(0);
        } catch (Exception ignored) { }
        if (name == null || name.isEmpty()) name = uri.getLastPathSegment();
        if (name == null || name.isEmpty()) name = "book.fb2";
        name = name.replaceAll("[\\\\/]", "_");
        return name.startsWith(".") ? "book" + name : name;
    }
}
