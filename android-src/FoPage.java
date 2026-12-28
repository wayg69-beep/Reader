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
import android.util.Base64;
import android.view.View;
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
    private Bitmap held, animA, animB, halfA, halfB;
    private String animKind = "none";
    private float prog;
    private boolean fwd;
    private ValueAnimator anim;
    private int animSeq;

    public FoPage(Activity a, WebView w) {
        super(a);
        act = a;
        web = w;
        setVisibility(INVISIBLE);
    }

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

    private static List<FoLayout.Block> parseBlocks(String json) throws Exception {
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
            if (o.has("sp")) b.space = -1; // высота берётся из стиля после разбора
            out.add(b);
        }
        return out;
    }

    private FoLayout.Result lay(List<FoLayout.Block> list) {
        for (FoLayout.Block b : list) if (b.space != 0) b.space = Math.max(.01f, styles[b.style].lh);
        return FoLayout.layout(list, styles, measure, colW, vh, perPage, hang);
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
        if (tex != null && texOver) tile(cv, w, h, texBlend, texAlpha);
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
                drawPage(cv, page, w, h);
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
                // «как в книге»: вперёд лист уходит с прежней страницы, назад — возвращается на неё
                Bitmap earlier = fwd ? from : to, later = fwd ? to : from;
                curl(cv, earlier, later, fwd ? prog : 1 - prog, "flip".equals(animKind), w, h);
            }
        }
    }

    /** Лист с изгибом: точки правее линии сгиба наматываются на цилиндр. */
    private void curl(Canvas cv, Bitmap a, Bitmap b, float p, boolean bent, int w, int h) {
        boolean spread = perPage == 2;
        float spine = spread ? w / 2f : 0;
        float leaf = w - spine;
        float r = bent ? Math.max(1, leaf * .13f * (float) Math.sin(Math.PI * Math.min(.95f, Math.max(.05f, p)))) : 1;
        // сгиб идёт от правого края к корешку (разворот) или за левый край (одна колонка)
        float end = spread ? spine : -(float) Math.PI * r / 2 - r;
        float fold = w + (end - w) * p;
        cv.drawBitmap(b, 0, 0, null);
        if (spread) {
            cv.save();
            cv.clipRect(0, 0, spine, h);
            cv.drawBitmap(a, 0, 0, null);
            cv.restore();
        }
        Paint sh = new Paint();
        float edge = fold + r;
        sh.setShader(new LinearGradient(edge, 0, edge + 36 * u, 0, 0x55000000, 0, Shader.TileMode.CLAMP));
        cv.drawRect(edge, 0, edge + 36 * u, h, sh);
        int n = 64;
        float half = (float) Math.PI * r;
        float[] front = new float[(n + 1) * 4], back = new float[(n + 1) * 4];
        float backW = spread ? spine : w;
        for (int i = 0; i <= n; i++) {
            // лицевая сторона: от корешка до середины изгиба
            float x = spine + leaf * i / n;
            float d = Math.max(0, Math.min(x - fold, half / 2));
            float X = x <= fold ? x : (float) (fold + r * Math.sin(d / r));
            front[i * 2] = front[(n + 1) * 2 + i * 2] = X;
            front[i * 2 + 1] = 0;
            front[(n + 1) * 2 + i * 2 + 1] = h;
            // оборот: у разворота это левая половина новой страницы, при одной колонке — изнанка того же листа
            float sx = backW * i / n;
            float lx = spread ? w - sx : sx;
            float e = Math.max(lx - fold, half / 2);
            float Y = e <= half ? (float) (fold + r * Math.sin(e / r)) : fold - (e - half);
            back[i * 2] = back[(n + 1) * 2 + i * 2] = Y;
            back[i * 2 + 1] = 0;
            back[(n + 1) * 2 + i * 2 + 1] = h;
        }
        float leftLimit = Math.max(spread ? 0 : -w, fold - Math.max(0, w - fold - half));
        if (spread && halfA == null) {
            halfA = Bitmap.createBitmap(a, Math.round(spine), 0, w - Math.round(spine), h);
            halfB = Bitmap.createBitmap(b, 0, 0, Math.round(spine), h);
        }
        Bitmap fr = spread ? halfA : a;
        cv.drawBitmapMesh(fr, n, 1, front, 0, null, 0, img);
        if (w - fold > half / 2) {
            Bitmap bk = spread ? halfB : a;
            cv.save();
            cv.clipRect(leftLimit, 0, fold + r, h);
            cv.drawBitmapMesh(bk, n, 1, back, 0, null, 0, img);
            if (!spread) {
                Paint veil = new Paint();
                veil.setColor((bg & 0x00ffffff) | 0xD8000000);
                cv.drawRect(leftLimit, 0, fold + r, h, veil);
            }
            Paint gl = new Paint();
            gl.setShader(new LinearGradient(leftLimit, 0, fold + r, 0, new int[]{0x00000000, 0x0C000000, 0x44000000}, new float[]{0, .7f, 1}, Shader.TileMode.CLAMP));
            cv.drawRect(leftLimit, 0, fold + r, h, gl);
            cv.restore();
        }
    }

    private void stopAnim() {
        animSeq++;
        if (anim != null) anim.cancel();
        anim = null;
        animA = animB = halfA = halfB = null;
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
                    stopAnim();
                    if (!blocks.isEmpty()) relayout();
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
    public int chapter(String styleJson, String blockJson, boolean fresh) {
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
                relayout();
                on = true;
                int n = pageCount();
                act.runOnUiThread(() -> {
                    setVisibility(VISIBLE);
                    web.setBackgroundColor(Color.TRANSPARENT);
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
                FoLayout.Result r;
                try {
                    styles = parseStyles(styleJson);
                    r = lay(parseBlocks(blockJson));
                } finally {
                    styles = keep;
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
            if (on && getWidth() > 0) held = snap(page);
        }
    }

    @JavascriptInterface
    public void show(int p, String kind, boolean forward) {
        synchronized (lock) {
            int target = Math.max(0, Math.min(pageCount() - 1, p));
            boolean animate = !"none".equals(kind) && getWidth() > 0;
            stopAnim();
            if (animate) {
                animA = held != null ? held : snap(page);
                animB = snap(target);
                animKind = kind;
                fwd = forward;
                prog = 0;
            }
            held = null;
            page = target;
            final int seq = animSeq;
            if (animate) {
                act.runOnUiThread(() -> {
                    synchronized (lock) {
                        if (seq != animSeq) return;
                        boolean turn = animKind.startsWith("flip");
                        anim = ValueAnimator.ofFloat(0, 1);
                        anim.setDuration(turn ? 420 : 200);
                        anim.setInterpolator(turn ? new AccelerateDecelerateInterpolator() : new DecelerateInterpolator());
                        anim.addUpdateListener(va -> {
                            prog = (float) va.getAnimatedValue();
                            invalidate();
                        });
                        anim.addListener(new AnimatorListenerAdapter() {
                            @Override
                            public void onAnimationEnd(Animator animation) {
                                synchronized (lock) {
                                    if (seq != animSeq) return;
                                    animA = animB = halfA = halfB = null;
                                }
                                invalidate();
                            }
                        });
                        anim.start();
                    }
                });
            }
        }
        redraw();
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
                float dx = x < cx ? cx - x : (x > cx + colW ? x - cx - colW : 0);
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
                marks = new JSONArray(json);
                real = realism;
                markBlend = blend;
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
                hits = new JSONArray(json);
            }
            redraw();
        } catch (Exception e) {
            android.util.Log.e("FoPage", "hits", e);
        }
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
            Bitmap full = snap(page);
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
            blocks = new ArrayList<>();
            res = new FoLayout.Result();
            images.clear();
            bitmaps.clear();
            tex = null;
        }
        act.runOnUiThread(() -> {
            setVisibility(INVISIBLE);
            web.setBackgroundColor(Color.parseColor("#14102b"));
        });
    }
}
