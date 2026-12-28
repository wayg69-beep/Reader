package com.alreader.webreader;

import android.graphics.Bitmap;
import android.graphics.BlendMode;
import android.graphics.BitmapShader;
import android.graphics.Canvas;
import android.graphics.LinearGradient;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PorterDuff;
import android.graphics.PorterDuffXfermode;
import android.graphics.RadialGradient;
import android.graphics.Shader;
import android.os.Build;
import java.util.ArrayList;
import java.util.List;

/** «Фломастер» из www/js/highlight.js, перенесённый один в один: та же форма концов и тот же генератор по семенам. */
final class FoMarker {
    private static final float[][][] L_ENDS = {
        {{0, .1f}, {1, -.05f}},
        {{0, .34f}, {1, -.16f}},
        {{0, -.18f}, {1, .32f}},
        {{0, -.06f}, {.28f, .12f}, {.5f, .2f}, {.74f, .12f}, {1, -.06f}},
        {{0, .16f}, {.3f, .03f}, {.5f, -.12f}, {.7f, .03f}, {1, .16f}},
        {{0, .05f}, {.2f, .18f}, {.4f, -.04f}, {.6f, .13f}, {.8f, -.07f}, {1, .09f}},
        {{0, .36f}, {.18f, .17f}, {.5f, .04f}, {1, -.02f}},
        {{0, -.02f}, {.5f, .05f}, {.82f, .2f}, {1, .38f}},
        {{0, .22f}, {.44f, .22f}, {.52f, -.06f}, {1, -.06f}},
        {{0, -.12f}, {.5f, -.24f}, {1, -.1f}},
        {{0, .1f}, {.12f, .23f}, {.26f, .04f}, {.4f, .21f}, {.55f, 0}, {.7f, .17f}, {.85f, .03f}, {1, .12f}},
        {{0, -.1f}, {.15f, .08f}, {.5f, .22f}, {.85f, .08f}, {1, -.1f}},
    };
    private static final float[][][] R_ENDS = {
        {{0, -.04f}, {1, .12f}},
        {{0, -.2f}, {1, .3f}},
        {{0, .33f}, {1, -.15f}},
        {{0, -.08f}, {.3f, .1f}, {.5f, .22f}, {.7f, .13f}, {1, -.08f}},
        {{0, .14f}, {.35f, 0}, {.55f, -.14f}, {.75f, .02f}, {1, .17f}},
        {{0, .12f}, {.18f, -.05f}, {.38f, .15f}, {.58f, -.02f}, {.8f, .17f}, {1, .02f}},
        {{0, -.02f}, {.45f, .06f}, {.8f, .2f}, {1, .36f}},
        {{0, .38f}, {.2f, .2f}, {.55f, .05f}, {1, -.04f}},
        {{0, -.05f}, {.5f, -.05f}, {.56f, .22f}, {1, .22f}},
        {{0, -.1f}, {.5f, -.22f}, {1, -.12f}},
        {{0, .12f}, {.14f, .02f}, {.3f, .22f}, {.45f, .05f}, {.6f, .2f}, {.78f, 0}, {.9f, .15f}, {1, .06f}},
        {{0, -.12f}, {.2f, .1f}, {.5f, .2f}, {.8f, .1f}, {1, -.08f}},
    };

    /** mulberry32, как rng() в highlight.js. */
    static final class Rng {
        private int a;

        Rng(int seed) {
            a = seed;
        }

        float next() {
            a += 0x6d2b79f5;
            int t = a;
            t = (t ^ (t >>> 15)) * (t | 1);
            t ^= t + (t ^ (t >>> 7)) * (t | 61);
            return (float) (((t ^ (t >>> 14)) & 0xffffffffL) / 4294967296.0);
        }
    }

    static final class Band {
        float x0, x1, y0, y1;
        int seed;
        Path path;
    }

    static final class Group {
        final Path path = new Path();
        final List<Band> bands = new ArrayList<>();
        int color;
        float alpha;
    }

