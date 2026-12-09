// Cihazlar arası senkronizasyon (uçtan uca şifreli).
// Veriler sunucuya yalnızca AES-GCM ile şifrelenmiş olarak gider. Anahtar, senkron şifresinden
// bu cihazda türetilir; sunucu şifreyi de anahtarı da görmez, kayıt adlarını bile göremez.
import { state, setWriteHook, applyRemote, readAll, readOne, STORES, KEYPATH, DEFAULT_SETTINGS } from './db.js';
import { apiBase } from './online.js';

const CFG = 'senkron', DIRTY = 'senkronBekleyen';
const skipMeta = k => String(k).startsWith('senkron');
const ITER = 310000;
const BATCH_BYTES = 900_000, BATCH_ROWS = 40; // sunucu sınırı: istek başına 40 kayıt
const enc = new TextEncoder(), dec = new TextDecoder();

let cfg = null;              // { kasa, api, encKey(b64), auth, idk(b64), seq, aktif, son, hata }
let keys = null;             // { aes: CryptoKey, hmac: CryptoKey }
let dirty = new Map();       // "store\u0001key" -> { s, k, m, d }
let running = null, again = false, pushTimer = null, saveDirtyTimer = null, pollTimer = null;
const metaHandlers = {};     // meta anahtarı -> async fn(value|null)
export function onRemoteMeta(key, fn) { metaHandlers[key] = fn; }

// ------------------------------------------------------------------ yardımcılar
const b64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const b64u = u8 => b64(u8).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const dkey = (s, k) => s + '\u0001' + String(k);
const B32 = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function newKasaKodu() {
  const r = crypto.getRandomValues(new Uint8Array(16));
  let out = '';
  for (let i = 0; i < 16; i++) out += B32[r[i] % 32];
  return out.match(/.{4}/g).join('-');
}
/** Kullanıcının yazdığı kodu biçimlendir; geçersizse '' */
export function kodTemizle(s) {
  const c = String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return /^[A-HJ-NP-Z2-9]{16}$/.test(c) ? c.match(/.{4}/g).join('-') : '';
}

async function deriveKeys(kasa, sifre) {
  const base = await crypto.subtle.importKey('raw', enc.encode(sifre.normalize('NFC')), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('selfdeneme-senkron|' + kasa), iterations: ITER }, base, 512));
  const encRaw = bits.slice(0, 32);
  const rest = bits.slice(32);
  const h = async label => new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array([...enc.encode(label + '|'), ...rest])));
  return { encKey: b64(encRaw), auth: b64u(await h('auth')), idk: b64(await h('id')) };
}
async function importKeys(c) {
  return {
    aes: await crypto.subtle.importKey('raw', unb64(c.encKey), 'AES-GCM', false, ['encrypt', 'decrypt']),
    hmac: await crypto.subtle.importKey('raw', unb64(c.idk), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']),
  };
}
async function recId(s, k) {
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', keys.hmac, enc.encode(s + '\u0001' + JSON.stringify(k))));
  return b64u(sig).slice(0, 32);
}

// ---- kayıt paketleme: JSON (gzip) + ikili görseller
async function gzip(u8) { return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()); }
async function gunzip(u8) { return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()); }

async function pack(obj) {
  const blobs = [];
  const json = JSON.stringify(obj, (k, v) => (v instanceof Blob ? { '\u0000b': blobs.push(v) - 1, t: v.type } : v));
  const jz = await gzip(enc.encode(json));
  const parts = await Promise.all(blobs.map(b => b.arrayBuffer().then(a => new Uint8Array(a))));
  let total = 4 + jz.length; for (const p of parts) total += 4 + p.length;
  const out = new Uint8Array(total); const dv = new DataView(out.buffer);
  let o = 0; dv.setUint32(o, jz.length); o += 4; out.set(jz, o); o += jz.length;
  for (const p of parts) { dv.setUint32(o, p.length); o += 4; out.set(p, o); o += p.length; }
  return out;
}
async function unpack(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let o = 0; const jl = dv.getUint32(o); o += 4;
  const json = dec.decode(await gunzip(u8.subarray(o, o + jl))); o += jl;
  const bins = [];
  while (o < u8.length) { const n = dv.getUint32(o); o += 4; bins.push(u8.slice(o, o + n)); o += n; }
  return JSON.parse(json, (k, v) => (v && typeof v === 'object' && '\u0000b' in v ? new Blob([bins[v['\u0000b']]], { type: v.t || '' }) : v));
}
async function seal(id, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(id) }, keys.aes, await pack(obj)));
  const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
  return b64(out);
}
async function open(id, v) {
  const u = unb64(v);
  const pt = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.subarray(0, 12), additionalData: enc.encode(id) }, keys.aes, u.subarray(12)));
  return await unpack(pt);
}

