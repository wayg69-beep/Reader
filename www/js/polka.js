// Вход в «Полку» прямо из ридера: снимок библиотеки в её облако и кнопка «Добавить в Полку».
import { prefs } from './store.js';

const URL_ = 'https://wamdhzgsintfrawacaft.supabase.co';
// публичный (anon) ключ — тот же, что в самой «Полке»; доступ к данным даёт только вход
const KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6IndhbWRoemdzaW50ZnJhd2FjYWZ0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTE4MDI0MTksImV4cCI6MjEwNzM3ODQxOX0.q1QER9sT67mhD2HWSMvse1YjzE1yXB08FbtTJx1SR7o';

const session = () => prefs.get('polkaSession', null);
export const polkaName = () => session()?.name || '';
export const polkaLogout = () => { prefs.set('polkaSession', null); prefs.set('polkaSent', ''); };

async function auth(grant, body) {
  const r = await fetch(`${URL_}/auth/v1/token?grant_type=${grant}`, {
    method: 'POST',
    headers: { apikey: KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(j.error_description || j.msg || 'HTTP ' + r.status);
    e.status = r.status;
    throw e;
  }
  return { access: j.access_token, refresh: j.refresh_token, exp: Date.now() + (j.expires_in || 3600) * 1000, uid: j.user.id };
}

export async function polkaLogin(name, pass) {
  // так же, как в «Полке»: вместо почты — отпечаток имени
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(name));
  const hash = Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
  try {
    const s = await auth('password', { email: `${hash}@polka.app`, password: pass });
    prefs.set('polkaSession', { ...s, name });
  } catch (e) {
    throw new Error(e.status === 400 ? 'Неверное имя или пароль' : 'Не удалось войти: ' + e.message);
  }
}

let refreshing = null;
async function fresh() {
  const s = session();
  if (!s) throw new Error('Сначала войди в Полку: Настройки → Полка');
  if (s.exp - Date.now() > 60000) return s;
  refreshing ||= auth('refresh_token', { refresh_token: s.refresh })
    .then((n) => { const v = { ...n, name: s.name }; prefs.set('polkaSession', v); return v; })
    .catch((e) => {
      if (e.status === 400 || e.status === 401) { polkaLogout(); throw new Error('Вход в Полку истёк — войди ещё раз'); }
      throw e;
    })
    .finally(() => { refreshing = null; });
  return refreshing;
}

async function send(path, s, body, headers = {}) {
  const r = await fetch(URL_ + path, {
    method: 'POST',
    headers: { apikey: KEY, Authorization: 'Bearer ' + s.access, 'Content-Type': 'application/json', ...headers },
    body,
  });
  if (!r.ok) throw new Error('Полка не приняла данные (' + r.status + ')');
}

/** Снимок библиотеки этого устройства: «Полка» заберёт его сама, хоть на другом устройстве. */
export async function uploadSnapshot(device, books, force) {
  if (!session()) return false;
  const body = JSON.stringify({ v: 1, device, books });
  const mark = `${device}:${body.length}:${[...body].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 0)}`;
  if (!force && prefs.get('polkaSent', '') === mark) return true;
  const s = await fresh();
  await send(`/storage/v1/object/backups/${s.uid}/reader-${encodeURIComponent(device)}.json`, s, body, { 'x-upsert': 'true' });
  prefs.set('polkaSent', mark);
  return true;
}

/** Кладёт карточку во «входящие» Полки: она добавит её, даже если раньше карточку удаляли. */
export async function sendCard(payload) {
  const s = await fresh();
  await send('/rest/v1/inbox', s, JSON.stringify({ user_id: s.uid, payload }), { Prefer: 'return=minimal' });
}
