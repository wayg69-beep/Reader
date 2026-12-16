// Выпадающие списки в стиле стекла: вместо системного окна выбора показываем свою панель под полем.
let pop = null, owner = null;
function close() { if (pop) { pop.remove(); pop = null; owner = null; } }
const ok = (s) => s && s.tagName === 'SELECT' && !s.multiple && !(s.size > 1) && !s.disabled;

function open(s) {
  close();
  owner = s;
  const opts = [...s.options];
  pop = document.createElement('div');
  pop.className = 'gsel-pop';
  pop.setAttribute('role', 'listbox');
  for (const o of opts) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'gsel-opt';
    b.setAttribute('role', 'option');
    b.setAttribute('aria-selected', String(o.selected));
    b.disabled = o.disabled;
    const t = document.createElement('span'); t.textContent = o.textContent; b.append(t);
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      s.value = o.value;
      s.dispatchEvent(new Event('input', { bubbles: true }));
      s.dispatchEvent(new Event('change', { bubbles: true }));
      close();
    });
    pop.append(b);
  }
  document.body.append(pop);
  const r = s.getBoundingClientRect();
  const vw = innerWidth, vh = innerHeight;
  const w = Math.min(vw - 16, Math.max(r.width, 200));
  pop.style.minWidth = w + 'px';
  const below = vh - r.bottom - 12, above = r.top - 12;
  const flip = below < 200 && above > below;
  const maxH = Math.max(140, Math.min(360, flip ? above : below));
  pop.style.maxHeight = maxH + 'px';
  let left = r.right - Math.max(w, pop.offsetWidth);
  if (r.left + Math.max(w, pop.offsetWidth) <= vw - 8) left = r.left;
  left = Math.max(8, Math.min(left, vw - Math.max(w, pop.offsetWidth) - 8));
  pop.style.left = left + 'px';
  if (flip) { pop.style.bottom = vh - r.top + 6 + 'px'; pop.dataset.flip = '1'; } else pop.style.top = r.bottom + 6 + 'px';
  pop.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
}

addEventListener('pointerdown', (e) => {
  const s = e.target.closest?.('select');
  if (ok(s)) e.preventDefault();
  else if (pop && !e.target.closest('.gsel-pop')) close();
}, true);
addEventListener('mousedown', (e) => { if (ok(e.target.closest?.('select'))) e.preventDefault(); }, true);
addEventListener('click', (e) => {
  const s = e.target.closest?.('select');
  if (!ok(s)) return;
  e.preventDefault();
  if (owner === s && pop) close(); else open(s);
}, true);
addEventListener('keydown', (e) => { if (e.key === 'Escape' && pop) { close(); e.stopPropagation(); } }, true);
addEventListener('resize', close);
addEventListener('scroll', (e) => { if (pop && !e.target.closest?.('.gsel-pop')) close(); }, true);
