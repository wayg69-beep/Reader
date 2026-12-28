package com.alreader.webreader;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.SurfaceTexture;
import android.opengl.EGL14;
import android.opengl.EGLConfig;
import android.opengl.EGLContext;
import android.opengl.EGLDisplay;
import android.opengl.EGLSurface;
import android.opengl.GLES20;
import android.opengl.GLUtils;
import android.os.Handler;
import android.os.HandlerThread;
import android.view.Choreographer;
import android.view.TextureView;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Загиб страницы — тот же шейдер и та же траектория, что в вебе (www/js/curl.js).
 * Прозрачный слой над страницей и под WebView; кадры рисует отдельный поток, поэтому
 * занятость интерфейса анимацию не тормозит.
 */
public class FoCurl extends TextureView implements TextureView.SurfaceTextureListener {
    private static final String VS = "attribute vec2 p; varying vec2 v; void main(){ v = vec2(p.x*.5+.5, .5-p.y*.5); gl_Position = vec4(p,0.,1.); }\n";
    private static final String FS = "#ifdef GL_FRAGMENT_PRECISION_HIGH\n"
            + "precision highp float;\n"
            + "#else\n"
            + "precision mediump float;\n"
            + "#endif\n"
            + "varying vec2 v;\n"
            + "uniform sampler2D A, B, T;\n"
            + "uniform vec4 Tk;\n"
            + "uniform vec2 P, D, S;\n"
            + "uniform float R, On, Two, Hx, Mir;\n"
            + "const float PI = 3.14159265;\n"
            + "vec2 mx(vec2 u){ return Mir > .5 ? vec2(S.x - u.x, u.y) : u; }\n"
            + "vec3 pageA(vec2 u){ u = mx(u); return texture2D(A, vec2(u.x / S.x, 1. - u.y / S.y)).rgb; }\n"
            + "vec3 pageB(vec2 u){ u = mx(u); return texture2D(B, vec2(u.x / S.x, 1. - u.y / S.y)).rgb; }\n"
            + "bool inLeaf(vec2 u){ return u.x >= Hx && u.x <= S.x && u.y >= 0. && u.y <= S.y; }\n"
            + "vec3 backOf(vec2 u){ return Two > .5 ? pageB(vec2(2. * Hx - u.x, u.y)) : pageA(u); }\n"
            + "vec3 ov(vec3 c){\n"
            + "  if (Tk.x < .5) return c;\n"
            + "  vec3 t = texture2D(T, fract(vec2(v.x * S.x, v.y * S.y) / Tk.w)).rgb;\n"
            + "  vec3 r;\n"
            + "  if (Tk.z < .5) r = mix(c * 2. * t, 1. - (1. - c) * (1. - (2. * t - 1.)), step(.5, t));\n"
            + "  else if (Tk.z < 1.5) r = 1. - (1. - c) * (1. - t);\n"
            + "  else r = c * t;\n"
            + "  return mix(c, r, Tk.y);\n"
            + "}\n"
            + "void main(){\n"
            + "  vec2 q = mx(vec2(v.x * S.x, (1. - v.y) * S.y));\n"
            + "  if (On < .5) { gl_FragColor = vec4(ov(pageB(q)), 1.); return; }\n"
            + "  vec2 N = vec2(-D.y, D.x);\n"
            + "  vec2 rel = q - P;\n"
            + "  float xq = dot(rel, D), yq = dot(rel, N);\n"
            + "  float r = max(R, 1e-3);\n"
            + "  bool leftHalf = Two > .5 && q.x < Hx;\n"
            + "  vec3 col = leftHalf ? pageA(q) : pageB(q);\n"
            + "  const float FE = 24.;\n"
            + "  if (!leftHalf && xq < -r) {\n"
            + "    vec2 F = P + N * yq;\n"
            + "    float m = smoothstep(-12., FE, F.y) * smoothstep(-12., FE, S.y - F.y) * smoothstep(-12., FE, S.x - F.x);\n"
            + "    col *= 1. - .30 * m * exp((xq + r) / (r * .8 + 10.));\n"
            + "  }\n"
            + "  if (leftHalf && xq >= 0. && D.x < -.2) {\n"
            + "    float xu = (S.x - P.x - N.x * yq) / D.x;\n"
            + "    float ye = P.y + D.y * xu + N.y * yq;\n"
            + "    float m = smoothstep(-12., FE, ye) * smoothstep(-12., FE, S.y - ye);\n"
            + "    float d = xq - (-xu - PI * r);\n"
            + "    if (d > 0.) col *= 1. - .28 * m * exp(-d / 45.);\n"
            + "  }\n"
            + "  if (xq >= 0.) {\n"
            + "    if (!leftHalf) col = pageA(q);\n"
            + "    vec2 u = P + D * (-xq - PI * r) + N * yq;\n"
            + "    if (inLeaf(u)) col = backOf(u);\n"
            + "  } else if (xq >= -r) {\n"
            + "    float s = asin(clamp(xq / r, -1., 1.));\n"
            + "    float f = sqrt(clamp(xq / r + 1., 0., 1.)) * .9 + .1;\n"
            + "    vec2 u1 = P + D * (r * s) + N * yq;\n"
            + "    if (inLeaf(u1)) col = pageA(u1) * f;\n"
            + "    vec2 u2 = P + D * (r * (-PI - s)) + N * yq;\n"
            + "    if (inLeaf(u2)) col = backOf(u2) * f;\n"
            + "  }\n"
            + "  gl_FragColor = vec4(ov(col), 1.);\n"
            + "}\n";
    private static final float DURATION = 700; // мс, равномерно, как в вебе

