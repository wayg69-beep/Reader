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
uniform sampler2D A, B;
uniform float C, R, Two;
uniform vec3 Paper;
const float PI = 3.14159265;
vec3 tx(sampler2D t, float x, float y){ float u = Two > .5 ? (x + 1.) * .5 : x; return texture2D(t, vec2(u, y)).rgb; }
vec3 back(float u, float y){ return Two > .5 ? tx(B, -u, y) : Paper; }
void main(){
  float y = v.y;
  float x = Two > .5 ? v.x * 2. - 1. : v.x;
  float c = C, r = max(R, 1e-4);
  float lift = smoothstep(0., .06, 1. - c);
  vec3 col = x < 0. ? tx(A, x, y) : tx(B, x, y);
  float xe = 2. * c + PI * r - 1.;                 // где оказывается свободный край листа
  // тень от свёрнутой части на то, что под ней
  if (x >= c + r * .2) col *= 1. - .34 * lift * exp(-(x - c - r) / (.09 + r * 1.3));
  if (x < xe)          col *= 1. - .30 * lift * exp((x - xe) / (.07 + r * .8));
  // ещё не поднятая часть листа (лицо)
  if (x >= 0. && x < c) col = tx(A, x, y);
  // обратная сторона: плоская часть поверх
  if (x < c && x >= xe) {
    float u = 2. * c + PI * r - x;
    col = back(u, y) * (.97 - .05 * smoothstep(c - .3, c, x));
  }
  // валик
  if (x >= c && x <= c + r) {
    float s = clamp((x - c) / r, 0., 1.);
    float a2 = PI - asin(s);
    float u = c + r * a2;
    if (u <= 1.) {
      col = back(u, y) * (.86 + .14 * sin(a2));
    } else {
      float a = asin(s); float u1 = c + r * a;
      col = tx(A, u1, y) * (.78 + .22 * cos(a));
    }
  }
  gl_FragColor = vec4(col, 1.);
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
      for (const n of ['A', 'B', 'C', 'R', 'Two', 'Paper']) this.u[n] = gl.getUniformLocation(pr, n);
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
      this.gl = gl;
      this.ok = true;
    } catch (e) {
      console.warn('curl: webgl', e);
      this.ok = false;
    }
  }

  /** A — ранняя страница (разворот), B — поздняя. canvas-снимки одного размера. */
  setup(A, B, two, w, h, paper) {
    const { gl, cv } = this;
    if (cv.width !== A.width || cv.height !== A.height) {
      cv.width = A.width;
      cv.height = A.height;
    }
    cv.style.width = w + 'px';
    cv.style.height = h + 'px';
    gl.viewport(0, 0, cv.width, cv.height);
    [A, B].forEach((src, i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, this.tex[i]);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    });
    gl.uniform1f(this.u.Two, two ? 1 : 0);
    gl.uniform3f(this.u.Paper, paper[0], paper[1], paper[2]);
  }

  /** t: 0 — видна ранняя страница, 1 — поздняя. */
  render(t) {
    const { gl } = this;
    const R0 = 0.2;
    gl.uniform1f(this.u.C, 1 - t);
    gl.uniform1f(this.u.R, R0 * Math.sin(Math.PI * t));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  show() {
    this.cv.hidden = false;
  }

  hide() {
    this.cv.hidden = true;
  }
}
