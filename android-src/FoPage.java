package com.alreader.webreader;

import android.animation.Animator;
import android.animation.AnimatorListenerAdapter;
import android.animation.ValueAnimator;
import android.app.Activity;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.BitmapShader;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.Typeface;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.util.Base64;
import android.view.Display;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.view.animation.AccelerateDecelerateInterpolator;
import android.view.animation.DecelerateInterpolator;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Страница книги, нарисованная Android. Лежит ПОД прозрачным WebView: всё управление, панели,
 * стекло, снег и жесты — веб-читалка (www/js/native-reader.js), здесь только бумага, текст,
 * маркер и листание. Из JavaScript вызывается синхронно как window.FoNative.
 */
public class FoPage extends View {
    private final Activity act;
    private final WebView web;
    private final Object lock = new Object();

    // геометрия области текста, пиксели устройства (относительно WebView)
    private float vx, vy, vw = 100, vh = 100, u = 1, gap = 40, colW = 100;
    private int perPage = 1;
    private boolean hang = true;

    private FoLayout.Style[] styles = {new FoLayout.Style()};
    private List<FoLayout.Block> blocks = new ArrayList<>();
    private FoLayout.Result res = new FoLayout.Result();
    private int page = 0;
    private boolean on = false;

    private int bg = 0xFFFBF8F1;
    private Bitmap tex;
    private float texSize = 1, texAlpha = 1;
    private boolean texOver;
    private String texBlend = "normal";

    private JSONArray marks = new JSONArray();
    private float real = .6f;
    private String markBlend = "normal";
    private JSONArray hits = new JSONArray();