    private final Handler gl;
    private volatile boolean ready;
    private int surfW, surfH;

    // всё ниже — только в потоке gl
    private EGLDisplay display = EGL14.EGL_NO_DISPLAY;
    private EGLContext context = EGL14.EGL_NO_CONTEXT;
    private EGLSurface surface = EGL14.EGL_NO_SURFACE;
    private SurfaceTexture target;
    private int program, buffer;
    private final Map<String, Integer> u = new java.util.HashMap<>();
    private final LinkedHashMap<Bitmap, Integer> textures = new LinkedHashMap<>(8, .75f, true);
    private int seq;
    private boolean playing;
    private float width, height, spine;
    private boolean two;

    public FoCurl(Context c) {
        super(c);
        setOpaque(false);
        HandlerThread t = new HandlerThread("fo-curl", android.os.Process.THREAD_PRIORITY_DISPLAY);
        t.start();
        gl = new Handler(t.getLooper());
        setSurfaceTextureListener(this);
    }

    boolean ready() {
        return ready;
    }

    /** Заранее залить снимок в видеопамять. */
    void prep(Bitmap b) {
        gl.post(() -> {
            if (ready && !playing && b != null) texture(b);
        });
    }

    /** Снимки устарели. */
    void drop() {
        gl.post(() -> {
            if (ready && !playing) dropTextures();
        });
    }

