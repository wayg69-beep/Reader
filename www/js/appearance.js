// Оформление приложения: тема (светлая/тёмная), два цвета (оттенок + яркость), снег.
export const PRESETS = [
  { id: 'ice', name: 'Лёд', h1: 212, l1: 60, h2: 268, l2: 64 },
  { id: 'dusk', name: 'Закат', h1: 14, l1: 60, h2: 335, l2: 62 },
  { id: 'forest', name: 'Хвоя', h1: 152, l1: 46, h2: 190, l2: 52 },
  { id: 'lilac', name: 'Сирень', h1: 272, l1: 64, h2: 322, l2: 64 },
  { id: 'gold', name: 'Янтарь', h1: 36, l1: 54, h2: 8, l2: 58 },
];
export const LOOK_DEFAULTS = {
  uiHue1: 212, uiLit1: 60, uiHue2: 268, uiLit2: 64, uiPreset: 'ice',
  uiSnowCaps: false, uiSnowFall: false, uiSnowRead: false, uiSnowDens: 60, uiTintOn: true, uiTint: 60, uiCovSat: 50, uiCovLit: 76, uiCovFrost: true, uiBgLit: 55, uiBgSat: 55,
};

const mq = window.matchMedia ? matchMedia('(prefers-color-scheme: dark)') : null;
export function resolveTheme(S) {
  if (S.uiTheme === 'light' || S.uiTheme === 'dark') return S.uiTheme;
  return mq && !mq.matches ? 'light' : 'dark';
}
const hsl = (h, s, l, a) => `hsl(${h} ${s}% ${l}%${a == null ? '' : ' / ' + a}`.replace(/$/, ')');
export const accentOf = (h, l) => hsl(h, 88, l);

let last = null;
export function applyLook(S) {
  last = S;
  const root = document.documentElement;
  const theme = resolveTheme(S);
  root.dataset.theme = theme;
  const h1 = +S.uiHue1, l1 = +S.uiLit1, h2 = +S.uiHue2, l2 = +S.uiLit2;
  const st = root.style;
  st.setProperty('--h1', h1);
  st.setProperty('--h2', h2);
  st.setProperty('--accent', accentOf(h1, l1));
  st.setProperty('--accent2', accentOf(h2, l2));
  st.setProperty('--accent-fg', l1 > 66 ? '#0b1020' : '#fff');
  st.setProperty('--glow', hsl(h1, 90, l1, 0.5));
  st.setProperty('--grad', `linear-gradient(135deg, ${accentOf(h1, l1)}, ${accentOf(h2, l2)})`);
  const k = S.uiTintOn === false ? 0 : Math.min(1, Math.max(0, (+S.uiTint || 0) / 100));
  const lp = (a, b) => Math.round(a + (b - a) * k);
  const bl = Math.min(100, Math.max(0, +S.uiBgLit)) / 100, bs = S.uiTintOn === false ? 18 : Math.min(100, Math.max(0, +S.uiBgSat));
  if (theme === 'dark') {
    st.setProperty('--ui-bg', `hsl(${h2} ${Math.round(18 + bs * 0.62)}% ${Math.round(4 + bl * 30)}%)`);
    st.setProperty('--ui-card', `hsl(${h2} ${lp(30, 55)}% ${lp(14, 20)}%)`);
    st.setProperty('--glass-strong', `hsl(${h2} ${lp(40, 70)}% ${lp(14, 22)}% / .20)`);
    st.setProperty('--glass', `hsl(${h2} ${lp(40, 70)}% ${lp(24, 34)}% / .24)`);
    st.setProperty('--modal-dim', `hsl(${h2} ${lp(30, 70)}% ${lp(4, 7)}% / ${(0.16 + 0.12 * k).toFixed(2)})`);
    st.setProperty('--modal-glass', `hsl(${h2} ${lp(45, 70)}% ${lp(13, 20)}% / ${(0.40 + 0.08 * k).toFixed(2)})`);
  } else {
    st.setProperty('--ui-bg', `hsl(${h2} ${Math.round(25 + bs * 0.6)}% ${Math.round(78 + bl * 20)}%)`);
    st.setProperty('--ui-card', `hsl(${h2} ${lp(30, 90)}% ${lp(99, 96)}%)`);
    st.setProperty('--glass-strong', `hsl(${h2} ${lp(40, 90)}% ${lp(98, 94)}% / .30)`);
    st.setProperty('--glass', `hsl(${h2} ${lp(40, 90)}% ${lp(98, 96)}% / .34)`);
    st.setProperty('--modal-dim', `hsl(${h2} ${lp(20, 60)}% ${lp(30, 24)}% / ${(0.10 + 0.08 * k).toFixed(2)})`);
    st.setProperty('--modal-glass', `hsl(${h2} ${lp(40, 80)}% ${lp(88, 80)}% / .5)`);
  }
  const cs = +S.uiCovSat, cl = +S.uiCovLit;
  st.setProperty('--cov-s', cs);
  st.setProperty('--cov-l', cl);
  st.setProperty('--cov-ink', cl >= 58 ? Math.max(14, cl - 54) : 94);
  root.dataset.frost = S.uiCovFrost ? '1' : '0';
  root.dataset.snowcaps = S.uiSnowCaps ? '1' : '0';
  snow.set(!!S.uiSnowFall, S.uiSnowRead, S.uiSnowDens);
  return theme;
}
if (mq) mq.addEventListener?.('change', () => { if (last && last.uiTheme === 'auto') { applyLook(last); window.dispatchEvent(new Event('lookchange')); } });

