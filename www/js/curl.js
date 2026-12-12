// WebGL-загиб страницы: лист скатывается в цилиндр от края к корешку, обратная сторона показывает следующую страницу.
// Текстуры — снимки страниц (см. snap.js). Один шейдер, без зависимостей.
const VS = `attribute vec2 p; varying vec2 v; void main(){ v = vec2(p.x*.5+.5, .5-p.y*.5); gl_Position = vec4(p,0.,1.); }`;
const FS = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 v;
uniform sampler2D A, B, T;
uniform vec4 Tk;   // текстура поверх всего: x — вкл, y — прозрачность, z — режим (0 hard-light, 1 screen, 2 multiply), w — размер плитки, px
uniform vec2 P, D, S;   // точка сгиба (px, y вверх), направление, размер холста
uniform float R, On, Two, Hx, Mir;   // Mir — зеркально по горизонтали (листаем назад)   // Two — разворот (сворачивается правая страница), Hx — левая граница листа
const float PI = 3.14159265;
vec2 mx(vec2 u){ return Mir > .5 ? vec2(S.x - u.x, u.y) : u; }
vec3 pageA(vec2 u){ u = mx(u); return texture2D(A, vec2(u.x / S.x, 1. - u.y / S.y)).rgb; }
vec3 pageB(vec2 u){ u = mx(u); return texture2D(B, vec2(u.x / S.x, 1. - u.y / S.y)).rgb; }
bool inLeaf(vec2 u){ return u.x >= Hx && u.x <= S.x && u.y >= 0. && u.y <= S.y; }
// обратная сторона листа: в развороте — левая страница нового разворота, на одной странице — она же зеркально
vec3 backOf(vec2 u){ return Two > .5 ? pageB(vec2(2. * Hx - u.x, u.y)) : pageA(u); }
vec3 ov(vec3 c){
  if (Tk.x < .5) return c;
  vec3 t = texture2D(T, fract(vec2(v.x * S.x, v.y * S.y) / Tk.w)).rgb;
  vec3 r;
  if (Tk.z < .5) r = mix(c * 2. * t, 1. - (1. - c) * (1. - (2. * t - 1.)), step(.5, t));
  else if (Tk.z < 1.5) r = 1. - (1. - c) * (1. - t);
  else r = c * t;
  return mix(c, r, Tk.y);
}
void main(){
  vec2 q = mx(vec2(v.x * S.x, (1. - v.y) * S.y));
  if (On < .5) { gl_FragColor = vec4(ov(pageB(q)), 1.); return; }
  vec2 N = vec2(-D.y, D.x);
  vec2 rel = q - P;
  float xq = dot(rel, D), yq = dot(rel, N);
  float r = max(R, 1e-3);
  bool leftHalf = Two > .5 && q.x < Hx;
  vec3 col = leftHalf ? pageA(q) : pageB(q);
  // мягкая тень: от валика на страницу под ним и от упавшего листа на левую страницу.
  // Падает только там, где лист реально есть: ниже/выше угла страницы тени нет.
  const float FE = 24.;
  if (!leftHalf && xq < -r) {
    vec2 F = P + N * yq;                                  // точка линии сгиба в этой строке
    float m = smoothstep(-12., FE, F.y) * smoothstep(-12., FE, S.y - F.y) * smoothstep(-12., FE, S.x - F.x);
    col *= 1. - .30 * m * exp((xq + r) / (r * .8 + 10.));
  }
  if (leftHalf && xq >= 0. && D.x < -.2) {
    float xu = (S.x - P.x - N.x * yq) / D.x;              // где свободный край листа
    float ye = P.y + D.y * xu + N.y * yq;
    float m = smoothstep(-12., FE, ye) * smoothstep(-12., FE, S.y - ye);
    float d = xq - (-xu - PI * r);
    if (d > 0.) col *= 1. - .28 * m * exp(-d / 45.);
  }
  if (xq >= 0.) {
    if (!leftHalf) col = pageA(q);                    // ещё не поднятая часть листа
    vec2 u = P + D * (-xq - PI * r) + N * yq;         // обратная сторона плоской части
    if (inLeaf(u)) col = backOf(u);
  } else if (xq >= -r) {
    float s = asin(clamp(xq / r, -1., 1.));
    float f = sqrt(clamp(xq / r + 1., 0., 1.)) * .9 + .1;   // затемнение на изгибе, как в harism
    vec2 u1 = P + D * (r * s) + N * yq;                // лицевая сторона валика
    if (inLeaf(u1)) col = pageA(u1) * f;
    vec2 u2 = P + D * (r * (-PI - s)) + N * yq;        // обратная сторона валика — поверх
    if (inLeaf(u2)) col = backOf(u2) * f;
  }
  gl_FragColor = vec4(ov(col), 1.);
}`;

export class PageCurl {
  constructor(host) {
    this.host = host;
    this.cv = document.createElement('canvas');
    this.cv.className = 'curlcv';
    this.cv.hidden = true;
    host.append(this.cv);
    this.ok = false;
    this.cv.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.ok = false;
    });
    this.cv.addEventListener('webglcontextrestored', () => this._init());
    this._init();
  }

  _init() {
    const gl = this.cv.getContext('webgl', { antialias: false, alpha: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
    if (!gl) return;
    const sh = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    try {
      const pr = gl.createProgram();
      gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS));
      gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS));
      gl.linkProgram(pr);
      if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
      gl.useProgram(pr);
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(pr, 'p');
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      this.u = {};
      for (const n of ['A', 'B', 'P', 'D', 'S', 'R', 'On', 'Two', 'Hx', 'Mir', 'T', 'Tk']) this.u[n] = gl.getUniformLocation(pr, n);
      this._tc = new Map();
      this.tex = [0, 1].map((i) => {
        const t = gl.createTexture();
        gl.activeTexture(gl.TEXTURE0 + i);
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        return t;
      });
      gl.uniform1i(this.u.A, 0);
      gl.uniform1i(this.u.B, 1);
      gl.uniform1i(this.u.T, 2);
      this.gl = gl;
      this.ok = true;
    } catch (e) {
      console.warn('curl: webgl', e);
      this.ok = false;
    }
  }

  /** Текстура снимка: заливаем в видеопамять один раз и держим (соседние листания используют те же снимки). */
  _texOf(src) {
    const gl = this.gl;
    const m = (this._tc ||= new Map());
    let t = m.get(src);
    if (t && t.w === src.width && t.h === src.height) {
      m.delete(src);
      m.set(src, t); // свежее — в конец
      this.stat && this.stat.hit++;
      return t.t;
    }
    if (t) gl.deleteTexture(t.t);
    const tx = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tx);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    m.set(src, { t: tx, w: src.width, h: src.height });
    this.stat && this.stat.up++;
    while (m.size > 6) {
      const k = m.keys().next().value;
      gl.deleteTexture(m.get(k).t);
      m.delete(k);
    }
    return tx;
  }

  /** Текстура поверх страницы (режим «поверх текста»): накладывается в шейдере, в снимки не рисуется. */
  setOverlay(img, alpha, mode, size) {
    this.ov = img ? { img, alpha, mode, size } : null;
  }

  /** Заранее (в простое) заливаем снимок в видеопамять. */
  prep(src) {
    if (!this.ok || !src) return 0;
    const t0 = performance.now();
    const had = this._tc?.has(src);
    try {
      this.gl.activeTexture(this.gl.TEXTURE0);
      this._texOf(src);
    } catch { /* ничего */ }
    return had ? 0 : Math.round(performance.now() - t0);
  }

  /** A — страница, которая сворачивается, B — то, что под ней. canvas-снимки одного размера. */
  /** hx — x корешка в координатах холста (для одной страницы не нужен); mirror — лист загибается слева (назад). */
  setup(A, B, w, h, two, hx = w / 2, mirror = false) {
    const { gl, cv } = this;
    if (cv.width !== A.width || cv.height !== A.height) {
      cv.width = A.width;
      cv.height = A.height;
    }
    cv.style.width = w + 'px';
    cv.style.height = h + 'px';
    this.w = w;
    this.h = h;
    this.two = !!two;
    this.hx = two ? (mirror ? w - hx : hx) : 0; // корешок в «прямых» координатах
    gl.viewport(0, 0, cv.width, cv.height);
    const t0 = performance.now();
    this.stat = { hit: 0, up: 0 };
    [A, B].forEach((src, i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, this._texOf(src));
    });
    const o = this.ov;
    if (o) {
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this._texOf(o.img));
      gl.uniform4f(this.u.Tk, 1, o.alpha, o.mode, o.size);
    } else gl.uniform4f(this.u.Tk, 0, 0, 0, 1);
    this.stat.ms = Math.round(performance.now() - t0);
    gl.uniform2f(this.u.S, w, h);
    gl.uniform1f(this.u.Two, two ? 1 : 0);
    gl.uniform1f(this.u.Hx, this.hx);
    gl.uniform1f(this.u.Mir, mirror ? 1 : 0);
  }

  /**
   * Положение сгиба — по алгоритму CurlView из AlReader (harism PageCurl): «палец» идёт вдоль нижнего края
   * справа налево и чуть поднимается, радиус валика ≈ 8% ширины, у корешка валик сходит на нет.
   * t: 0 — видна страница A, 1 — страница B. y0 — откуда «взяли» страницу (0 — нижний угол).
   */
  render(t, y0 = 0) {
    const { gl, w: W, h: H, two } = this;
    const f = Math.min(100, 3 + 97 * t);
    const A = Math.min(W, H) / 5;
    const pageW = two ? W - this.hx : W;
    const left = two ? this.hx : 0; // левый край сворачиваемой страницы
    let px = W - (f * W) / 100;
    let py = A * Math.sin((f * 1.8 * Math.PI) / 180);
    let dx = px - W;
    let dy = py - y0;
    let r = (pageW / 3) * 0.252;
    const L = Math.hypot(dx, dy);
    let on = t < 0.9995 && L > 0 && px < W;
    if (on) {
      let half = Math.PI * r;
      if (two && L > pageW * 2 - half) {
        half = Math.max(pageW * 2 - L, 0);
        r = half / Math.PI;
      }
      if (L >= half) {
        const d3 = (L - half) / 2;
        if (two) px -= (dx * d3) / L;
        else r = Math.max(Math.min(px, r), 0);
        py -= (dy * d3) / L;
      } else {
        const k = (Math.sin(Math.sqrt(L / half) * Math.PI) * r) / L;
        px += dx * k;
        py += dy * k;
      }
      if (px >= W) on = false;
      if (px < left) px = left;
      if (dy !== 0) {
        const fy = py + ((px - left) * dx) / dy;
        if (dy < 0 && fy < H) {
          dx = py - H;
          dy = left - px;
        } else if (dy > 0 && fy > 0) {
          dx = -py;
          dy = px - left;
        }
      }
      const n = Math.hypot(dx, dy);
      if (n === 0) on = false;
      else {
        dx /= n;
        dy /= n;
      }
    }
    gl.uniform1f(this.u.On, on ? 1 : 0);
    gl.uniform2f(this.u.P, px, py);
    gl.uniform2f(this.u.D, dx, dy);
    gl.uniform1f(this.u.R, r);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  show() {
    this.cv.hidden = false;
  }

  hide() {
    this.cv.hidden = true;
  }
}