    /**
     * Лист a сворачивается, b — под ним. spineX и размеры u — как у CSS-пикселей веба;
     * mirror — назад (лист загибается слева). onFirst — первый кадр на экране, onEnd — доиграли.
     */
    void play(Bitmap a, Bitmap b, boolean spread, float spineX, float unit, boolean mirror, Runnable onFirst, Runnable onEnd) {
        gl.post(() -> {
            final int my = ++seq;
            if (!ready) {
                post(onFirst);
                post(onEnd);
                return;
            }
            playing = true;
            width = a.getWidth() / unit;
            height = a.getHeight() / unit;
            two = spread;
            spine = spread ? (mirror ? width - spineX : spineX) : 0;
            // сначала загружаем обе (загрузка переключает слот), и только потом раскладываем по слотам
            int ta = texture(a);
            int tb = texture(b);
            GLES20.glActiveTexture(GLES20.GL_TEXTURE0);
            GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, ta);
            GLES20.glActiveTexture(GLES20.GL_TEXTURE1);
            GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, tb);
            GLES20.glUniform2f(u.get("S"), width, height);
            GLES20.glUniform1f(u.get("Two"), two ? 1 : 0);
            GLES20.glUniform1f(u.get("Hx"), spine);
            GLES20.glUniform1f(u.get("Mir"), mirror ? 1 : 0);
            GLES20.glUniform4f(u.get("Tk"), 0, 0, 0, 1);
            render(0);
            postDelayed(onFirst, 50); // старую картинку под загибом убираем, когда кадр уже на экране
            Choreographer.getInstance().postFrameCallback(new Choreographer.FrameCallback() {
                private long last;
                private float elapsed;

                @Override
                public void doFrame(long now) {
                    if (my != seq || !ready) return;
                    if (last != 0) elapsed += Math.min((now - last) / 1e6f, 34);
                    last = now;
                    float k = Math.min(1, elapsed / DURATION);
                    render(k);
                    if (k < 1) Choreographer.getInstance().postFrameCallback(this);
                    else {
                        playing = false;
                        post(onEnd);
                        gl.postDelayed(() -> {
                            if (my == seq) clear();
                        }, 60);
                    }
                }
            });
        });
    }

    void stop() {
        gl.post(() -> {
            seq++;
            playing = false;
            clear();
        });
    }

    // ---------------------------------------------------------------- траектория (CurlView из AlReader)
    private void render(float t) {
        float w = width, h = height;
        float f = Math.min(100, 3 + 97 * t);
        float amp = Math.min(w, h) / 5;
        float pageW = two ? w - spine : w;
        float left = two ? spine : 0;
        float px = w - f * w / 100;
        float py = (float) (amp * Math.sin(f * 1.8 * Math.PI / 180));
        float dx = px - w, dy = py;
        float r = pageW / 3 * 0.252f;
        float len = (float) Math.hypot(dx, dy);
        boolean on = t < 0.9995f && len > 0 && px < w;
        if (on) {
            float half = (float) Math.PI * r;
            if (two && len > pageW * 2 - half) {
                half = Math.max(pageW * 2 - len, 0);
                r = half / (float) Math.PI;
            }
            if (len >= half) {
                float d3 = (len - half) / 2;
                if (two) px -= dx * d3 / len;
                else r = Math.max(Math.min(px, r), 0);
                py -= dy * d3 / len;
            } else {
                float k = (float) (Math.sin(Math.sqrt(len / half) * Math.PI) * r) / len;
                px += dx * k;
                py += dy * k;
            }
            if (px >= w) on = false;
            if (px < left) px = left;
            if (dy != 0) {
                float fy = py + (px - left) * dx / dy;
                if (dy < 0 && fy < h) {
                    dx = py - h;
                    dy = left - px;
                } else if (dy > 0 && fy > 0) {
                    dx = -py;
                    dy = px - left;
                }
            }
            float n = (float) Math.hypot(dx, dy);
            if (n == 0) on = false;
            else {
                dx /= n;
                dy /= n;
            }
        }
        GLES20.glViewport(0, 0, surfW, surfH);
        GLES20.glUniform1f(u.get("On"), on ? 1 : 0);
        GLES20.glUniform2f(u.get("P"), px, py);
        GLES20.glUniform2f(u.get("D"), dx, dy);
        GLES20.glUniform1f(u.get("R"), r);
        GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4);
        EGL14.eglSwapBuffers(display, surface);
    }

    private void clear() {
        if (!ready) return;
        GLES20.glClearColor(0, 0, 0, 0);
        GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT);
        EGL14.eglSwapBuffers(display, surface);
    }

    private int texture(Bitmap b) {
        Integer id = textures.get(b);
        if (id != null) return id;
        int[] t = new int[1];
        GLES20.glGenTextures(1, t, 0);
        GLES20.glActiveTexture(GLES20.GL_TEXTURE2);
        GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, t[0]);
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR);
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR);
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE);
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE);
        GLUtils.texImage2D(GLES20.GL_TEXTURE_2D, 0, b, 0);
        textures.put(b, t[0]);
        Iterator<Map.Entry<Bitmap, Integer>> it = textures.entrySet().iterator();
        while (textures.size() > 4) {
            GLES20.glDeleteTextures(1, new int[]{it.next().getValue()}, 0);
            it.remove();
        }
        return t[0];
    }

    private void dropTextures() {
        for (int id : textures.values()) GLES20.glDeleteTextures(1, new int[]{id}, 0);
        textures.clear();
    }

    private static int shader(int type, String source) {
        int s = GLES20.glCreateShader(type);
        GLES20.glShaderSource(s, source);
        GLES20.glCompileShader(s);
        int[] ok = new int[1];
        GLES20.glGetShaderiv(s, GLES20.GL_COMPILE_STATUS, ok, 0);
        if (ok[0] == 0) throw new IllegalStateException(GLES20.glGetShaderInfoLog(s));
        return s;
    }

    private void init(SurfaceTexture st) {
        try {
            target = st;
            display = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY);
            int[] v = new int[2];
            EGL14.eglInitialize(display, v, 0, v, 1);
            int[] attrs = {EGL14.EGL_RED_SIZE, 8, EGL14.EGL_GREEN_SIZE, 8, EGL14.EGL_BLUE_SIZE, 8, EGL14.EGL_ALPHA_SIZE, 8,
                    EGL14.EGL_RENDERABLE_TYPE, EGL14.EGL_OPENGL_ES2_BIT, EGL14.EGL_NONE};
            EGLConfig[] config = new EGLConfig[1];
            int[] n = new int[1];
            EGL14.eglChooseConfig(display, attrs, 0, config, 0, 1, n, 0);
            context = EGL14.eglCreateContext(display, config[0], EGL14.EGL_NO_CONTEXT,
                    new int[]{EGL14.EGL_CONTEXT_CLIENT_VERSION, 2, EGL14.EGL_NONE}, 0);
            surface = EGL14.eglCreateWindowSurface(display, config[0], st, new int[]{EGL14.EGL_NONE}, 0);
            if (!EGL14.eglMakeCurrent(display, surface, surface, context)) throw new IllegalStateException("eglMakeCurrent");
            program = GLES20.glCreateProgram();
            GLES20.glAttachShader(program, shader(GLES20.GL_VERTEX_SHADER, VS));
            GLES20.glAttachShader(program, shader(GLES20.GL_FRAGMENT_SHADER, FS));
            GLES20.glLinkProgram(program);
            int[] ok = new int[1];
            GLES20.glGetProgramiv(program, GLES20.GL_LINK_STATUS, ok, 0);
            if (ok[0] == 0) throw new IllegalStateException(GLES20.glGetProgramInfoLog(program));
            GLES20.glUseProgram(program);
            FloatBuffer q = ByteBuffer.allocateDirect(32).order(ByteOrder.nativeOrder()).asFloatBuffer();
            q.put(new float[]{-1, -1, 1, -1, -1, 1, 1, 1}).position(0);
            int[] b = new int[1];
            GLES20.glGenBuffers(1, b, 0);
            buffer = b[0];
            GLES20.glBindBuffer(GLES20.GL_ARRAY_BUFFER, buffer);
            GLES20.glBufferData(GLES20.GL_ARRAY_BUFFER, 32, q, GLES20.GL_STATIC_DRAW);
            int p = GLES20.glGetAttribLocation(program, "p");
            GLES20.glEnableVertexAttribArray(p);
            GLES20.glVertexAttribPointer(p, 2, GLES20.GL_FLOAT, false, 0, 0);
            for (String name : new String[]{"A", "B", "P", "D", "S", "R", "On", "Two", "Hx", "Mir", "T", "Tk"})
                u.put(name, GLES20.glGetUniformLocation(program, name));
            GLES20.glUniform1i(u.get("A"), 0);
            GLES20.glUniform1i(u.get("B"), 1);
            GLES20.glUniform1i(u.get("T"), 2);
            ready = true;
            clear();
        } catch (Throwable e) {
            android.util.Log.e("FoCurl", "init", e); // без OpenGL листаем плоским листом
            release();
        }
    }

    private void release() {
        ready = false;
        playing = false;
        seq++;
        textures.clear();
        if (display != EGL14.EGL_NO_DISPLAY) {
            EGL14.eglMakeCurrent(display, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT);
            if (surface != EGL14.EGL_NO_SURFACE) EGL14.eglDestroySurface(display, surface);
            if (context != EGL14.EGL_NO_CONTEXT) EGL14.eglDestroyContext(display, context);
        }
        display = EGL14.EGL_NO_DISPLAY;
        context = EGL14.EGL_NO_CONTEXT;
        surface = EGL14.EGL_NO_SURFACE;
    }

    @Override
    public void onSurfaceTextureAvailable(SurfaceTexture st, int w, int h) {
        gl.post(() -> {
            surfW = w;
            surfH = h;
            init(st);
        });
    }

    @Override
    public void onSurfaceTextureSizeChanged(SurfaceTexture st, int w, int h) {
        gl.post(() -> {
            surfW = w;
            surfH = h;
            seq++;
            playing = false;
            clear();
        });
    }

    @Override
    public boolean onSurfaceTextureDestroyed(SurfaceTexture st) {
        ready = false;
        gl.post(() -> {
            release();
            st.release();
        });
        return false;
    }

    @Override
    public void onSurfaceTextureUpdated(SurfaceTexture st) {
    }
}
