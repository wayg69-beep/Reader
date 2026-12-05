// Хранение и доступ к настройкам: общие значения + активный профиль.
import { prefs } from './store.js';
import { GLOBAL_DEFAULTS, PROFILE_DEFAULTS, makeProfiles } from './settings.js';

const merge = (base, over) => {
  if (over == null || typeof over !== 'object' || Array.isArray(over)) return over === undefined ? base : over;
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const k of Object.keys(over)) {
    out[k] = base && typeof base[k] === 'object' && !Array.isArray(base[k]) && base[k] !== null ? merge(base[k], over[k]) : over[k];
  }
  return out;
};

class Config {
  constructor() {
    this.load(prefs.get('cfg2', null));
  }

  load(saved) {
    this.g = merge(structuredClone(GLOBAL_DEFAULTS), saved?.g);
    const defaults = makeProfiles();
    this.profiles = defaults.map((p, i) => merge(p, saved?.profiles?.[i]));
    // v3: яркость стала настоящей яркостью устройства, 0 = системная; старые значения сбрасываем
    if (saved && !(saved.v >= 3)) for (const p of this.profiles) p.brightness = 0;
    this.g.profileCount = Math.min(6, Math.max(1, this.g.profileCount | 0 || 4));
    delete this.g.ttsRate;
    this.g.profile = Math.min(Math.max(0, this.g.profile | 0), this.profiles.length - 1);
  }

  get profile() {
    return this.profiles[this.g.profile];
  }

  effective() {
    return { ...this.g, ...this.profile };
  }

  _target(key) {
    if (key.startsWith('styles.') || key in PROFILE_DEFAULTS) return this.profile;
    return this.g;
  }

  get(key) {
    let o = this._target(key);
    for (const part of key.split('.')) o = o?.[part];
    return o;
  }

  set(key, value) {
    const parts = key.split('.');
    let o = this._target(key);
    for (const part of parts.slice(0, -1)) o = o[part];
    o[parts.at(-1)] = value;
  }

  save() {
    prefs.set('cfg2', { v: 3, g: this.g, profiles: this.profiles });
  }

  exportJson() {
    return JSON.stringify({ app: 'alreader-web', version: 3, v: 3, g: this.g, profiles: this.profiles }, null, 1);
  }

  importJson(text) {
    const data = JSON.parse(text);
    if (!data || typeof data !== 'object' || !data.g || !Array.isArray(data.profiles)) throw new Error('Это не файл настроек AlReader Web');
    this.load(data);
    this.save();
  }

  reset() {
    this.load(null);
    this.save();
  }
}

export const cfg = new Config();