    /** Один мазок на одну строку; u — пикселей устройства в одном CSS-пикселе. */
    static Path band(float x0, float x1, float y0, float y1, int seed, boolean first, boolean last, boolean cutL, boolean cutR, Integer sl, Integer sr, float u) {
        Rng rnd = new Rng(seed);
        Rng rL = sl == null ? rnd : new Rng(sl);
        Rng rR = sr == null ? rnd : new Rng(sr);
        float h = Math.max(4 * u, y1 - y0), w = Math.max(2 * u, x1 - x0);
        float tl = y0 - h * .05f + (rnd.next() - .5f) * h * .12f;
        float tr = y0 - h * .05f + (rnd.next() - .5f) * h * .12f;
        float bl = y1 + h * .01f + (rnd.next() - .5f) * h * .12f;
        float br = y1 + h * .01f + (rnd.next() - .5f) * h * .12f;
        float xl = cutL ? x0 : x0 - (first ? h * (.03f + rL.next() * .3f) : h * rnd.next() * .16f);
        float xr = cutR ? x1 : x1 + (last ? h * (.03f + rR.next() * .3f) : h * rnd.next() * .16f);
        int li = (int) (rL.next() * L_ENDS.length), ri = (int) (rR.next() * R_ENDS.length);
        boolean lf = rL.next() < .5f, rf = rR.next() < .5f;
        float la = (first ? 1.15f : .8f) * (.8f + rL.next() * .7f);
        float ra = (last ? 1.15f : .8f) * (.8f + rR.next() * .7f);
        float maxIn = w * .3f;
        float[][] ld = L_ENDS[li], rd = R_ENDS[ri];
        float[][] lp = new float[ld.length][], rp = new float[rd.length][];
        for (int i = 0; i < ld.length; i++) {
            float[] s = lf ? ld[ld.length - 1 - i] : ld[i];
            float t = lf ? 1 - s[0] : s[0];
            float x = Math.min(xl - s[1] * h * la, x0 + maxIn);
            if (cutL) x = Math.max(x, x0);
            lp[i] = new float[]{x, tl + t * (bl - tl)};
        }
        for (int i = 0; i < rd.length; i++) {
            float[] s = rf ? rd[rd.length - 1 - i] : rd[i];
            float t = rf ? 1 - s[0] : s[0];
            float x = Math.max(xr + s[1] * h * ra, x1 - maxIn);
            if (cutR) x = Math.min(x, x1);
            rp[i] = new float[]{x, tr + t * (br - tr)};
        }
        int nw = Math.min(4, (int) Math.floor(w / (h * 3)));
        float cr = h * .1f, flat = 1e9f;
        List<float[]> p = new ArrayList<>(); // {x, y, радиус}
        p.add(new float[]{lp[0][0], lp[0][1], cr});
        for (int i = 1; i <= nw; i++) {
            float f = i / (nw + 1f);
            p.add(new float[]{lp[0][0] + (rp[0][0] - lp[0][0]) * f, lp[0][1] + (rp[0][1] - lp[0][1]) * f + (rnd.next() - .5f) * h * .06f, flat});
        }
        for (int i = 0; i < rp.length; i++) p.add(new float[]{rp[i][0], rp[i][1], i == 0 || i == rp.length - 1 ? cr : flat});
        float[] a = rp[rp.length - 1], b = lp[lp.length - 1];
        for (int i = 1; i <= nw; i++) {
            float f = i / (nw + 1f);
            p.add(new float[]{a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f + (rnd.next() - .5f) * h * .06f, flat});
        }
        for (int i = lp.length - 1; i >= 1; i--) p.add(new float[]{lp[i][0], lp[i][1], i == lp.length - 1 ? cr : flat});
        return rounded(p);
    }

