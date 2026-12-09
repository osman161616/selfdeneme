// Lisans: ilk 90 gün sınırsız deneme, sonra 30 öğrenciye kadar ücretsiz; daha fazlası için yıllık lisans.
// Lisans anahtarı sunucunun gizli anahtarıyla imzalanır; burada açık anahtarla, internete bağlanmadan doğrulanır.
import { state, setStudentGate, getMetaRec, putMetaRec } from './db.js';
import { say } from './olcum.js';
import { normNo } from './util.js';
import { DENEME_GUN, UCRETSIZ_OGRENCI, PLANLAR, LISANS_ACIK_ANAHTAR } from './config.js';

const DAY = 86400000;
const LS = 'sd-lisans';
export const lic = { ilk: 0, token: '', data: null };

export class LisansHatasi extends Error {
  constructor(msg, gerek) { super(msg); this.lisans = true; this.gerek = gerek; say('sinir'); }
}

function b64uToBytes(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '=';
  const bin = atob(s); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u;
}
let pubKey = null;
async function key() {
  if (!pubKey) pubKey = await crypto.subtle.importKey('jwk', { ...LISANS_ACIK_ANAHTAR, ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  return pubKey;
}

/** Lisans anahtarını çöz ve imzasını doğrula. Geçersizse hata atar. */
export async function parseToken(token) {
  token = String(token || '').replace(/\s+/g, '');
  const m = token.match(/^SD1\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/);
  if (!m) throw new Error('Bu bir selfdeneme lisans anahtarı değil. Anahtarı eksiksiz kopyaladığınızdan emin olun.');
  if (!(crypto && crypto.subtle)) throw new Error('Tarayıcınız lisans doğrulamayı desteklemiyor. Siteyi https:// adresinden açın.');
  let ok = false;
  try { ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, await key(), b64uToBytes(m[2]), new TextEncoder().encode(m[1])); } catch { ok = false; }
  if (!ok) throw new Error('Lisans anahtarı doğrulanamadı. Anahtar değiştirilmiş ya da eksik kopyalanmış olabilir.');
  let d;
  try { d = JSON.parse(new TextDecoder().decode(b64uToBytes(m[1]))); } catch { throw new Error('Lisans anahtarı okunamadı.'); }
  if (!d || !d.p || !d.b || !d.s) throw new Error('Lisans anahtarı eksik bilgi içeriyor.');
  return { ...d, token };
}

async function persist() {
  const v = { ilk: lic.ilk, token: lic.token };
  await putMetaRec('lisans', v);
  try { localStorage.setItem(LS, JSON.stringify(v)); } catch { /* */ }
}

export async function initLicense() {
  const a = await getMetaRec('lisans');
  let b = null; try { b = JSON.parse(localStorage.getItem(LS) || 'null'); } catch { /* */ }
  const ilks = [a && a.ilk, b && b.ilk].filter(x => x > 0);
  lic.ilk = ilks.length ? Math.min(...ilks) : Date.now();
  const tokens = [a && a.token, b && b.token].filter(Boolean);
  lic.token = ''; lic.data = null;
  for (const t of tokens) {
    try { const d = await parseToken(t); if (!lic.data || d.s > lic.data.s) { lic.data = d; lic.token = t; } } catch { /* geçersiz anahtar yok sayılır */ }
  }
  await persist();
  setStudentGate(gate);
}

export async function activate(token) {
  const d = await parseToken(token);
  if (Date.parse(d.s) < Date.now()) throw new Error(`Bu lisansın süresi ${fmt(d.s)} tarihinde dolmuş.`);
  if (lic.data && lic.data.s > d.s && lic.data.p >= d.p) throw new Error('Kullandığınız lisans bundan daha kapsamlı ya da daha uzun süreli; değiştirilmedi.');
  lic.data = d; lic.token = d.token;
  await persist();
  window.dispatchEvent(new Event('sd:data'));
  return d;
}

/** Yedekten gelen deneme başlangıcı: daha erkense onu kullan (yedekle yeni bilgisayara geçince deneme yenilenmez) */
export async function adoptTrialStart(ts) {
  ts = Number(ts);
  if (!(ts > Date.UTC(2024, 0, 1)) || ts > Date.now() || ts >= lic.ilk) return false;
  lic.ilk = ts; await persist(); window.dispatchEvent(new Event('sd:data'));
  return true;
}

/** Başka cihazdan senkronla gelen lisans kaydı: en erken deneme başlangıcı ve en kapsamlı anahtar kalır */
export async function mergeRemoteLicense(v) {
  if (!v) return;
  let ch = false;
  if (v.ilk > Date.UTC(2024, 0, 1) && v.ilk < lic.ilk) { lic.ilk = v.ilk; ch = true; }
  if (v.token && v.token !== lic.token) {
    try { const d = await parseToken(v.token); if (!lic.data || d.s > lic.data.s || (d.s === lic.data.s && d.p > lic.data.p)) { lic.data = d; lic.token = v.token; ch = true; } } catch { /* */ }
  }
  if (ch || v.ilk !== lic.ilk || (v.token || '') !== (lic.token || '')) await persist();
  if (ch) window.dispatchEvent(new Event('sd:data'));
}

export async function removeLicense() { lic.data = null; lic.token = ''; await persist(); window.dispatchEvent(new Event('sd:data')); }

const fmt = iso => new Date(iso).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' });
export { fmt as fmtLisansTarih };

/** Kayıtlı (örnek olmayan) öğrenci sayısı */
export function studentCount() { let n = 0; for (const s of state.students.values()) if (!s.ornek) n++; return n; }

/** Şu anki durum */
export function status(now = Date.now()) {
  const denemeBitis = lic.ilk + DENEME_GUN * DAY;
  const d = lic.data;
  const lisansAktif = d && Date.parse(d.b) - DAY <= now && now < Date.parse(d.s);
  const count = studentCount();
  let mode, limit;
  if (lisansAktif) { mode = 'lisans'; limit = d.p; }
  else if (now < denemeBitis) { mode = 'deneme'; limit = Infinity; }
  else { mode = d && now >= Date.parse(d.s) ? 'bitti' : 'ucretsiz'; limit = UCRETSIZ_OGRENCI; }
  // Deneme sürerken alınan lisans, deneme bitince başlar: o arada da sınırsız
  if (!lisansAktif && d && now < Date.parse(d.b) && now < denemeBitis) { mode = 'deneme'; limit = Infinity; }
  return {
    mode, limit, count, over: count > limit,
    denemeBitis, denemeKalan: Math.max(0, Math.ceil((denemeBitis - now) / DAY)),
    lisans: d, lisansKalan: d ? Math.ceil((Date.parse(d.s) - now) / DAY) : null,
  };
}

/** Öğrenci sayısına uyan en küçük plan */
export function suggestedPlan(n = studentCount()) { return PLANLAR.find(p => p.ogrenci >= Math.max(n, UCRETSIZ_OGRENCI + 1)) || PLANLAR[PLANLAR.length - 1]; }

function limitMsg(st, need) {
  const base = st.mode === 'bitti'
    ? `Lisansınızın süresi doldu. Ücretsiz kullanımda en fazla ${UCRETSIZ_OGRENCI} öğrenci kaydedilebilir.`
    : st.mode === 'lisans'
      ? `Lisansınız en fazla ${st.limit} öğrenci içindir.`
      : `Ücretsiz deneme süresi bitti. Ücretsiz kullanımda en fazla ${UCRETSIZ_OGRENCI} öğrenci kaydedilebilir.`;
  return `${base} Bu işlemle öğrenci sayısı ${need} olacaktı. Kayıtlı verilerinizin hepsi duruyor; daha fazla öğrenci için lisans alabilir ya da yükseltebilirsiniz.`;
}

/** db.saveStudents'tan önce: yeni öğrenci sınırı aşacaksa durdur */
function gate(list) {
  const st = status();
  if (st.limit === Infinity) return;
  const seen = new Set();
  let add = 0;
  for (const s of list) { if (s.ornek) continue; const n = normNo(s.no); if (!state.students.has(n) && !seen.has(n)) { seen.add(n); add++; } }
  if (add && st.count + add > st.limit) throw new LisansHatasi(limitMsg(st, st.count + add), st.count + add);
}

/** Sonuç kaydetme ve online yayın gibi işlemlerden önce: kayıtlı öğrenci sayısı sınırın üstündeyse durdur
 *  (yedekten geri yükleme ya da lisans bitişiyle olabilir) */
export function assertWithinLimit(extra = 0) {
  const st = status();
  if (st.limit !== Infinity && st.count + extra > st.limit) throw new LisansHatasi(limitMsg(st, st.count + extra), st.count + extra);
}
