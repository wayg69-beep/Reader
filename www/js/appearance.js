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
  uiSnowCaps: false, uiSnowFall: false,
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
  root.dataset.snowcaps = S.uiSnowCaps ? '1' : '0';
  snow.set(!!S.uiSnowFall);
  return theme;
}
if (mq) mq.addEventListener?.('change', () => { if (last && last.uiTheme === 'auto') { applyLook(last); window.dispatchEvent(new Event('lookchange')); } });

// ---------------------------------------------------------------- снегопад
const snow = (() => {
  let cv = null, ctx = null, raf = 0, on = false, flakes = [], W = 0, H = 0, dpr = 1, tick = 0, poll = 0;
  const reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const visible = () => {
    if (document.hidden) return false;
    const rd = document.getElementById('reader');
    if (!rd || rd.hidden) return true;
    return rd.dataset.menu === 'open' || !!document.querySelector('#panel-root .panel.in, #dialog-root .overlay');
  };
  function size() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = innerWidth; H = innerHeight;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    const n = Math.round(Math.min(90, Math.max(36, (W * H) / 14000)));
    while (flakes.length < n) flakes.push(make(true));
    flakes.length = n;
  }
  const make = (any) => ({ x: Math.random() * W, y: any ? Math.random() * H : -10, r: 1 + Math.random() * 2.6, v: 18 + Math.random() * 34, ph: Math.random() * 6.28, sw: 8 + Math.random() * 18, a: 0.45 + Math.random() * 0.5 });
  let prev = 0;
  function frame(t) {
    raf = requestAnimationFrame(frame);
    if (t - prev < 33) return; // ~30 кадров/с
    const dt = Math.min(0.06, (t - prev) / 1000 || 0.033); prev = t;
    if (!(++tick % 15) && !visible()) { stopLoop(); return; }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    for (const f of flakes) {
      f.y += f.v * dt; f.ph += dt * 0.9;
      const x = f.x + Math.sin(f.ph) * f.sw;
      if (f.y > H + 8) Object.assign(f, make(false), { x: Math.random() * W });
      const g = ctx.createRadialGradient(x, f.y, 0, x, f.y, f.r * 1.8);
      g.addColorStop(0, `rgba(255,255,255,${f.a})`); g.addColorStop(0.5, `rgba(255,255,255,${f.a * 0.6})`); g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, f.y, f.r * 1.8, 0, 6.283); ctx.fill();
    }
  }
  function startLoop() { if (raf || !on || reduce || !visible()) return; cv.hidden = false; prev = 0; raf = requestAnimationFrame(frame); }
  function stopLoop() { cancelAnimationFrame(raf); raf = 0; if (ctx) ctx.clearRect(0, 0, cv.width, cv.height); if (cv) cv.hidden = true; }
  return {
    set(v) {
      if (v === on) return;
      on = v;
      if (on) {
        if (!cv) {
          cv = document.createElement('canvas'); cv.id = 'snow'; cv.setAttribute('aria-hidden', 'true');
          document.body.append(cv); ctx = cv.getContext('2d');
          addEventListener('resize', () => cv && size());
        }
        size(); startLoop();
        poll = setInterval(startLoop, 600);
      } else { clearInterval(poll); stopLoop(); }
    },
  };
})();
