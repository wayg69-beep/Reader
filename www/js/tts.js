// Озвучка через Web Speech API: читает блоки текста от текущей позиции.
const MAX_CHUNK = 220;

function splitText(text) {
  const out = [];
  const sentences = text.split(/(?<=[.!?…»"])\s+/);
  for (let s of sentences) {
    while (s.length > MAX_CHUNK) {
      let cut = s.lastIndexOf(', ', MAX_CHUNK);
      if (cut < 60) cut = s.lastIndexOf(' ', MAX_CHUNK);
      if (cut < 20) cut = MAX_CHUNK;
      out.push(s.slice(0, cut + 1).trim());
      s = s.slice(cut + 1);
    }
    if (s.trim()) out.push(s.trim());
  }
  return out;
}

export class Tts {
  constructor(reader, { onState, getRate }) {
    this.reader = reader;
    this.onState = onState || (() => {});
    this.getRate = getRate || (() => 1);
    this.state = 'idle';
    this.chunks = [];
    this.i = 0;
    this.supported = 'speechSynthesis' in globalThis && 'SpeechSynthesisUtterance' in globalThis;
  }

  _set(state) {
    this.state = state;
    this.onState(state);
  }

  _load() {
    this.chunks = [];
    for (const item of this.reader.ttsQueue()) {
      for (const t of splitText(item.text)) this.chunks.push({ b: item.b, text: t });
    }
    this.i = 0;
  }

  start() {
    if (!this.supported) return false;
    speechSynthesis.cancel();
    this._load();
    this._set('playing');
    this._speak();
    return true;
  }

  pause() {
    if (this.state !== 'playing') return;
    this._set('paused');
    speechSynthesis.cancel();
  }

  resume() {
    if (this.state !== 'paused') return;
    this._set('playing');
    this._speak();
  }

  toggle() {
    if (this.state === 'idle') return this.start();
    if (this.state === 'playing') return this.pause();
    return this.resume();
  }

  stop() {
    if (this.state === 'idle') return;
    this._set('idle');
    speechSynthesis.cancel();
    this.reader.setReading(-1);
  }

  /** Применить новую скорость «на лету». */
  refresh() {
    if (this.state === 'playing') {
      speechSynthesis.cancel();
      this._speak();
    }
  }

  async _speak() {
    if (this.state !== 'playing') return;
    if (this.i >= this.chunks.length) {
      const ok = await this.reader.nextChapter();
      if (!ok || this.state !== 'playing') return this.stop();
      this._load();
      if (!this.chunks.length) return this.stop();
    }
    const c = this.chunks[this.i];
    this.reader.revealBlock(c.b);
    this.reader.setReading(c.b);
    const u = new SpeechSynthesisUtterance(c.text);
    const lang = this.reader.book?.lang || 'ru';
    u.lang = lang;
    u.rate = this.getRate();
    const voice = speechSynthesis.getVoices().find((v) => v.lang.toLowerCase().startsWith(lang.slice(0, 2).toLowerCase()));
    if (voice) u.voice = voice;
    const mine = this.i;
    u.onend = () => {
      if (this.state !== 'playing' || this.i !== mine) return;
      this.i++;
      this._speak();
    };
    u.onerror = (e) => {
      if (e.error === 'canceled' || e.error === 'interrupted') return;
      this.stop();
    };
    speechSynthesis.speak(u);
  }
}
