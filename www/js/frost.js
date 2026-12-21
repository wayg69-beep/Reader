// Морозные узоры из готовых картинок (9 штук, общие для всех книг — видеопамять почти не растёт).
// Два угла всегда противоположные, узоры у них разные; всё выбирается по названию книги.
function rnd(seed) {
  let h = 2166136261;
  for (const c of seed) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  return () => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; return ((h >>> 0) % 100000) / 100000; };
}
const N = 9;
const PAIRS = [['tl', 'br'], ['tr', 'bl']];
export function frostEls(seed, mk) {
  const r = rnd(seed + '❄');
  const pair = [...PAIRS[Math.floor(r() * 2)]]; // копия: иначе общий массив переворачивается при каждой отрисовке и узоры «прыгают»
  if (r() > 0.5) pair.reverse();
  const a = 1 + Math.floor(r() * N);
  let b = 1 + Math.floor(r() * (N - 1));
  if (b >= a) b++;
  const sz = 62 + Math.round(r() * 14);
  return [[pair[0], a], [pair[1], b]].map(([c, v]) => mk('i', { class: `frost fv${v} c-${c}`, style: `width:${sz}%` }));
}