// ---------------------------------------------------------------- снегопад
// Дёшево для GPU: заранее нарисованные спрайты, один drawImage на снежинку, ~30 кадров/с.
// Плавно проявляется и гаснет; при чтении идёт только если включено «Снег при чтении».
const snow = (() => {
  let cv = null, ctx = null, raf = 0, on = false, read = false, dens = 0.6, flakes = [], W = 0, H = 0, dpr = 1, tick = 0, poll = 0, shown = false, prev = 0, wind = 0, sprites = null;
  const reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const uiOpen = () => !!document.querySelector('#panel-root .panel.in, #dialog-root .overlay');
  const wanted = () => {
    if (document.hidden) return false;
    const rd = document.getElementById('reader');
    if (!rd || rd.hidden) return true;
    return read || rd.dataset.menu === 'open' || uiOpen();
  };
  function mkSprites() {
    sprites = [];
    for (const [r, soft] of [[2, 0.5], [4, 0.9], [7, 1.6]]) {
      const c = document.createElement('canvas'); c.width = c.height = Math.ceil(r * 4); const x = c.getContext('2d'); const m = c.width / 2;
      const g = x.createRadialGradient(m, m, 0, m, m, r * 1.6);
      g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(Math.max(0.05, 0.55 - soft * 0.3), 'rgba(255,255,255,.9)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      x.fillStyle = g; x.fillRect(0, 0, c.width, c.height); sprites.push(c);
    }
  }
  const make = (any) => {
    const z = Math.random(); // 0 — далеко, 1 — близко
    const k = z < 0.6 ? 0 : z < 0.93 ? 1 : 2;
    const size = [2.2, 4, 9][k] * (0.75 + Math.random() * 0.5);
    return { x: Math.random() * (W + 80) - 40, y: any ? Math.random() * H : -20, k, size, v: [20, 36, 62][k] * (0.8 + Math.random() * 0.5), ph: Math.random() * 6.28, sw: [5, 10, 16][k] * (0.6 + Math.random()), sp: 0.5 + Math.random() * 0.8, a: [0.55, 0.8, 0.55][k] * (0.7 + Math.random() * 0.3) };
  };
  function size() {
    dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    W = innerWidth; H = Math.max(innerHeight, parseFloat(document.documentElement.style.getPropertyValue('--full-h')) || 0);
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    fit();
  }
  function fit() {
    const n = Math.round(Math.min(110, Math.max(20, (W * H) / 11000)) * (0.25 + dens * 1.1));
    while (flakes.length < n) flakes.push(make(true));
    flakes.length = n;
  }
  function frame(t) {
    raf = requestAnimationFrame(frame);
    if (t - prev < 33) return;
    const dt = Math.min(0.06, (t - prev) / 1000 || 0.033); prev = t;
    if (!(++tick % 10)) {
      const w = wanted();
      if (w !== shown) { shown = w; cv.style.opacity = w ? '1' : '0'; }
      if (!w && !shown && cv.dataset.off && performance.now() - +cv.dataset.off > 900) { stopLoop(); return; }
      if (!w && !cv.dataset.off) cv.dataset.off = String(performance.now());
      if (w) delete cv.dataset.off;
    }
    wind = Math.sin(t / 4200) * 14;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    for (const f of flakes) {
      f.y += f.v * dt; f.ph += dt * f.sp;
      f.x += wind * dt * (0.4 + f.k * 0.4);
      if (f.y > H + 20) { Object.assign(f, make(false)); }
      if (f.x > W + 40) f.x = -40; else if (f.x < -40) f.x = W + 40;
      const x = f.x + Math.sin(f.ph) * f.sw;
      const s = f.size * 2.4;
      ctx.globalAlpha = f.a;
      ctx.drawImage(sprites[f.k], x - s / 2, f.y - s / 2, s, s);
    }
    ctx.globalAlpha = 1;
  }
  function startLoop() {
    if (!on || reduce) return;
    if (!wanted()) return;
    if (!raf) { cv.style.display = ''; prev = 0; raf = requestAnimationFrame(frame); }
    if (!shown) { shown = true; requestAnimationFrame(() => (cv.style.opacity = '1')); }
    delete cv.dataset.off;
  }
  function stopLoop() { cancelAnimationFrame(raf); raf = 0; shown = false; if (ctx) ctx.clearRect(0, 0, cv.width, cv.height); if (cv) { cv.style.display = 'none'; cv.style.opacity = '0'; } }
  return {
    set(v, rd, d) {
      read = !!rd;
      const nd = Math.min(1, Math.max(0.1, (+d || 60) / 100));
      if (nd !== dens) { dens = nd; if (cv) fit(); }
      if (v === on) return;
      on = v;
      if (on) {
        if (!cv) {
          cv = document.createElement('canvas'); cv.id = 'snow'; cv.setAttribute('aria-hidden', 'true');
          cv.style.opacity = '0'; document.body.append(cv); ctx = cv.getContext('2d'); mkSprites();
          addEventListener('resize', () => cv && size());
        }
        size(); startLoop();
        poll = setInterval(startLoop, 400);
      } else { clearInterval(poll); stopLoop(); }
    },
  };
})();
