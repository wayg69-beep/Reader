// Диагностика: копит журнал событий (листание, снимки, текстуры), показывает его поверх экрана; можно скопировать/сохранить.
const lines = [];
let t0 = performance.now();
let on = false;
let po = null;
let btn = null;
let box = null;
const stamp = () => ((performance.now() - t0) / 1000).toFixed(2).padStart(7);

export const diag = {
  get on() { return on; },
  log(s) {
    if (!on) return;
    for (const l of String(s).split('\n')) lines.push(`${stamp()}  ${l}`);
    while (lines.length > 1500) lines.shift();
    if (box?.isConnected) this._paint();
  },
  set(v, header) {
    if (v === on) return;
    on = v;
    if (on) {
      t0 = performance.now();
      this._btn();
      try {
        po = new PerformanceObserver((l) => l.getEntries().forEach((e) => { if (e.duration >= 50) this.log(`  долгая задача ${Math.round(e.duration)}мс`); }));
        po.observe({ entryTypes: ['longtask'] });
      } catch { /* нет longtask */ }
      this.log('=== диагностика включена ===');
      if (header) this.log(header());
    } else {
      po?.disconnect();
      btn?.remove(); btn = null;
      box?.remove(); box = null;
    }
  },
  text() { return lines.join('\n'); },
  _btn() {
    if (btn) return;
    btn = document.createElement('button');
    btn.textContent = 'LOG';
    btn.style.cssText = 'position:fixed;right:6px;top:6px;z-index:99998;padding:4px 8px;font:11px monospace;background:rgba(0,0,0,.6);color:#9f9;border:1px solid #9f9;border-radius:6px;opacity:.55';
    btn.addEventListener('click', () => this.show());
    document.body.append(btn);
  },
  show() {
    if (box) return;
    box = document.createElement('div');
    box.style.cssText = 'position:fixed;inset:20px;z-index:99999;display:flex;flex-direction:column;background:rgba(0,0,0,.93);color:#9f9;font:11px/1.35 monospace;border-radius:10px;padding:8px';
    const bar = document.createElement('div');
    bar.style.cssText = 'display:flex;gap:8px;margin-bottom:6px;flex-wrap:wrap';
    const mk = (t, fn) => { const b = document.createElement('button'); b.textContent = t; b.style.cssText = 'padding:8px 12px;font:13px sans-serif;border-radius:6px;border:0;background:#2a5;color:#fff'; b.addEventListener('click', fn); bar.append(b); return b; };
    const note = document.createElement('span');
    note.style.cssText = 'color:#fc6;align-self:center;font:12px sans-serif';
    mk('Копировать', async () => {
      try { await navigator.clipboard.writeText(this.text()); note.textContent = 'Скопировано'; } catch {
        const ta = document.createElement('textarea'); ta.value = this.text(); document.body.append(ta); ta.select();
        try { document.execCommand('copy'); note.textContent = 'Скопировано'; } catch { note.textContent = 'Не удалось — выделите текст вручную'; }
        ta.remove();
      }
    });
    mk('Поделиться', async () => {
      try {
        const f = new File([this.text()], 'foreader-log.txt', { type: 'text/plain' });
        if (navigator.canShare?.({ files: [f] })) await navigator.share({ files: [f] });
        else await navigator.share({ text: this.text() });
      } catch (e) { note.textContent = 'Не вышло: ' + (e?.message || e); }
    });
    mk('Очистить', () => { lines.length = 0; this._paint(); });
    mk('Закрыть', () => { box.remove(); box = null; });
    bar.append(note);
    const pre = document.createElement('pre');
    pre.style.cssText = 'flex:1;margin:0;overflow:auto;white-space:pre-wrap;user-select:text';
    box.append(bar, pre);
    document.body.append(box);
    this._paint();
  },
  _paint() {
    const pre = box?.querySelector('pre');
    if (!pre) return;
    pre.textContent = lines.join('\n');
    pre.scrollTop = pre.scrollHeight;
  },
};