// ------------------------------------------------------------------ sunucu
class SyncError extends Error { constructor(msg, status = 0, code = '') { super(msg); this.status = status; this.code = code; } }
async function call(path, { method = 'GET', body, kasa = cfg && cfg.kasa, auth = cfg && cfg.auth, api = cfg && cfg.api } = {}) {
  let r;
  try {
    r = await fetch(api.replace(/\/+$/, '') + '/senkron' + path, {
      method, cache: 'no-store',
      headers: { Authorization: `Bearer ${kasa}.${auth}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch { throw new SyncError('Sunucuya ulaşılamadı. İnternet bağlantınızı kontrol edin.', 0, 'ag'); }
  let j = null; try { j = await r.json(); } catch { /* */ }
  if (!r.ok || !j || !j.ok) {
    if (r.status === 404 && !(j && j.code)) throw new SyncError('Sunucu senkronizasyonu desteklemiyor (worker.js güncel değil).', 404, 'surum');
    throw new SyncError((j && j.error) || `Sunucu hatası (${r.status})`, r.status, j && j.code || '');
  }
  return j;
}

// ------------------------------------------------------------------ durum
async function saveCfg() { await applyRemote('meta', [{ key: CFG, value: cfg }], []); emit(); }
function scheduleDirtySave() {
  clearTimeout(saveDirtyTimer);
  saveDirtyTimer = setTimeout(() => { applyRemote('meta', [{ key: DIRTY, value: [...dirty.values()] }], []).catch(() => { }); }, 400);
}
async function flushDirty() { clearTimeout(saveDirtyTimer); await applyRemote('meta', [{ key: DIRTY, value: [...dirty.values()] }], []); }

let lastMsg = '';
function emit() { try { window.dispatchEvent(new CustomEvent('sd:sync', { detail: status() })); } catch { /* */ } }
export function status() {
  return { aktif: !!(cfg && cfg.aktif), kasa: cfg ? cfg.kasa : '', son: cfg ? cfg.son || 0 : 0, hata: cfg ? cfg.hata || '' : '', bekleyen: dirty.size, calisiyor: !!running, mesaj: lastMsg, api: cfg ? cfg.api : '' };
}

function hook(store, ks, deleted) {
  if (!cfg || !cfg.aktif) return;
  const now = Date.now();
  for (const k of ks) {
    if (store === 'meta' && skipMeta(k)) continue;
    dirty.set(dkey(store, k), { s: store, k, m: now, d: !!deleted });
  }
  scheduleDirtySave(); emit();
  clearTimeout(pushTimer); pushTimer = setTimeout(() => syncNow({ quiet: true }), 2500);
}

// ------------------------------------------------------------------ eşitleme
/** Uzak değişiklikleri al, yerel değişiklikleri gönder. onProgress(text) */
export function syncNow(opts = {}) {
  if (!cfg || !cfg.aktif || !keys) return Promise.resolve(false);
  if (running) { again = true; return running; }
  running = (async () => {
    emit();
    let ok = false;
    try {
      do { again = false; await pull(opts.onProgress); await push(opts.onProgress); } while (again);
      cfg.son = Date.now(); cfg.hata = ''; ok = true;
    } catch (e) {
      cfg.hata = e.message || String(e);
      if (e.status === 401 || e.status === 403) cfg.yetkiYok = true;
      if (!opts.quiet) throw e;
    } finally {
      running = null;
      try { await saveCfg(); } catch { /* */ }
    }
    return ok;
  })();
  return running;
}

async function pull(onProgress) {
  let got = 0;
  for (; ;) {
    const j = await call(`/degisiklik?since=${cfg.seq || 0}`);
    const byStore = {};
    const metas = [];
    for (const row of j.rows) {
      let rec;
      try { rec = await open(row.k, row.v); } catch (e) { throw new SyncError('Buluttaki veriler çözülemedi: senkron şifresi farklı olabilir.', 0, 'sifre'); }
      if (!rec || !STORES.includes(rec.s)) continue;
      if (rec.s === 'meta' && skipMeta(rec.k)) continue;
      const dk = dkey(rec.s, rec.k);
      const local = dirty.get(dk);
      if (local && local.m > (rec.m || 0)) continue; // yerel değişiklik daha yeni: onu göndereceğiz
      if (local) dirty.delete(dk);
      const b = byStore[rec.s] || (byStore[rec.s] = { puts: [], dels: [] });
      if (rec.v == null) b.dels.push(rec.k); else b.puts.push(rec.v);
      if (rec.s === 'meta') metas.push(rec);
      got++;
    }
    for (const [s, b] of Object.entries(byStore)) await applyRemote(s, b.puts, b.dels);
    for (const rec of metas) {
      if (rec.k === 'settings') state.settings = { ...DEFAULT_SETTINGS, ...(rec.v ? rec.v.value : {}) };
      const h = metaHandlers[rec.k]; if (h) { try { await h(rec.v ? rec.v.value : null); } catch (e) { console.warn(e); } }
    }
    cfg.seq = j.next;
    await saveCfg(); scheduleDirtySave();
    if (j.rows.length) {
      onProgress && onProgress(`${got} kayıt alındı`);
      window.dispatchEvent(new CustomEvent('sd:remote', { detail: { n: j.rows.length } }));
      window.dispatchEvent(new Event('sd:data'));
    }
    if (!j.more) break;
  }
  lastMsg = got ? `${got} değişiklik alındı` : lastMsg;
  return got;
}

async function push(onProgress) {
  if (!dirty.size) return 0;
  const items = [...dirty.values()];
  let sent = 0, batch = [], bytes = 0;
  const flush = async () => {
    if (!batch.length) return;
    const r = await call('/yaz', { method: 'POST', body: { rows: batch.map(b => ({ k: b.id, v: b.v })) } });
    // Arada başka cihaz yazmadıysa kendi yazdıklarımızı yeniden indirmeye gerek yok
    if (r.from === (cfg.seq || 0) + 1) cfg.seq = r.to;
    for (const b of batch) { const cur = dirty.get(b.dk); if (cur && cur.m === b.m) dirty.delete(b.dk); }
    sent += batch.length; batch = []; bytes = 0;
    await saveCfg(); scheduleDirtySave();
    onProgress && onProgress(`${sent} / ${items.length} kayıt gönderildi`);
  };
  for (const it of items) {
    const cur = dirty.get(dkey(it.s, it.k));
    if (!cur) continue;
    let val = null;
    if (!cur.d) val = await readOne(it.s, it.k);
    const id = await recId(it.s, it.k);
    const v = await seal(id, { s: it.s, k: it.k, m: cur.m, v: val });
    if (v.length > 1_850_000) { // sunucunun tek kayıt sınırı: bu kayıt eşitlenemez (çok büyük görsel)
      dirty.delete(dkey(it.s, it.k)); cfg.atlanan = (cfg.atlanan || 0) + 1;
      console.warn('Senkron: kayıt çok büyük, atlandı', it.s, it.k);
      continue;
    }
    batch.push({ id, v, dk: dkey(it.s, it.k), m: cur.m }); bytes += v.length;
    if (bytes >= BATCH_BYTES || batch.length >= BATCH_ROWS) await flush();
  }
  await flush();
  await flushDirty();
  if (sent) lastMsg = `${sent} değişiklik gönderildi`;
  return sent;
}

/** Bu cihazdaki bütün kayıtları gönderilecekler listesine ekle (ilk bağlanmada). m=0: bulutta daha yeni bir sürüm varsa o kazanır. */
async function markAllLocal(m = 0) {
  for (const s of STORES) {
    const all = await readAll(s);
    for (const r of all) {
      const k = r[KEYPATH[s]];
      if (s === 'meta' && skipMeta(k)) continue;
      const dk = dkey(s, k);
      if (!dirty.has(dk)) dirty.set(dk, { s, k, m, d: false });
    }
  }
  await flushDirty();
}

// ------------------------------------------------------------------ hesap işlemleri
/** Yeni senkron hesabı oluştur ve bu cihazı bağla */
export async function createAccount(sifre, api = apiBase()) {
  const kasa = newKasaKodu();
  const d = await deriveKeys(kasa, sifre);
  await call('/kasa', { method: 'POST', kasa, auth: d.auth, api });
  cfg = { kasa, api, ...d, seq: 0, aktif: true, son: 0, hata: '', yetkiYok: false };
  keys = await importKeys(cfg);
  await saveCfg();
  await markAllLocal(Date.now());
  return kasa;
}

/** Var olan hesaba bağlan. Kod/şifre yanlışsa hata atar. */
export async function joinAccount(kasaKod, sifre, { api = apiBase(), wipeLocal = null } = {}) {
  const kasa = kodTemizle(kasaKod);
  if (!kasa) throw new SyncError('Senkron kodu 16 karakter olmalı (ör. ABCD-EFGH-JKLM-NPQR).');
  const d = await deriveKeys(kasa, sifre);
  const info = await call('/durum', { kasa, auth: d.auth, api });
  if (wipeLocal) await wipeLocal();
  cfg = { kasa, api, ...d, seq: 0, aktif: true, son: 0, hata: '', yetkiYok: false };
  keys = await importKeys(cfg);
  await saveCfg();
  await markAllLocal(0);
  return info;
}

/** Şifreyi doğrula (yeniden bağlanırken) */
export async function reauth(sifre) {
  const d = await deriveKeys(cfg.kasa, sifre);
  await call('/durum', { auth: d.auth });
  Object.assign(cfg, d, { hata: '', yetkiYok: false, aktif: true });
  keys = await importKeys(cfg);
  await saveCfg();
}

export async function serverInfo() { return await call('/durum'); }

/** Bu cihazda senkronu kapat (yerel veriler kalır, buluttaki veriler kalır) */
export async function disconnect() {
  cfg = null; keys = null; dirty.clear();
  await applyRemote('meta', [], [CFG, DIRTY]);
  emit();
}

/** Buluttaki bütün verileri ve hesabı sil, bu cihazı ayır */
export async function deleteAccount() {
  await call('/kasa', { method: 'DELETE' });
  await disconnect();
}

// ------------------------------------------------------------------ başlatma
export async function initSync() {
  const c = await readOne('meta', CFG);
  const d = await readOne('meta', DIRTY);
  cfg = c ? c.value : null;
  dirty = new Map();
  if (d && Array.isArray(d.value)) for (const x of d.value) dirty.set(dkey(x.s, x.k), x);
  if (cfg && cfg.aktif) { try { keys = await importKeys(cfg); } catch { cfg.aktif = false; } }
  setWriteHook(hook);
  const tick = () => { if (cfg && cfg.aktif && !cfg.yetkiYok && document.visibilityState === 'visible' && navigator.onLine !== false) syncNow({ quiet: true }); };
  document.addEventListener('visibilitychange', tick);
  window.addEventListener('online', tick);
  clearInterval(pollTimer); pollTimer = setInterval(tick, 45000);
  // Sayfa kapanırken bekleyen listeyi kaydet
  window.addEventListener('pagehide', () => { flushDirty().catch(() => { }); });
  emit();
  tick();
}
export { SyncError };
