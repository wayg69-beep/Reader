// Морозный узор для обложек: у каждой книги свой, получается из названия.
function rng(seed) {
  let h = 2166136261;
  for (const c of seed) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  return () => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; return ((h >>> 0) % 100000) / 100000; };
}
const cache = new Map();
export function frostUrl(seed) {
  if (cache.has(seed)) return cache.get(seed);
  const r = rng(seed + '❄');
  const W = 200, H = 300;
  let d = '';
  const P = (n) => n.toFixed(1);
  const line = (x1, y1, x2, y2) => { d += `M${P(x1)} ${P(y1)}L${P(x2)} ${P(y2)}`; };
  function fern(x, y, a, len, depth, spread) {
    const x2 = x + Math.cos(a) * len, y2 = y + Math.sin(a) * len;
    line(x, y, x2, y2);
    if (depth <= 0 || len < 7) return;
    for (const t of [0.3, 0.52, 0.74]) {
      const bx = x + (x2 - x) * t, by = y + (y2 - y) * t;
      const sp = spread * (0.85 + r() * 0.3), bl = len * (0.46 - t * 0.2) * (0.85 + r() * 0.3);
      if (r() > 0.12) fern(bx, by, a + sp, bl, depth - 1, spread);
      if (r() > 0.12) fern(bx, by, a - sp, bl, depth - 1, spread);
    }
    if (r() > 0.4) fern(x2, y2, a + (r() - 0.5) * 0.5, len * 0.3, depth - 1, spread);
  }
  const corners = [[0, 0, 0.78], [W, 0, 2.36], [0, H, -0.78], [W, H, -2.36]];
  const pick = corners.slice().sort(() => r() - 0.5).slice(0, 2 + (r() > 0.55 ? 1 : 0));
  let haze = '';
  pick.forEach(([cx, cy, base], i) => {
    const n = 3 + Math.floor(r() * 3), reach = 55 + r() * 50;
    for (let k = 0; k < n; k++) {
      const a = base + (k - (n - 1) / 2) * (0.45 + r() * 0.2) + (r() - 0.5) * 0.2;
      fern(cx, cy, a, reach * (0.7 + r() * 0.5), 3, 0.9 + r() * 0.35);
    }
    haze += `<circle cx='${cx}' cy='${cy}' r='${P(reach * 1.1)}' fill='url(%23h${i})'/>`;
  });
  // редкие маленькие снежинки
  const flakes = 2 + Math.floor(r() * 4);
  for (let i = 0; i < flakes; i++) {
    const x = 20 + r() * (W - 40), y = 20 + r() * (H - 40), s = 4 + r() * 6;
    for (let k = 0; k < 3; k++) {
      const a = (k * Math.PI) / 3 + r() * 0.2;
      line(x - Math.cos(a) * s, y - Math.sin(a) * s, x + Math.cos(a) * s, y + Math.sin(a) * s);
    }
  }
  const defs = pick.map((_, i) => `<radialGradient id='h${i}'><stop offset='0' stop-color='white' stop-opacity='.5'/><stop offset='1' stop-color='white' stop-opacity='0'/></radialGradient>`).join('');
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${W} ${H}' preserveAspectRatio='none'><defs>${defs}</defs>${haze}<path d='${d}' fill='none' stroke='white' stroke-opacity='.8' stroke-width='1.1' stroke-linecap='round'/></svg>`;
  const url = `url("data:image/svg+xml,${svg.replace(/#/g, '%23').replace(/"/g, "'")}")`;
  cache.set(seed, url);
  return url;
}
