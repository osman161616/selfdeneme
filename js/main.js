import { initDB, state } from './db.js';
import { $, esc } from './util.js';
import { bus } from './app.js';
import { alertDlg } from './ui.js';
import { initLicense, status as lisansDurum, mergeRemoteLicense } from './license.js';
import { initSync, onRemoteMeta, status as syncDurum } from './sync.js';
import { olcumBaslat, setOlcumBilgi, say } from './olcum.js';

const ICON = {
  panel: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  banka: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M8 4v16"/>',
  kirp: '<path d="M6 2v14a2 2 0 0 0 2 2h14M2 6h14a2 2 0 0 1 2 2v14"/>',
  foto: '<path d="M4 8a2 2 0 0 1 2-2h2l1.5-2h5L16 6h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><circle cx="12" cy="13" r="3.5"/>',
  ogrenciler: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><circle cx="17.5" cy="9" r="2.5"/><path d="M16 14.6c2.6.2 4.6 1.8 5.3 4.4"/>',
  hazirla: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h5"/>',
  sinavlar: '<rect x="4" y="3" width="16" height="18" rx="2"/><circle cx="9" cy="9" r="1.8"/><circle cx="15" cy="9" r="1.8"/><circle cx="9" cy="15" r="1.8"/><circle cx="15" cy="15" r="1.8" fill="currentColor"/>',
  analiz: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  ayarlar: '<circle cx="12" cy="12" r="3.2"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>',
  lisans: '<path d="M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6z"/><path d="M9 12l2 2 4-4"/>',
  rehber: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 19V5M8 7h7"/>',
};

const ROUTES = [
  { id: 'panel', label: 'Panel', mod: () => import('./pages/panel.js') },
  { id: 'banka', label: 'Soru Bankası', mod: () => import('./pages/bank.js') },
  { id: 'kirp', label: 'Soru Kırp', mod: () => import('./pages/crop.js') },
  { id: 'foto', label: 'Fotoğrafla Ekle', mod: () => import('./pages/photo.js') },
  { id: 'ogrenciler', label: 'Öğrenciler', mod: () => import('./pages/students.js') },
  { sep: true },
  { id: 'hazirla', label: 'Ödev ve Deneme', mod: () => import('./pages/homework.js') },
  { id: 'sinavlar', label: 'Sınavlar ve Optik', mod: () => import('./pages/exams.js') },
  { id: 'analiz', label: 'Seviye Analizi', mod: () => import('./pages/analysis.js') },
  { sep: true },
  { id: 'ayarlar', label: 'Ayarlar ve Yedek', mod: () => import('./pages/settings.js') },
  { id: 'lisans', label: 'Lisans', mod: () => import('./pages/license.js') },
  { id: 'rehber', label: 'Rehber', mod: () => import('./pages/guide.js') },
];

function renderNav(cur) {
  $('#nav').innerHTML = ROUTES.map(r => r.sep ? '<div class="sep"></div>' : `<a href="#${r.id}" class="${r.id === cur ? 'on' : ''}" ${r.id === cur ? 'aria-current="page"' : ''}><svg viewBox="0 0 24 24" aria-hidden="true">${ICON[r.id]}</svg>${esc(r.label)}</a>`).join('');
}

function renderFoot() {
  const p = state.persistent;
  $('#side-foot').innerHTML = `<div class="store"><span class="dot ${p ? '' : 'warn'}"></span>${p ? 'Veriler bu tarayıcıda saklanıyor' : 'Geçici mod: veriler kaydedilmiyor'}</div>
  <div style="margin-top:6px">${state.questions.size} soru · ${state.students.size} öğrenci · ${state.exams.size} sınav</div>
  ${lisansFoot()}${syncFoot()}`;
}

