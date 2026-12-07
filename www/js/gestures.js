// Жесты на сенсорном экране: свайпы, вертикальные свайпы по краям, два пальца, щипок, долгий тап.
const SWIPE_MIN = 55;
const EDGE = 0.07;

export function attachGestures(stage, h) {
  let g = null; // состояние текущего жеста
  let longTimer = 0;

  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  const center = (t) => ({ x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2 });
  const hasLong = () => h.config().longs.some((a) => a !== 'none');

  const syncSelect = () => stage.classList.toggle('no-select', hasLong());
  syncSelect();
  h.syncSelect = syncSelect;
  stage.addEventListener('contextmenu', (e) => {
    if (hasLong()) e.preventDefault();
  });
  stage.addEventListener('selectstart', (e) => {
    if (hasLong()) e.preventDefault();
  });

  stage.addEventListener('touchstart', (e) => {
    clearTimeout(longTimer);
    if (h.blocked?.()) {
      g = null; // идёт выделение маркером: свайпы, долгий тап и щипок не нужны
      return;
    }
    const r = stage.getBoundingClientRect();
    if (e.touches.length === 1) {
      const t = e.touches[0];
      const fx = (t.clientX - r.left) / r.width;
      g = {
        x: t.clientX, y: t.clientY, time: Date.now(), r, multi: false, moved: false,
        edge: fx < EDGE ? 'L' : fx > 1 - EDGE ? 'R' : null, tune: null, long: false, fired: false,
      };
      if (hasLong()) {
        syncSelect();
        longTimer = setTimeout(() => {
          if (g && !g.moved && !g.multi) {
            g.long = true;
            try { getSelection().removeAllRanges(); } catch { /* ignore */ }
            h.fired();
            h.longTap({ fx: (g.x - r.left) / r.width, fy: (g.y - r.top) / r.height });
          }
        }, 520);
      }
    } else if (e.touches.length === 2) {
      const c = center(e.touches);
      g = { ...(g || {}), r, multi: true, d0: dist(e.touches), cx: c.x, cy: c.y, cx0: c.x, cy0: c.y, pinched: false, scale: 1, time: Date.now() };
    }
  }, { passive: true });

  stage.addEventListener('touchmove', (e) => {
    if (!g) return;
    if (e.touches.length === 2 && g.multi) {
      const c = center(e.touches);
      g.cx = c.x;
      g.cy = c.y;
      g.scale = dist(e.touches) / g.d0;
      if (h.config().pinch === 'font' && Math.abs(g.scale - 1) > 0.06) {
        if (!g.pinched) h.pinch('start', 1);
        g.pinched = true;
        h.pinch('move', g.scale);
      }
      return;
    }
    if (e.touches.length !== 1 || g.multi) return;
    const t = e.touches[0];
    const dx = t.clientX - g.x;
    const dy = t.clientY - g.y;
    if (Math.abs(dx) > 12 || Math.abs(dy) > 12) {
      g.moved = true;
      clearTimeout(longTimer);
    }
    if (g.edge && !g.tune && Math.abs(dy) > 14 && Math.abs(dy) > Math.abs(dx) * 1.5) {
      const kind = h.config()[g.edge === 'L' ? 'edgeL' : 'edgeR'];
      if (kind && kind !== 'none') {
        g.tune = kind;
        h.tune(kind, 'start', 0);
      }
    }
    if (g.tune) h.tune(g.tune, 'move', dy / g.r.height);
  }, { passive: true });

  stage.addEventListener('touchend', (e) => {
    clearTimeout(longTimer);
    if (!g || e.touches.length > 0) return;
    const cur = g;
    g = null;
    const t = e.changedTouches[0];
    if (cur.multi) {
      h.fired();
      if (cur.pinched) {
        h.pinch('end', cur.scale);
        return;
      }
      const dx = cur.cx - cur.cx0;
      const dy = cur.cy - cur.cy0;
      if (Math.abs(dx) > SWIPE_MIN && Math.abs(dx) > Math.abs(dy) * 1.4) h.two(dx < 0 ? 'L' : 'R');
      else if (Math.abs(dy) > SWIPE_MIN && Math.abs(dy) > Math.abs(dx) * 1.4) h.two(dy < 0 ? 'U' : 'D');
      return;
    }
    if (cur.tune) {
      h.fired();
      h.tune(cur.tune, 'end', (t.clientY - cur.y) / cur.r.height);
      return;
    }
    if (cur.long) {
      if (e.cancelable) e.preventDefault(); // не даём «долгому тапу» превратиться в клик
      return;
    }
    const dx = t.clientX - cur.x;
    const dy = t.clientY - cur.y;
    if (Date.now() - cur.time > 800) return;
    if (Math.abs(dx) > SWIPE_MIN && Math.abs(dx) > Math.abs(dy) * 1.6) {
      h.fired();
      h.swipe(dx < 0 ? 'L' : 'R');
    } else if (Math.abs(dy) > SWIPE_MIN && Math.abs(dy) > Math.abs(dx) * 1.6 && h.mode() === 'pages') {
      h.fired();
      h.swipe(dy < 0 ? 'U' : 'D');
    }
  }, { passive: false });

  stage.addEventListener('touchcancel', () => {
    clearTimeout(longTimer);
    g = null;
  }, { passive: true });
}