    private static Path rounded(List<float[]> p) {
        int n = p.size();
        float[][] va = new float[n][], vb = new float[n][];
        for (int i = 0; i < n; i++) {
            float[] c = p.get(i), a = p.get((i - 1 + n) % n), b = p.get((i + 1) % n);
            float da = Math.max(1e-6f, (float) Math.hypot(a[0] - c[0], a[1] - c[1]));
            float db = Math.max(1e-6f, (float) Math.hypot(b[0] - c[0], b[1] - c[1]));
            float ra = Math.min(c[2], da / 2) / da, rb = Math.min(c[2], db / 2) / db;
            va[i] = new float[]{c[0] + (a[0] - c[0]) * ra, c[1] + (a[1] - c[1]) * ra};
            vb[i] = new float[]{c[0] + (b[0] - c[0]) * rb, c[1] + (b[1] - c[1]) * rb};
        }
        Path path = new Path();
        path.moveTo(vb[0][0], vb[0][1]);
        for (int i = 1; i <= n; i++) {
            int k = i % n;
            path.lineTo(va[k][0], va[k][1]);
            path.quadTo(p.get(k)[0], p.get(k)[1], vb[k][0], vb[k][1]);
        }
        path.close();
        return path;
    }

    private static Bitmap grain;

    private static Bitmap grain() {
        if (grain == null) {
            Rng r = new Rng(0x51ed270b);
            int[] px = new int[256 * 256];
            for (int i = 0; i < px.length; i++) {
                float v = r.next();
                px[i] = Math.round(v * v * 255) << 24;
            }
            grain = Bitmap.createBitmap(px, 256, 256, Bitmap.Config.ARGB_8888);
        }
        return grain;
    }

    private static int alpha(int color, float a) {
        return (color & 0x00ffffff) | (Math.round(255 * Math.max(0, Math.min(1, a))) << 24);
    }

    static void setBlend(Paint p, String mode) {
        if (Build.VERSION.SDK_INT < 29 || mode == null) return;
        BlendMode m = null;
        switch (mode) {
            case "multiply": m = BlendMode.MULTIPLY; break;
            case "darken": m = BlendMode.DARKEN; break;
            case "screen": m = BlendMode.SCREEN; break;
            case "lighten": m = BlendMode.LIGHTEN; break;
            case "overlay": m = BlendMode.OVERLAY; break;
            case "soft-light": m = BlendMode.SOFT_LIGHT; break;
            case "hard-light": m = BlendMode.HARD_LIGHT; break;
            case "difference": m = BlendMode.DIFFERENCE; break;
            case "color": m = BlendMode.COLOR; break;
            default: break;
        }
        if (m != null) p.setBlendMode(m);
    }

    /** Заливка групп и «живая краска» поверх неё. */
    static void draw(Canvas cv, List<Group> groups, float real, String blend, int w, int h, float u) {
        if (groups.isEmpty()) return;
        Paint layer = new Paint();
        setBlend(layer, blend);
        cv.saveLayer(0, 0, w, h, layer);
        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
        for (Group g : groups) {
            float a = g.alpha;
            p.reset();
            p.setAntiAlias(true);
            p.setColor(alpha(g.color, real > 0 ? a * (1 - .22f * real) : a));
            cv.drawPath(g.path, p);
            if (real > 0) fx(cv, g, a, real, u);
        }
        cv.restore();
    }