function syncFoot() {
  let st; try { st = syncDurum(); } catch { return ''; }
  if (!st.aktif) return '';
  const t = st.hata ? 'Senkron: sorun var' : st.calisiyor ? 'Senkron: eşitleniyor…' : st.bekleyen ? `Senkron: ${st.bekleyen} kayıt bekliyor` : 'Senkron: güncel';
  return `<a href="#ayarlar" class="lic-foot ${st.hata ? 'warn' : ''}" style="margin-top:6px">${esc(t)}</a>`;
}
window.addEventListener('sd:sync', () => renderFoot());
// Başka cihazdan veri gelince: açık bir pencere ya da düzenleme yoksa sayfayı tazele
const PASSIVE = new Set(['panel', 'banka', 'ogrenciler', 'sinavlar', 'analiz', 'lisans']);
let remoteTimer = null;
window.addEventListener('sd:remote', () => {
  clearTimeout(remoteTimer);
  remoteTimer = setTimeout(() => {
    const id = (location.hash || '#panel').slice(1).split('?')[0] || 'panel';
    if (PASSIVE.has(id) && !document.querySelector('.modal-back') && !(document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName))) route();
  }, 600);
});

function lisansFoot() {
  let st; try { st = lisansDurum(); } catch { return ''; }
  const t = st.mode === 'deneme' ? `Ücretsiz deneme: ${st.denemeKalan} gün kaldı`
    : st.mode === 'lisans' ? `Lisans: ${st.count} / ${st.limit} öğrenci`
      : `Ücretsiz sürüm: ${st.count} / ${st.limit} öğrenci`;
  return `<a href="#lisans" class="lic-foot ${st.over ? 'warn' : ''}">${esc(t)}</a>`;
}
window.addEventListener('sd:data', () => renderFoot());
let current = null, renderToken = 0;
async function route() {
  const id = (location.hash || '#panel').slice(1).split('?')[0] || 'panel';
  const r = ROUTES.find(x => x.id === id) || ROUTES[0];
  renderNav(r.id); renderFoot();
  if (r.id === 'lisans') say('lisans_sayfa');
  $('#side').classList.remove('open');
  const main = $('#main');
  const token = ++renderToken;
  try {
    if (current && current.leave) { try { current.leave(); } catch { /* */ } }
    const mod = await r.mod();
    if (token !== renderToken) return;
    current = mod;
    main.innerHTML = '';
    await mod.render(main);
    if (token === renderToken) { document.title = `${r.label} · selfdeneme`; }
  } catch (e) {
    console.error(e);
    main.innerHTML = `<div class="card"><h3>Sayfa açılamadı</h3><p class="muted">${esc(e.message || e)}</p><p><a href="#panel">Panele dön</a></p></div>`;
  }
  renderFoot();
}

bus.rerender = () => route();
bus.foot = renderFoot;

window.addEventListener('hashchange', () => { route(); window.scrollTo(0, 0); });
$('#menu-btn').addEventListener('click', () => $('#side').classList.toggle('open'));
document.addEventListener('click', e => { if (window.innerWidth <= 900 && !e.target.closest('#side') && !e.target.closest('#menu-btn')) $('#side').classList.remove('open'); });
window.addEventListener('unhandledrejection', e => { console.error(e.reason); });

(async () => {
  try { await initDB(); }
  catch (e) { await alertDlg('Yerel veritabanı açılamadı: ' + e.message); }
  try { await initLicense(); } catch (e) { console.error('Lisans okunamadı', e); }
  onRemoteMeta('lisans', mergeRemoteLicense);
  try { await initSync(); } catch (e) { console.error('Senkron başlatılamadı', e); }
  if (!state.persistent) {
    const b = document.createElement('div');
    b.className = 'banner';
    b.innerHTML = '<span><b>Geçici mod.</b> Tarayıcınız yerel depolamaya izin vermiyor (gizli pencere ya da gömülü görünüm olabilir). Çalışabilirsiniz ama sayfa kapanınca veriler silinir; işiniz bitince <a href="#ayarlar">yedek alın</a>.</span>';
    $('#main').before(b);
    b.style.margin = '12px clamp(16px,3.2vw,44px) 0';
  }
  setOlcumBilgi(olcumBilgi);
  route();
  olcumBaslat();
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(e => console.warn('Service worker kaydedilemedi', e));
  }
})();

function olcumBilgi() {
  const st = lisansDurum();
  const n = st.count;
  const o = n === 0 ? '0' : n <= 30 ? '1-30' : n <= 50 ? '31-50' : n <= 100 ? '51-100' : n <= 200 ? '101-200' : n <= 500 ? '201-500' : n <= 1000 ? '501-1000' : '1000+';
  return { m: st.mode, o, p: st.lisans ? st.lisans.p || 0 : 0 };
}
