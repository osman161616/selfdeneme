// Anonim kullanım sayacı.
// Gönderilenler: tarayıcıya özgü rastgele bir kimlik, ilk açılış günü ve günlük işlem sayıları
// (ör. "bugün 2 deneme, 1 optik okuma"), ayrıca kaba bilgiler: kullanım türü (deneme/lisans/ücretsiz),
// öğrenci sayısı aralığı (ör. 31-50) ve lisans planı. Öğrenci, soru, sınav, kurum ya da kişi bilgisi gönderilmez.
// Ayarlar > Kullanım istatistiği'nden kapatılabilir.
import { API_DEFAULT } from './config.js';

export const OLAYLAR = ['acilis', 'soru', 'odev', 'deneme', 'optik', 'online', 'karne', 'sinir', 'lisans_sayfa', 'siparis', 'ornek'];
const K_ID = 'sd-olcum-id', K_ILK = 'sd-olcum-ilk', K_SAY = 'sd-olcum', K_KAPALI = 'sd-olcum-kapali', K_SON = 'sd-olcum-son';
const SAKLA_GUN = 14;

let bilgi = () => ({});
export function setOlcumBilgi(fn) { bilgi = fn; }

const ls = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* */ } },
};
function bugun() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function kimlik() {
  let id = ls.get(K_ID);
  if (!id || !/^[A-Za-z0-9_-]{16,32}$/.test(id)) {
    const b = crypto.getRandomValues(new Uint8Array(16));
    id = btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    ls.set(K_ID, id);
  }
  if (!ls.get(K_ILK)) ls.set(K_ILK, bugun());
  return id;
}
function oku() { try { const o = JSON.parse(ls.get(K_SAY) || '{}'); return o && typeof o === 'object' ? o : {}; } catch { return {}; } }
function yaz(o) {
  const gunler = Object.keys(o).sort();
  while (gunler.length > SAKLA_GUN) delete o[gunler.shift()];
  ls.set(K_SAY, JSON.stringify(o));
}

export function olcumAcik() { return ls.get(K_KAPALI) !== '1'; }
export function setOlcumAcik(acik) {
  if (acik) ls.del(K_KAPALI);
  else { ls.set(K_KAPALI, '1'); ls.del(K_SAY); }
}

/** Bir işlemi say. Hata atmaz, ağa çıkmaz. */
export function say(olay, n = 1) {
  try {
    if (!olcumAcik() || !OLAYLAR.includes(olay)) return;
    kimlik();
    const o = oku(), g = bugun();
    const d = o[g] || (o[g] = {});
    d[olay] = Math.min(100000, (d[olay] || 0) + Math.max(1, Math.round(n) || 1));
    yaz(o);
  } catch { /* sayaç hiçbir zaman işi bozmamalı */ }
}

function paket(gunler) {
  let b = {};
  try { b = bilgi() || {}; } catch { /* */ }
  return { v: 1, id: kimlik(), ilk: ls.get(K_ILK), m: b.m || '', o: b.o || '', p: b.p || 0, gunler };
}
function adres() {
  try { const s = JSON.parse(localStorage.getItem('sd-olcum-api') || 'null'); if (s) return s; } catch { /* */ }
  return API_DEFAULT;
}

/**
 * Biten günleri gönderir (bugün açık kalır; ertesi açılışta gider).
 * Gönderilen günler yerelden silinir. Ağ hatasında sessizce bekler.
 */
export async function olcumGonder({ bugunDahil = false } = {}) {
  if (!olcumAcik()) return false;
  try {
    const o = oku(), g = bugun();
    const gunler = Object.keys(o).filter(k => k < g || (bugunDahil && k === g)).sort().slice(-7)
      .map(k => ({ g: k, s: o[k] }));
    if (!gunler.length) return false;
    const r = await fetch(adres().replace(/\/+$/, '') + '/olcum', {
      method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(paket(gunler)), keepalive: true,
    });
    if (!r.ok) return false;
    const o2 = oku();
    for (const x of gunler) if (x.g < g) delete o2[x.g];
    yaz(o2);
    ls.set(K_SON, String(Date.now()));
    return true;
  } catch { return false; }
}

export function olcumBaslat() {
  say('acilis');
  setTimeout(() => { olcumGonder(); }, 4000);
}