    private static void fx(Canvas cv, Group g, float a, float real, float u) {
        PorterDuffXfermode out = new PorterDuffXfermode(PorterDuff.Mode.DST_OUT);
        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
        cv.save();
        cv.clipPath(g.path);
        // 1. плотная кромка
        p.setStyle(Paint.Style.STROKE);
        p.setStrokeJoin(Paint.Join.ROUND);
        float[][] passes = {{6.4f, .16f}, {4.4f, .22f}, {2.8f, .28f}, {1.4f, .3f}};
        for (float[] s : passes) {
            p.setColor(alpha(g.color, a * s[1] * real));
            p.setStrokeWidth(s[0] * u);
            cv.drawPath(g.path, p);
        }
        for (Band b : g.bands) {
            Rng r = new Rng(b.seed);
            float h = Math.max(4 * u, b.y1 - b.y0), w = Math.max(2 * u, b.x1 - b.x0);
            // 2. сгущение краски у начала и конца мазка
            float ew = Math.min(w * .5f, h * (.9f + r.next() * .8f));
            for (int side = 0; side < 2; side++) {
                boolean left = side == 0;
                float k = Math.max(0, Math.min(1, a * real * (.5f + r.next() * .4f)));
                float xa = left ? b.x0 - h * .4f : b.x1 + h * .4f;
                float xb = left ? b.x0 + ew : b.x1 - ew;
                Paint gp = new Paint(Paint.ANTI_ALIAS_FLAG);
                gp.setShader(new LinearGradient(xa, 0, xb, 0, new int[]{alpha(g.color, k * .8f), alpha(g.color, k * .55f), alpha(g.color, k * .2f), alpha(g.color, 0)}, new float[]{0, .3f, .65f, 1}, Shader.TileMode.CLAMP));
                cv.drawRect(Math.min(xa, xb), b.y0 - 2 * u, Math.max(xa, xb), b.y1 + 2 * u, gp);
            }
            // 3. пятна плотности
            int nb = Math.max(1, Math.min(7, Math.round(w / (h * 3.2f))));
            for (int i = 0; i < nb; i++) {
                float cx = b.x0 + w * r.next(), cy = b.y0 + h * (.3f + .4f * r.next());
                float rx = h * (1.1f + r.next() * 1.8f), ry = h * (.6f + r.next() * .5f);
                boolean dark = r.next() < .5f;
                float k = (.2f + r.next() * .25f) * real;
                Paint bp = new Paint(Paint.ANTI_ALIAS_FLAG);
                int c0 = dark ? alpha(g.color, a * k) : alpha(0, k * .7f);
                bp.setShader(new RadialGradient(0, 0, 1, c0, dark ? alpha(g.color, 0) : 0, Shader.TileMode.CLAMP));
                if (!dark) bp.setXfermode(out);
                cv.save();
                cv.translate(cx, cy);
                cv.scale(rx, ry);
                cv.drawRect(-1, -1, 1, 1, bp);
                cv.restore();
            }
            // 4. прожилки вдоль хода маркера
            int ns = Math.max(2, Math.min(5, Math.round(h / (4.5f * u))));
            for (int i = 0; i < ns; i++) {
                float y = b.y0 + h * (.14f + .72f * r.next());
                float xs = b.x0 + w * r.next() * .35f, xe = b.x1 - w * r.next() * .35f;
                boolean dark = r.next() < .5f;
                float lw = (1.6f + r.next() * 2.4f) * u, dy = (r.next() - .5f) * 1.6f * u;
                float[][] st = {{2.4f, .4f}, {1f, .6f}};
                for (float[] s : st) {
                    Paint sp = new Paint(Paint.ANTI_ALIAS_FLAG);
                    sp.setStyle(Paint.Style.STROKE);
                    sp.setStrokeCap(Paint.Cap.ROUND);
                    sp.setStrokeWidth(lw * s[0]);
                    if (dark) sp.setColor(alpha(g.color, a * .22f * real * s[1] * 2));
                    else {
                        sp.setColor(alpha(0, .12f * real * s[1] * 2));
                        sp.setXfermode(out);
                    }
                    cv.drawLine(xs, y, xe, y + dy, sp);
                }
            }
        }
        // 5. зерно бумаги
        BitmapShader sh = new BitmapShader(grain(), Shader.TileMode.REPEAT, Shader.TileMode.REPEAT);
        Matrix mx = new Matrix();
        mx.setScale(.5f * u, .5f * u);
        sh.setLocalMatrix(mx);
        Paint gp = new Paint();
        gp.setShader(sh);
        gp.setXfermode(out);
        gp.setAlpha(Math.round(255 * .24f * real));
        cv.drawPaint(gp);
        cv.restore();
    }
}