    private final Map<String, byte[]> images = new HashMap<>();
    private final LinkedHashMap<String, Bitmap> bitmaps = new LinkedHashMap<String, Bitmap>(16, .75f, true) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, Bitmap> e) {
            return size() > 12;
        }
    };
    private final Map<String, Typeface> faces = new HashMap<>();
    private final Map<String, File> userFonts = new HashMap<>();
    private final Map<String, Float> widths = new HashMap<>();
    private final Paint text = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.SUBPIXEL_TEXT_FLAG | Paint.LINEAR_TEXT_FLAG);
    private final Paint img = new Paint(Paint.FILTER_BITMAP_FLAG);

    // анимация листания
    private Bitmap held, animA, animB;
    private boolean holding; // held запомнен перед сменой главы
    private String animKind = "none";
    private float prog;
    private boolean fwd;
    private ValueAnimator anim;
    private int animSeq;

    private final FoCurl turn; // слой с загибом листа (над этим видом)
    private int lead = 0;

    // пометки от руки: картинки, нарисованные веб-кодом (www/js/doodle.js)
    private static final class Over {
        int page;
        float x, y, w, h;
        Bitmap pic;
    }

    private List<Over> overs = new ArrayList<>();
    private String lastOvers = "[]", overBlend = "normal";

    // соседние главы, свёрстанные заранее: переход на них такой же быстрый, как обычная страница
    private static final class Chap {
        FoLayout.Style[] styles;
        List<FoLayout.Block> blocks;
        FoLayout.Result res;
        int lead, page;
        Bitmap pic;
    }

    private final LinkedHashMap<String, Chap> preps = new LinkedHashMap<String, Chap>(8, .75f, true) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, Chap> e) {
            return size() > 2;
        }
    };

    // готовые картинки страниц: соседние рисуются заранее, чтобы листание начиналось сразу
    private final LinkedHashMap<Integer, Bitmap> pics = new LinkedHashMap<Integer, Bitmap>(8, .75f, true) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<Integer, Bitmap> e) {
            return size() > 3;
        }
    };
    private final Handler later;
    private int version;
    private String lastMarks = "", lastHits = "[]";

    public FoPage(Activity a, WebView w, FoCurl curl) {
        super(a);
        act = a;
        web = w;
        turn = curl;
        HandlerThread t = new HandlerThread("fo-pages");
        t.start();
        later = new Handler(t.getLooper());
        setVisibility(INVISIBLE);
    }

    private Bitmap picture(int pg) {
        Bitmap b = pics.get(pg);
        if (b != null && (b.getWidth() != getWidth() || b.getHeight() != getHeight())) b = null;
        if (b == null) {
            b = snap(pg);
            pics.put(pg, b);
        }
        return b;
    }

    /** Нарисованное изменилось: старые картинки не годятся. */
    private void stale() {
        version++;
        pics.clear();
        turn.drop();
        prefetch(120);
    }

    private void prefetch(long delay) {
        later.removeCallbacks(around);
        later.postDelayed(around, delay);
    }

    private final Runnable around = new Runnable() {
        public void run() {
            for (int d : new int[]{1, -1, 0}) {
                synchronized (lock) {
                    int pg = page + d;
                    if (!on || getWidth() <= 0 || pg < 0 || pg >= pageCount()) continue;
                    turn.prep(picture(pg));
                }
            }
        }
    };

    // ---------------------------------------------------------------- шрифты и измерение
    private Typeface face(String family, int weight, boolean italic) {
        String key = family + "|" + weight + "|" + italic;
        Typeface t = faces.get(key);
        if (t != null) return t;
        String r = null, i = null, b = null, bi = null;
        boolean variable = false;
        Typeface sys = Typeface.SERIF;
        switch (family) {
            case "Lora": r = "Lora"; i = "Lora-Italic"; variable = true; break;
            case "Bitter": r = "Bitter"; i = "Bitter-Italic"; variable = true; break;
            case "Roboto": r = "Roboto"; i = "Roboto-Italic"; variable = true; sys = Typeface.SANS_SERIF; break;
            case "Open Sans": r = "OpenSans"; i = "OpenSans-Italic"; variable = true; sys = Typeface.SANS_SERIF; break;
            case "Source Sans 3": r = "SourceSans3"; i = "SourceSans3-Italic"; variable = true; sys = Typeface.SANS_SERIF; break;
            case "Liberation Serif": r = "LibSerif-Regular"; b = "LibSerif-Bold"; i = "LibSerif-Italic"; bi = "LibSerif-BoldItalic"; break;
            case "Carlito": r = "Carlito-Regular"; b = "Carlito-Bold"; i = "Carlito-Italic"; bi = "Carlito-BoldItalic"; sys = Typeface.SANS_SERIF; break;
            case "DejaVu Sans Mono": r = "DejaVuMono-Regular"; b = "DejaVuMono-Bold"; i = "DejaVuMono-Italic"; bi = "DejaVuMono-BoldItalic"; sys = Typeface.MONOSPACE; break;
            case "Comic Relief": r = "ComicRelief-Regular"; b = "ComicRelief-Bold"; sys = Typeface.SANS_SERIF; break;
            case "system-ui": case "sans-serif": sys = Typeface.SANS_SERIF; break;
            case "monospace": case "ui-monospace": case "Courier New": sys = Typeface.MONOSPACE; break;
            default: break;
        }
        boolean heavy = weight >= 600;
        File uf = userFonts.get(family);
        try {
            if (uf != null) {
                t = Typeface.create(Typeface.createFromFile(uf), (heavy ? Typeface.BOLD : 0) | (italic ? Typeface.ITALIC : 0));
            } else if (r != null && variable && Build.VERSION.SDK_INT >= 26) {
                t = new Typeface.Builder(act.getAssets(), "nfonts/" + (italic ? i : r) + ".ttf")
                        .setFontVariationSettings("'wght' " + weight).build();
            } else if (r != null) {
                String name = heavy ? (italic ? bi : b) : (italic ? i : r);
                boolean fake = name == null;
                if (fake) name = heavy && b != null ? b : r;
                t = Typeface.createFromAsset(act.getAssets(), "nfonts/" + name + ".ttf");
                if (fake) t = Typeface.create(t, (heavy && b == null ? Typeface.BOLD : 0) | (italic ? Typeface.ITALIC : 0));
            }
        } catch (Throwable ignore) {
            t = null;
        }
        if (t == null) {
            if (Build.VERSION.SDK_INT >= 28) t = Typeface.create(sys, weight, italic);
            else t = Typeface.create(sys, (heavy ? Typeface.BOLD : 0) | (italic ? Typeface.ITALIC : 0));
        }
        faces.put(key, t);
        return t;
    }

    private void use(FoLayout.Style s) {
        text.setTypeface(face(s.font, s.weight, s.italic));
        text.setTextSize(s.size);
        text.setLetterSpacing(s.ls / s.size);
    }

    private final FoLayout.Measure measure = new FoLayout.Measure() {
        @Override
        public float width(FoLayout.Style s, String t) {
            String k = s.font + '|' + s.weight + s.italic + '|' + s.size + '|' + s.ls + '|' + t;
            Float w = widths.get(k);
            if (w != null) return w;
            use(s);
            float v = text.measureText(t);
            if (widths.size() > 60000) widths.clear();
            widths.put(k, v);
            return v;
        }

        @Override
        public float ascent(FoLayout.Style s) {
            use(s);
            return -text.getFontMetrics().ascent;
        }

        @Override
        public float descent(FoLayout.Style s) {
            use(s);
            return text.getFontMetrics().descent;
        }

        @Override
        public float[] image(String key) {
            byte[] d = images.get(key);
            if (d == null) return null;
            BitmapFactory.Options o = new BitmapFactory.Options();
            o.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(d, 0, d.length, o);
            return new float[]{o.outWidth * u, o.outHeight * u};
        }
    };

    // ---------------------------------------------------------------- разбор того, что прислал JavaScript
    private FoLayout.Style style(JSONObject o) {
        FoLayout.Style s = new FoLayout.Style();
        s.font = o.optString("f", "serif");
        s.size = Math.max(1, (float) o.optDouble("sz", 20) * u);
        s.weight = o.optInt("w", 400);
        s.italic = o.optBoolean("i");
        s.color = (int) o.optLong("c", 0xFF000000L);
        s.align = o.optInt("al", FoLayout.JUSTIFY);
        s.indent = f(o, "in");
        s.left = f(o, "l");
        s.right = f(o, "r");
        s.mt = f(o, "mt");
        s.mb = f(o, "mb");
        s.lh = Math.max(1, f(o, "lh"));
        s.ls = f(o, "ls");
        s.ws = f(o, "ws");
        s.va = f(o, "va");
        s.under = o.optBoolean("u");
        s.strike = o.optBoolean("s");
        s.hyph = o.optBoolean("h");
        s.brk = o.optBoolean("brk");
        s.keep = o.optBoolean("keep");
        s.shX = f(o, "shx");
        s.shY = f(o, "shy");
        s.shR = f(o, "shr");
        s.shC = (int) o.optLong("shc", 0);
        s.stW = f(o, "stw");
        s.stC = (int) o.optLong("stc", 0);
        return s;
    }

    private float f(JSONObject o, String k) {
        return (float) o.optDouble(k, 0) * u;
    }

    private static int[] ints(JSONArray a) {
        if (a == null) return new int[0];
        int[] r = new int[a.length()];
        for (int i = 0; i < r.length; i++) r[i] = a.optInt(i);
        return r;
    }

    private List<FoLayout.Block> parseBlocks(String json) throws Exception {
        JSONArray a = new JSONArray(json);
        List<FoLayout.Block> out = new ArrayList<>(a.length());
        for (int i = 0; i < a.length(); i++) {
            JSONObject o = a.getJSONObject(i);
            FoLayout.Block b = new FoLayout.Block();
            b.b = o.optInt("b", -1);
            b.style = o.optInt("s");
            b.text = o.optString("t", "");
            if (o.has("img")) b.img = o.getString("img");
            b.br = ints(o.optJSONArray("br"));
            JSONArray r = o.optJSONArray("r");
            if (r != null) {
                b.runs = new FoLayout.Run[r.length()];
                for (int k = 0; k < r.length(); k++) {
                    JSONArray q = r.getJSONArray(k);
                    FoLayout.Run run = new FoLayout.Run();
                    run.from = q.getInt(0);
                    run.to = q.getInt(1);
                    run.style = q.getInt(2);
                    run.link = q.getInt(3);
                    b.runs[k] = run;
                }
            }
            JSONArray at = o.optJSONArray("at");
            if (at != null) {
                b.atomOff = new int[at.length()];
                b.atomImg = new String[at.length()];
                for (int k = 0; k < at.length(); k++) {
                    b.atomOff[k] = at.getJSONArray(k).getInt(0);
                    b.atomImg[k] = at.getJSONArray(k).getString(1);
                }
            }
            JSONArray dc = o.optJSONArray("dc");
            b.tail = o.optInt("tail") == 1;
            if (o.has("mk")) b.marker = o.getString("mk");
            b.hr = o.optInt("hr") == 1;
            if (o.has("hc")) b.color = (int) o.getLong("hc");
            JSONArray tb = o.optJSONArray("tb");
            if (tb != null) {
                b.tb = new int[]{tb.getInt(0), tb.getInt(1), tb.getInt(2), tb.getInt(3), tb.getInt(4)};
                b.padX = (float) tb.getDouble(5) * u; // из веба приходят CSS-пиксели
                b.padY = (float) tb.getDouble(6) * u;
                b.color = (int) tb.getLong(7);
                b.tableGap = (float) tb.getDouble(8) * u;
            }
            if (dc != null) {
                b.dropLen = dc.getInt(0);
                b.dropStyle = dc.getInt(1);
            }
            if (o.has("sp")) b.space = -1; // высота берётся из стиля после разбора
            out.add(b);
        }
        return out;
    }

    private FoLayout.Result lay(List<FoLayout.Block> list) {
        for (FoLayout.Block b : list) if (b.space != 0) b.space = Math.max(.01f, styles[b.style].lh);
        return FoLayout.layout(list, styles, measure, colW, vh, perPage, hang, lead);
    }

    private void relayout() {
        res = lay(blocks);
        page = Math.min(page, pageCount() - 1);
    }

    private int pageCount() {
        return Math.max(1, (res.columns + perPage - 1) / perPage);
    }

    // ---------------------------------------------------------------- рисование
    private void paper(Canvas cv, int w, int h) {
        cv.drawColor(bg);
        if (tex != null && !texOver) tile(cv, w, h, "normal", 1);
    }

    private void tile(Canvas cv, int w, int h, String blend, float alpha) {
        BitmapShader sh = new BitmapShader(tex, Shader.TileMode.REPEAT, Shader.TileMode.REPEAT);
        Matrix m = new Matrix();
        float k = texSize * u / tex.getWidth();
        m.setScale(k, k);
        sh.setLocalMatrix(m);
        Paint p = new Paint(Paint.FILTER_BITMAP_FLAG);
        p.setShader(sh);
        p.setAlpha(Math.round(255 * Math.max(0, Math.min(1, alpha))));
        FoMarker.setBlend(p, blend);
        cv.drawRect(0, 0, w, h, p);
    }

    private Bitmap bitmap(String key, float wantW) {
        Bitmap b = bitmaps.get(key);
        if (b != null) return b;
        byte[] d = images.get(key);
        if (d == null) return null;
        BitmapFactory.Options o = new BitmapFactory.Options();
        o.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(d, 0, d.length, o);
        o.inSampleSize = 1;
        while (o.outWidth / (o.inSampleSize * 2) >= wantW && wantW > 0) o.inSampleSize *= 2;
        o.inJustDecodeBounds = false;
        b = BitmapFactory.decodeByteArray(d, 0, d.length, o);
        if (b != null) bitmaps.put(key, b);
        return b;
    }

    /** Левый верхний угол колонки col на странице pg. */
    private float colX(int col) {
        return originX() + vx + (col % perPage) * (colW + gap);
    }

    private float originX() {
        int[] a = new int[2], b = new int[2];
        web.getLocationInWindow(a);
        getLocationInWindow(b);
        return a[0] - b[0];
    }

    private float originY() {
        int[] a = new int[2], b = new int[2];
        web.getLocationInWindow(a);
        getLocationInWindow(b);
        return a[1] - b[1];
    }

    private void marksFor(Canvas cv, int pg, String mode, int w, int h) {
        Map<String, FoMarker.Group> groups = new LinkedHashMap<>();
        float oy = originY() + vy;
        for (int i = 0; i < marks.length(); i++) {
            JSONObject m = marks.optJSONObject(i);
            if (m == null || !mode.equals(m.optString("mode", "under"))) continue;
            int b0 = m.optInt("b"), o0 = m.optInt("o"), b1 = m.optInt("eb"), o1 = m.optInt("eo");
            List<FoLayout.Line> ls = range(b0, o0, b1, o1);
            if (ls.isEmpty()) continue;
            String key = m.optString("g") + '|' + m.optString("color") + '|' + m.optInt("alpha");
            FoMarker.Group g = groups.get(key);
            if (g == null) {
                g = new FoMarker.Group();
                g.color = (int) m.optLong("argb", 0xFFFFE14DL);
                g.alpha = m.optInt("alpha", 55) / 100f;
                groups.put(key, g);
            }
            int seed = (int) m.optLong("seed");
            Integer sl = m.isNull("sl") ? null : (int) m.optLong("sl");
            Integer sr = m.isNull("sr") ? null : (int) m.optLong("sr");
            for (int k = 0; k < ls.size(); k++) {
                FoLayout.Line l = ls.get(k);
                if (l.col / perPage != pg) continue;
                boolean first = k == 0, last = k == ls.size() - 1;
                float x0 = colX(l.col) + (l.b == b0 && l.from < o0 ? FoLayout.xAt(l, o0, measure) : l.x);
                float x1 = colX(l.col) + FoLayout.xAt(l, l.b == b1 ? Math.min(o1, l.to) : l.to, measure);
                if (x1 - x0 < .5f) continue;
                float y0 = oy + l.y + l.base - l.asc, y1 = oy + l.y + l.base + l.desc;
                FoMarker.Band band = new FoMarker.Band();
                band.x0 = x0;
                band.x1 = x1;
                band.y0 = y0;
                band.y1 = y1;
                band.seed = seed ^ ((k + 1) * 0x7f4a7c15);
                band.path = FoMarker.band(x0, x1, y0, y1, seed ^ ((k + 1) * 0x9e3779b1), first, last,
                        first && m.optBoolean("cutL"), last && m.optBoolean("cutR"), sl, sr, u);
                g.path.addPath(band.path);
                g.bands.add(band);
            }
        }
        FoMarker.draw(cv, new ArrayList<>(groups.values()), real, markBlend, w, h, u);
    }

    private List<FoLayout.Line> range(int b0, int o0, int b1, int o1) {
        List<FoLayout.Line> out = new ArrayList<>();
        for (FoLayout.Line l : res.lines) {
            if (l.b < 0 || l.img != null || l.b < b0 || l.b > b1) continue;
            if (l.b == b0 && l.to <= o0) continue;
            if (l.b == b1 && l.from >= o1) continue;
            out.add(l);
        }
        return out;
    }

    private void drawPage(Canvas cv, int pg, int w, int h) {
        paper(cv, w, h);
        boxes(cv, pg);
        marksFor(cv, pg, "under", w, h);
        float oy = originY() + vy;
        Paint hp = new Paint();
        for (int i = 0; i < hits.length(); i++) {
            JSONObject q = hits.optJSONObject(i);
            if (q == null) continue;
            int b = q.optInt("b"), o = q.optInt("o"), len = q.optInt("len");
            hp.setColor((int) q.optLong("argb", 0x997FD6C2L));
            for (FoLayout.Line l : range(b, o, b, o + len)) {
                if (l.col / perPage != pg) continue;
                cv.drawRect(colX(l.col) + FoLayout.xAt(l, Math.max(o, l.from), measure), oy + l.y + l.base - l.asc,
                        colX(l.col) + FoLayout.xAt(l, Math.min(o + len, l.to), measure), oy + l.y + l.base + l.desc, hp);
            }
        }
        for (FoLayout.Line l : res.lines) {
            if (l.col / perPage != pg) continue;
            float x = colX(l.col), y = oy + l.y;
            if (l.img != null) {
                Bitmap b = bitmap(l.img, l.iw);
                if (b != null) cv.drawBitmap(b, null, new RectF(x + l.x, y, x + l.x + l.iw, y + l.ih), img);
                continue;
            }
            if (l.marker != null) {
                use(l.st);
                text.setColor(l.st.color);
                cv.drawText(l.marker, x + l.markerX - text.measureText(l.marker) - l.st.size * .45f, y + l.base, text);
            }
            for (FoLayout.Frag f : l.frags) {
                float base = y + l.base - f.st.va;
                if (f.img != null) {
                    Bitmap b = bitmap(f.img, f.w);
                    if (b != null) cv.drawBitmap(b, null, new RectF(x + f.x, base - f.h * .85f, x + f.x + f.w, base + f.h * .15f), img);
                    continue;
                }
                use(f.st);
                if (f.st.shR > 0) text.setShadowLayer(f.st.shR, f.st.shX, f.st.shY, f.st.shC);
                if (f.st.stW > 0) {
                    text.setStyle(Paint.Style.STROKE);
                    text.setStrokeWidth(f.st.stW);
                    text.setColor(f.st.stC);
                    cv.drawText(f.text, x + f.x, base, text);
                    text.setStyle(Paint.Style.FILL);
                }
                text.setColor(f.st.color);
                cv.drawText(f.text, x + f.x, base, text);
                text.clearShadowLayer();
                float th = Math.max(1, u);
                if (f.st.under) cv.drawRect(x + f.x, base + 2 * u, x + f.x + f.w, base + 2 * u + th, text);
                if (f.st.strike) cv.drawRect(x + f.x, base - f.st.size * .3f, x + f.x + f.w, base - f.st.size * .3f + th, text);
            }
        }
        marksFor(cv, pg, "over", w, h);
        if (!overs.isEmpty()) {
            Paint op = new Paint(Paint.FILTER_BITMAP_FLAG);
            FoMarker.setBlend(op, overBlend);
            float ox = originX() + vx;
            for (Over o : overs) {
                if (o.page != pg) continue;
                cv.drawBitmap(o.pic, null, new RectF(ox + o.x, oy + o.y, ox + o.x + o.w, oy + o.y + o.h), op);
            }
        }
        if (tex != null && texOver) tile(cv, w, h, texBlend, texAlpha);
    }

    /** Рамки таблиц и горизонтальные черты. */
    private void boxes(Canvas cv, int pg) {
        if (res.boxes.isEmpty()) return;
        float oy = originY() + vy;
        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
        p.setStrokeWidth(Math.max(1, u));
        for (FoLayout.Box b : res.boxes) {
            if (b.col / perPage != pg) continue;
            float x = colX(b.col) + b.x, y = oy + b.y;
            p.setColor(b.color);
            p.setStyle(b.stroke ? Paint.Style.STROKE : Paint.Style.FILL);
            cv.drawRect(x, y, x + b.w, y + (b.stroke ? b.h : Math.max(1, u)), p);
        }
    }

    private Bitmap snap(int pg) {
        int w = Math.max(1, getWidth()), h = Math.max(1, getHeight());
        Bitmap b = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
        drawPage(new Canvas(b), pg, w, h);
        return b;
    }

    @Override
    protected void onDraw(Canvas cv) {
        synchronized (lock) {
            if (!on) return;
            int w = getWidth(), h = getHeight();
            if (held != null) { // между сменой главы и переворотом на экране остаётся прежняя страница
                cv.drawBitmap(held, 0, 0, null);
                return;
            }
            if (animA == null || animB == null) {
                Bitmap ready = pics.get(page);
                if (ready != null && ready.getWidth() == w && ready.getHeight() == h) cv.drawBitmap(ready, 0, 0, null);
                else drawPage(cv, page, w, h);
                return;
            }
            Bitmap from = animA, to = animB;
            if ("fade".equals(animKind)) {
                cv.drawBitmap(from, 0, 0, null);
                Paint p = new Paint();
                p.setAlpha(Math.round(255 * prog));
                cv.drawBitmap(to, 0, 0, p);
            } else if ("slide".equals(animKind)) {
                float d = fwd ? -prog * w : prog * w;
                cv.drawBitmap(from, d, 0, null);
                cv.drawBitmap(to, d + (fwd ? w : -w), 0, null);
            } else {
                // плоский лист: вперёд уходит с прежней страницы, назад — возвращается на неё
                flat(cv, fwd ? from : to, fwd ? to : from, fwd ? prog : 1 - prog, w, h);
            }
        }
    }

    /**
     * Плоский лист (анимация «flip1»), как в вебе: лист поворачивается вокруг корешка с перспективой,
     * вперёд на него — тень. a — ранняя страница, b — поздняя, p — 0..1.
     */
    private void flat(Canvas cv, Bitmap a, Bitmap b, float p, int w, int h) {
        boolean spread = perPage == 2;
        float spine = spread ? originX() + vx + vw / 2 : 0;
        float leaf = w - spine;
        double deg = Math.PI * p;
        float cos = (float) Math.cos(deg), sin = (float) Math.sin(deg);
        float d = vw * 2.4f;
        float k = d / Math.max(1, d - leaf * sin);
        float free = spine + leaf * cos * k;
        float top = h / 2f - h / 2f * k, bottom = h / 2f + h / 2f * k;

        cv.drawBitmap(b, 0, 0, null);
        if (spread) {
            cv.save();
            cv.clipRect(0, 0, spine, h);
            cv.drawBitmap(a, 0, 0, null);
            if (p > .5f) {
                Paint old = new Paint();
                old.setColor(Color.argb(Math.round(255 * .5f * (p - .5f) * (p - .5f) * 4 * .55f), 0, 0, 0));
                cv.drawRect(0, 0, spine, h, old);
            }
            cv.restore();
        }
        Paint cast = new Paint();
        cast.setShader(new LinearGradient(spine, 0, spine + leaf * .45f, 0,
                Color.argb(Math.round(255 * .5f * .75f * sin), 0, 0, 0), 0, Shader.TileMode.CLAMP));
        cv.drawRect(spine, 0, w, h, cast);

        boolean front = cos >= 0;
        float[] dst = {spine, 0, free, top, free, bottom, spine, h};
        Matrix m = new Matrix();
        Bitmap side = front ? a : b;
        float sx0 = spine;                        // край у корешка
        float sx1 = front || !spread ? w : 0;        // свободный край
        m.setPolyToPoly(new float[]{sx0, 0, sx1, 0, sx1, h, sx0, h}, 0, dst, 0, 4);
        cv.save();
        cv.concat(m);
        cv.clipRect(Math.min(sx0, sx1), 0, Math.max(sx0, sx1), h);
        cv.drawBitmap(side, 0, 0, img);
        if (!front && !spread) cv.drawColor((bg & 0x00ffffff) | 0xF0000000); // изнанка — бумага
        Paint sh = new Paint();
        sh.setColor(Color.argb(Math.round(255 * .5f * sin), 0, 0, 0));
        cv.drawRect(Math.min(sx0, sx1), 0, Math.max(sx0, sx1), h, sh);
        cv.restore();
    }

    private void stopAnim() {
        animSeq++;
        if (anim != null) anim.cancel();
        anim = null;
        animA = animB = null;
        turn.stop();
    }

    private void redraw() {
        postInvalidate();
    }

    // ---------------------------------------------------------------- вызовы из JavaScript
    @JavascriptInterface
    public void geometry(String json) {
        try {
            JSONObject o = new JSONObject(json);
            synchronized (lock) {
                float nu = (float) o.optDouble("dpr", 1);
                float x = (float) o.optDouble("x") * nu, y = (float) o.optDouble("y") * nu;
                float nw = (float) o.optDouble("w") * nu, nh = (float) o.optDouble("h") * nu;
                int n = Math.max(1, o.optInt("cols", 1));
                float g = (float) o.optDouble("gap") * nu;
                boolean hg = o.optBoolean("hang", true);
                boolean changed = nu != u || nw != vw || nh != vh || n != perPage || g != gap || hg != hang;
                if (nu != u) {
                    u = nu;
                    widths.clear();
                }
                vx = x;
                vy = y;
                vw = nw;
                vh = nh;
                perPage = n;
                gap = g;
                hang = hg;
                colW = (float) Math.floor((vw - (n - 1) * gap) / n);
                if (changed) {
                    preps.clear();
                    stopAnim();
                    if (!blocks.isEmpty()) relayout();
                    stale();
                }
            }
            redraw();
        } catch (Exception e) {
            android.util.Log.e("FoPage", "geometry", e);
        }
    }

    private FoLayout.Style[] parseStyles(String json) throws Exception {
        JSONArray a = new JSONArray(json);
        FoLayout.Style[] s = new FoLayout.Style[a.length()];
        for (int i = 0; i < s.length; i++) s[i] = style(a.getJSONObject(i));
        return s;
    }

    /** Глава (fresh — новая, иначе та же с другим оформлением); возвращает число страниц. */
    @JavascriptInterface
    public int chapter(String styleJson, String blockJson, boolean fresh, int first) {
        try {
            synchronized (lock) {
                styles = parseStyles(styleJson);
                blocks = parseBlocks(blockJson);
                stopAnim();
                if (fresh) {
                    page = 0;
                    marks = new JSONArray();
                    hits = new JSONArray();
                }
                lead = perPage == 2 ? first : 0;
                overs = new ArrayList<>();
                lastOvers = "[]";
                relayout();
                on = true;
                if (fresh) lastMarks = lastHits = "";
                stale();
                int n = pageCount();
                act.runOnUiThread(() -> {
                    setVisibility(VISIBLE);
                    web.setBackgroundColor(Color.TRANSPARENT);
                    smooth(true);
                    invalidate();
                });
                return n;
            }
        } catch (Exception e) {
            android.util.Log.e("FoPage", "chapter", e);
            return 0;
        }
    }

    /** Разложить главу «за кадром» — для нумерации страниц всей книги: {n: страниц, cols: {блок: колонка}}. */
    @JavascriptInterface
    public String count(String styleJson, String blockJson) {
        try {
            synchronized (lock) {
                FoLayout.Style[] keep = styles;
                int keepLead = lead;
                FoLayout.Result r;
                try {
                    styles = parseStyles(styleJson);
                    lead = 0;
                    r = lay(parseBlocks(blockJson));
                } finally {
                    styles = keep;
                    lead = keepLead;
                }
                JSONObject cols = new JSONObject();
                for (FoLayout.Line l : r.lines) if (l.b >= 0 && !cols.has(String.valueOf(l.b))) cols.put(String.valueOf(l.b), l.col);
                return new JSONObject().put("n", (r.columns + perPage - 1) / perPage).put("cols", cols).toString();
            }
        } catch (Exception e) {
            android.util.Log.e("FoPage", "count", e);
            return "null";
        }
    }

    @JavascriptInterface
    public int pages() {
        synchronized (lock) {
            return pageCount();
        }
    }

    /** Запомнить текущую картинку перед сменой главы, чтобы лист перевернулся с неё. */
    @JavascriptInterface
    public void hold() {
        synchronized (lock) {
            if (on && getWidth() > 0) {
                held = picture(page);
                holding = true;
            }
        }
    }

    @JavascriptInterface
    public void show(int p, String kind, boolean forward) {
        boolean curled = false;
        synchronized (lock) {
            int target = Math.max(0, Math.min(pageCount() - 1, p));
            boolean animate = !"none".equals(kind) && getWidth() > 0;
            stopAnim();
            if (animate) {
                Bitmap from = holding && held != null ? held : picture(page);
                page = target;
                Bitmap to = picture(target);
                if ("flip".equals(kind) && perPage <= 2 && turn.ready()) {
                    curled = true;
                    held = from; // пока не пришёл первый кадр загиба, на экране прежняя страница
                    final int seq = animSeq;
                    Runnable uncover = () -> {
                        synchronized (lock) {
                            if (seq != animSeq) return;
                            held = null;
                        }
                        invalidate();
                    };
                    turn.play(from, to, perPage == 2, (originX() + vx + vw / 2) / u, u, !forward, uncover, uncover);
                } else {
                    held = null;
                    animA = from;
                    animB = to;
                    animKind = kind;
                    fwd = forward;
                    prog = 0;
                    runAnimation(animSeq);
                }
            } else {
                held = null;
                page = target;
            }
        }
        synchronized (lock) {
            holding = false;
        }
        // соседние страницы готовим после начала анимации, чтобы не задерживать её
        prefetch(curled ? 750 : 260);
        redraw();
    }

    private void runAnimation(final int seq) {
        act.runOnUiThread(() -> {
            synchronized (lock) {
                if (seq != animSeq) return;
                boolean flat = animKind.startsWith("flip");
                anim = ValueAnimator.ofFloat(0, 1);
                anim.setDuration(flat ? 560 : 200);
                anim.setInterpolator(flat ? new AccelerateDecelerateInterpolator() : new DecelerateInterpolator());
                anim.addUpdateListener(va -> {
                    prog = (float) va.getAnimatedValue();
                    invalidate();
                });
                anim.addListener(new AnimatorListenerAdapter() {
                    @Override
                    public void onAnimationEnd(Animator animation) {
                        synchronized (lock) {
                            if (seq != animSeq) return;
                            animA = animB = null;
                        }
                        invalidate();
                    }
                });
                anim.start();
            }
        });
    }

    @JavascriptInterface
    public int pageOf(int b, int o) {
        synchronized (lock) {
            for (FoLayout.Line l : res.lines) {
                if (l.b > b || (l.b == b && (l.to > o || l.img != null))) return l.col / perPage;
            }
            return pageCount() - 1;
        }
    }

    /** Первый блок и смещение на странице. */
    @JavascriptInterface
    public String first(int p) {
        synchronized (lock) {
            for (FoLayout.Line l : res.lines) {
                if (l.col / perPage >= p && l.b >= 0) return "{\"b\":" + l.b + ",\"o\":" + l.from + "}";
            }
            return "{\"b\":0,\"o\":0}";
        }
    }

    /** Что под пальцем (координаты CSS-пиксели окна): {b, o, link, exact}. */
    @JavascriptInterface
    public String hit(float cssX, float cssY) {
        synchronized (lock) {
            float x = originX() + cssX * u, y = cssY * u - vy;
            FoLayout.Line best = null;
            float bd = Float.MAX_VALUE;
            for (FoLayout.Line l : res.lines) {
                if (l.col / perPage != page || l.b < 0 || l.img != null) continue;
                float cx = colX(l.col);
                float left = cx + l.cellX, width = l.cellW > 0 ? l.cellW : colW;
                float dx = x < left ? left - x : (x > left + width ? x - left - width : 0);
                float dy = y < l.y ? l.y - y : (y > l.y + l.h ? y - l.y - l.h : 0);
                float d = dy + dx * 4;
                if (d < bd) {
                    bd = d;
                    best = l;
                }
            }
            if (best == null) return "null";
            float lx = x - colX(best.col);
            int link = -1;
            for (FoLayout.Frag f : best.frags) if (lx >= f.x - 6 * u && lx <= f.x + f.w + 6 * u && f.link >= 0) link = f.link;
            if (bd > 4 * u) link = -1;
            return "{\"b\":" + best.b + ",\"o\":" + FoLayout.offAt(best, lx, measure) + ",\"link\":" + link + "}";
        }
    }

    @JavascriptInterface
    public void marks(String json, float realism, String blend) {
        try {
            synchronized (lock) {
                String key = realism + blend + json;
                if (key.equals(lastMarks)) return; // ничего не поменялось — готовые страницы годятся
                JSONArray next = new JSONArray(json);
                boolean same = next.length() == 0 && marks.length() == 0;
                marks = next;
                real = realism;
                markBlend = blend;
                lastMarks = key;
                if (same) return;
                stale();
            }
            redraw();
        } catch (Exception e) {
            android.util.Log.e("FoPage", "marks", e);
        }
    }

    @JavascriptInterface
    public void hits(String json) {
        try {
            synchronized (lock) {
                if (json.equals(lastHits)) return;
                hits = new JSONArray(json);
                lastHits = json;
                stale();
            }
            redraw();
        } catch (Exception e) {
            android.util.Log.e("FoPage", "hits", e);
        }
    }

    /** Страницы и колонки показанной главы. */
    @JavascriptInterface
    public String info() {
        synchronized (lock) {
            try {
                JSONObject cols = new JSONObject();
                for (FoLayout.Line l : res.lines) if (l.b >= 0 && !cols.has(String.valueOf(l.b))) cols.put(String.valueOf(l.b), l.col);
                return new JSONObject().put("n", pageCount()).put("tail", res.tail).put("cols", cols).toString();
            } catch (Exception e) {
                return "null";
            }
        }
    }

    /** Заранее сверстать соседнюю главу; atEnd — понадобится её последняя страница. */
    @JavascriptInterface
    public void prepare(String key, String styleJson, String blockJson, int first, boolean atEnd) {
        try {
            synchronized (lock) {
                if (!on) return;
                FoLayout.Style[] keepStyles = styles;
                int keepLead = lead;
                Chap c = new Chap();
                try {
                    styles = parseStyles(styleJson);
                    lead = perPage == 2 ? first : 0;
                    c.lead = lead;
                    c.blocks = parseBlocks(blockJson);
                    c.res = lay(c.blocks);
                    c.styles = styles;
                } finally {
                    styles = keepStyles;
                    lead = keepLead;
                }
                int n = Math.max(1, (c.res.columns + perPage - 1) / perPage);
                c.page = atEnd ? n - 1 : (c.lead == 1 && n > 1 ? 1 : 0);
                preps.put(key, c);
                later.post(() -> {
                    synchronized (lock) {
                        if (preps.get(key) == c && getWidth() > 0) render(c);
                    }
                });
            }
        } catch (Exception e) {
            android.util.Log.e("FoPage", "prepare", e);
        }
    }

    /** Картинка нужной страницы приготовленной главы (без выделений и пометок). */
    private void render(Chap c) {
        FoLayout.Style[] s0 = styles;
        List<FoLayout.Block> b0 = blocks;
        FoLayout.Result r0 = res;
        JSONArray m0 = marks, h0 = hits;
        List<Over> o0 = overs;
        styles = c.styles;
        blocks = c.blocks;
        res = c.res;
        marks = new JSONArray();
        hits = new JSONArray();
        overs = new ArrayList<>();
        try {
            c.pic = snap(c.page);
        } finally {
            styles = s0;
            blocks = b0;
            res = r0;
            marks = m0;
            hits = h0;
            overs = o0;
        }
    }

    /** Сделать приготовленную главу текущей. false — её уже нет, нужно прислать заново. */
    @JavascriptInterface
    public boolean use(String key) {
        synchronized (lock) {
            Chap c = preps.remove(key);
            if (c == null || !on) return false;
            stopAnim();
            styles = c.styles;
            blocks = c.blocks;
            res = c.res;
            lead = c.lead;
            page = 0;
            marks = new JSONArray();
            hits = new JSONArray();
            overs = new ArrayList<>();
            lastMarks = "";
            lastHits = "[]";
            lastOvers = "[]";
            stale();
            if (c.pic != null) pics.put(c.page, c.pic);
            return true;
        }
    }

    /** Пометки от руки показанной главы: [{page, x, y, w, h, src}] в CSS-пикселях от области текста. */
    @JavascriptInterface
    public void overlay(String json, String blend) {
        try {
            synchronized (lock) {
                String k = blend + json;
                if (k.equals(lastOvers) || (json.equals("[]") && overs.isEmpty())) return;
                JSONArray a = new JSONArray(json);
                List<Over> list = new ArrayList<>();
                for (int i = 0; i < a.length(); i++) {
                    JSONObject o = a.getJSONObject(i);
                    Over v = new Over();
                    byte[] d = data(o.getString("src"));
                    v.pic = BitmapFactory.decodeByteArray(d, 0, d.length);
                    if (v.pic == null) continue;
                    v.page = o.optInt("page");
                    v.x = f(o, "x");
                    v.y = f(o, "y");
                    v.w = f(o, "w");
                    v.h = f(o, "h");
                    list.add(v);
                }
                overs = list;
                overBlend = blend;
                lastOvers = k;
                stale();
            }
            redraw();
        } catch (Exception e) {
            android.util.Log.e("FoPage", "overlay", e);
        }
    }

    /** Где стоит символ: CSS-пиксели «ленты» веб-читалки (колонки идут одна за другой). */
    @JavascriptInterface
    public String anchor(int b, int o) {
        synchronized (lock) {
            FoLayout.Line found = null;
            for (FoLayout.Line l : res.lines) {
                if (l.b != b || l.img != null) continue;
                if (found == null || l.from <= o) found = l;
            }
            if (found == null) return "null";
            float x = found.col * (colW + gap) + FoLayout.xAt(found, Math.max(found.from, Math.min(o, found.to)), measure);
            float y = found.y + found.base + (found.desc - found.asc) / 2;
            return "{\"x\":" + x / u + ",\"y\":" + y / u + "}";
        }
    }

    /** Строки диапазона в тех же координатах: [{x0, x1, y0, y1}]. */
    @JavascriptInterface
    public String lines(int b, int o, int eb, int eo) {
        synchronized (lock) {
            StringBuilder out = new StringBuilder("[");
            for (FoLayout.Line l : range(b, o, eb, eo)) {
                float left = l.col * (colW + gap);
                float x0 = left + (l.b == b && l.from < o ? FoLayout.xAt(l, o, measure) : l.x);
                float x1 = left + FoLayout.xAt(l, l.b == eb ? Math.min(eo, l.to) : l.to, measure);
                if (x1 - x0 < .5f) continue;
                if (out.length() > 1) out.append(',');
                out.append("{\"x0\":").append(x0 / u).append(",\"x1\":").append(x1 / u)
                        .append(",\"y0\":").append((l.y + l.base - l.asc) / u).append(",\"y1\":").append((l.y + l.base + l.desc) / u).append('}');
            }
            return out.append(']').toString();
        }
    }

    /**
     * Пока открыта книга, просим экран не снижать частоту: в полном экране система иначе переходит на 60 Гц и ниже,
     * и лист идёт рывками.
     */
    private void smooth(boolean on) {
        int id = 0;
        float rate = 0;
        try {
            if (on) {
                Display d = act.getWindowManager().getDefaultDisplay();
                Display.Mode cur = d.getMode(), best = cur;
                for (Display.Mode m : d.getSupportedModes()) {
                    if (m.getPhysicalWidth() == cur.getPhysicalWidth() && m.getPhysicalHeight() == cur.getPhysicalHeight()
                            && m.getRefreshRate() > best.getRefreshRate()) best = m;
                }
                id = best.getModeId();
                rate = best.getRefreshRate();
            }
            Window w = act.getWindow();
            WindowManager.LayoutParams lp = w.getAttributes();
            if (lp.preferredDisplayModeId != id) {
                lp.preferredDisplayModeId = id;
                lp.preferredRefreshRate = rate;
                w.setAttributes(lp);
            }
        } catch (Throwable ignore) {
        }
        if (Build.VERSION.SDK_INT >= 35) {
            try { // Android 15+: частоту выбирают по «пожеланиям» самих видов
                java.lang.reflect.Method m = View.class.getMethod("setRequestedFrameRate", float.class);
                for (View v : new View[]{this, turn, web}) m.invoke(v, on ? rate : -1f);
            } catch (Throwable ignore) {
            }
        }
    }

    /** Меняется вместе с картинкой страницы. */
    @JavascriptInterface
    public int version() {
        synchronized (lock) {
            return version;
        }
    }

    /** «Не гасить экран при чтении». */
    @JavascriptInterface
    public void keepAwake(boolean yes) {
        act.runOnUiThread(() -> {
            if (yes) act.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else act.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        });
    }

    private static byte[] data(String url) {
        return Base64.decode(url.substring(url.indexOf(',') + 1), Base64.DEFAULT);
    }

    /** Цвет бумаги и готовая плитка текстуры (её печёт веб, поэтому выглядит так же). */
    @JavascriptInterface
    public void paper(double argb, String tile, float size, boolean over, float alpha, String blend) {
        synchronized (lock) {
            bg = (int) (long) argb;
            tex = null;
            if (tile != null && !tile.isEmpty()) {
                byte[] d = data(tile);
                tex = BitmapFactory.decodeByteArray(d, 0, d.length);
            }
            texSize = size;
            texOver = over;
            texAlpha = alpha;
            texBlend = blend;
            preps.clear();
            stale();
        }
        redraw();
    }

    @JavascriptInterface
    public void image(String id, String dataUrl) {
        synchronized (lock) {
            images.put(id, data(dataUrl));
        }
    }

    @JavascriptInterface
    public void font(String name, String dataUrl) {
        try {
            File f = new File(act.getCacheDir(), "uf_" + Integer.toHexString(name.hashCode()));
            try (FileOutputStream out = new FileOutputStream(f)) {
                out.write(data(dataUrl));
            }
            synchronized (lock) {
                userFonts.put("UF " + name, f);
                faces.clear();
                widths.clear();
                preps.clear();
                stale();
            }
        } catch (Exception e) {
            android.util.Log.e("FoPage", "font", e);
        }
    }

    /** Картинка текущей страницы — под стеклянные панели, чтобы размытие видело текст. */
    @JavascriptInterface
    public String snapshot() {
        synchronized (lock) {
            if (!on || getWidth() <= 0) return "";
            Bitmap full = picture(page);
            Bitmap small = Bitmap.createScaledBitmap(full, Math.max(1, full.getWidth() / 2), Math.max(1, full.getHeight() / 2), true);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            small.compress(Bitmap.CompressFormat.JPEG, 88, out);
            return "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
        }
    }

    @JavascriptInterface
    public void close() {
        synchronized (lock) {
            on = false;
            stopAnim();
            held = null;
            later.removeCallbacksAndMessages(null);
            pics.clear();
            turn.drop();
            blocks = new ArrayList<>();
            res = new FoLayout.Result();
            preps.clear();
            overs = new ArrayList<>();
            lastOvers = "[]";
            images.clear();
            bitmaps.clear();
            tex = null;
        }
        act.runOnUiThread(() -> {
            setVisibility(INVISIBLE);
            web.setBackgroundColor(Color.parseColor("#14102b"));
            smooth(false);
        });
    }
}
