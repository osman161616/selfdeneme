// Fotoğrafla soru ekleme: telefonla çek, köşeleri ayarla, düzelt, bilgileri seç, kaydet.
import { state, saveQuestions, dersList, konuList } from '../db.js';
import { say } from '../olcum.js';
import { esc, $, $$, pickFiles, makeCanvas, trimCanvas, canvasToBlob, LETTERS, todayISO } from '../util.js';
import { toast, progress, guard, alertDlg } from '../ui.js';
import { imageFileToCanvas } from '../omr.js';
import { newQuestion } from '../importers.js';
import { warpQuad, enhanceDocument, rotate90, fitCanvas, detectPaper } from '../photoproc.js';
import { compactImage } from '../pngenc.js';

const P = {
  queue: [],            // bekleyen dosyalar
  photo: null,          // { name, canvas }
  quad: null,           // [[x,y]×4] fotoğraf koordinatlarında: sol üst, sağ üst, sağ alt, sol alt
  result: null,         // düzeltilmiş soru tuvali
  step: 'start',
  belge: true, gray: true,
  ders: '', konu: '', zorluk: '3', cevap: '', yatay: false,
  saved: 0,
};
let cleanup = null;
export function leave() { if (cleanup) cleanup(); cleanup = null; }

export async function render(host) {
  leave();
  if (!P.ders) P.ders = state.settings.dersSirasi[0] || '';
  host.innerHTML = `<div class="page-head"><div><h1>Fotoğrafla Soru Ekle</h1><p>Soruyu telefonla çekin, köşelerini ayarlayın; program görüntüyü düzeltip arka planı beyazlatır. Ders, konu ve cevabını seçip soru bankasına kaydedin.</p></div></div><div id="p-body"></div>`;
  const body = $('#p-body', host);
  if (/paylasim=1/.test(location.hash)) {
    history.replaceState(null, '', location.href.split('#')[0] + '#foto');
    const files = await sharedFiles();
    if (files.length) { P.queue = files.slice(1); return openPhoto(body, files[0]); }
  }
  if (P.step === 'corners' && P.photo) return drawCorners(body);
  if (P.step === 'save' && P.result) return drawSave(body);
  drawStart(body);
}

/** Paylaş menüsünden gelen (service worker'ın önbelleğe koyduğu) fotoğraflar */
async function sharedFiles() {
  try {
    if (!('caches' in window)) return [];
    const c = await caches.open('selfdeneme-paylasilan');
    const out = [];
    for (const k of await c.keys()) {
      const r = await c.match(k); if (!r) continue;
      const b = await r.blob();
      out.push(new File([b], decodeURIComponent(r.headers.get('X-Ad') || 'foto.jpg'), { type: b.type || 'image/jpeg' }));
      await c.delete(k);
    }
    return out;
  } catch { return []; }
}

function drawStart(body) {
  P.step = 'start';
  body.innerHTML = `<div class="card photo-start">
    <div class="photo-actions">
      <button class="btn primary big" id="p-cam"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8a2 2 0 0 1 2-2h2l1.5-2h5L16 6h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><circle cx="12" cy="13" r="3.5"/></svg>Fotoğraf çek</button>
      <button class="btn big" id="p-gal"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/></svg>Galeriden seç</button>
    </div>
    ${P.saved ? `<p class="small" style="text-align:center">Bu oturumda <b>${P.saved}</b> soru kaydedildi · <a href="#banka">Soru bankasında gör</a></p>` : ''}
    <div class="grid g3 photo-tips">
      <div><b>Düz ve aydınlık</b><p class="small muted">Telefonu sayfaya paralel tutun, gölgenizi düşürmeyin. Flaş yerine gün ışığı daha iyidir.</p></div>
      <div><b>Bir sayfada birden çok soru</b><p class="small muted">Sayfanın tamamını çekebilirsiniz; her soruyu ayrı ayrı köşeleriyle seçip kaydedersiniz.</p></div>
      <div><b>PDF'iniz varsa</b><p class="small muted">Bilgisayarda hazırlanmış PDF'lerde <a href="#kirp">Soru Kırp › Otomatik kes</a> çok daha hızlıdır.</p></div>
    </div></div>`;
  $('#p-cam', body).addEventListener('click', guard(() => pick(body, true)));
  $('#p-gal', body).addEventListener('click', guard(() => pick(body, false)));
}

async function pick(body, camera) {
  const files = await pickFiles({ accept: 'image/*', multiple: !camera, capture: camera ? 'environment' : '' });
  if (!files.length) return;
  P.queue = files.slice(1);
  await openPhoto(body, files[0]);
}

async function openPhoto(body, file) {
  const pg = progress('Fotoğraf açılıyor');
  try {
    let c;
    try { c = await imageFileToCanvas(file); } catch { throw new Error('Bu görsel açılamadı. JPEG ya da PNG bir fotoğraf seçin.'); }
    c = fitCanvas(c, 2400);
    P.photo = { name: file.name || 'foto', canvas: c };
    P.quad = detectPaper(c) || insetQuad(c, 0.06);
  } catch (e) { pg.close(); await alertDlg(e.message); return; }
  pg.close();
  drawCorners(body);
}

function insetQuad(c, f) {
  const dx = c.width * f, dy = c.height * f;
  return [[dx, dy], [c.width - dx, dy], [c.width - dx, c.height - dy], [dx, c.height - dy]];
}

function drawCorners(body) {
  leave();
  P.step = 'corners';
  window.scrollTo(0, 0);
  const cv = P.photo.canvas;
  body.innerHTML = `<div class="photo-wrap">
    <div class="photo-stage" id="p-stage">
      <canvas id="p-view"></canvas>
      <svg id="p-svg" class="photo-svg"></svg>
      <div class="photo-loupe" id="p-loupe" hidden><canvas width="140" height="140"></canvas></div>
    </div>
    <div class="card photo-panel">
      <p class="small" style="margin-top:0"><b>Köşeleri sorunun etrafına sürükleyin.</b> Sayfa eğik çekildiyse köşeleri sayfanın gerçek köşelerine getirin; görüntü düzeltilir.</p>
      <div class="row gap-s wrap">
        <button class="btn sm" id="p-rot">↻ Döndür</button>
        <button class="btn sm" id="p-all">Tüm fotoğraf</button>
        <button class="btn sm" id="p-paper">Sayfayı bul</button>
      </div>
      <div class="stack" style="gap:6px;margin-top:12px">
        <label class="check"><input type="checkbox" id="p-belge" ${P.belge ? 'checked' : ''}> Belge görünümü (gölgeyi sil, arka planı beyazlat)</label>
        <label class="check"><input type="checkbox" id="p-gray" ${P.gray ? 'checked' : ''} ${P.belge ? '' : 'disabled'}> Siyah-beyaz (baskı için önerilir)</label>
      </div>
      <div class="row gap" style="margin-top:14px">
        <button class="btn ghost" id="p-cancel">Vazgeç</button>
        <button class="btn primary" id="p-next" style="flex:1">Kırp ve devam ›</button>
      </div>
    </div></div>`;
  const view = $('#p-view', body), svg = $('#p-svg', body), stage = $('#p-stage', body), loupe = $('#p-loupe', body);
  const lctx = loupe.querySelector('canvas').getContext('2d');
  view.width = cv.width; view.height = cv.height;
  view.getContext('2d').drawImage(cv, 0, 0);
  const sc = () => view.clientWidth / cv.width;
  const draw = () => {
    const s = sc();
    svg.setAttribute('viewBox', `0 0 ${view.clientWidth} ${view.clientHeight}`);
    svg.style.width = view.clientWidth + 'px'; svg.style.height = view.clientHeight + 'px';
    svg.style.left = view.offsetLeft + 'px'; svg.style.top = view.offsetTop + 'px';
    const pts = P.quad.map(([x, y]) => [x * s, y * s]);
    const W = view.clientWidth, H = view.clientHeight;
    svg.innerHTML = `<path class="shade" fill-rule="evenodd" d="M0 0H${W}V${H}H0Z M${pts.map(p => p.join(' ')).join(' L')}Z"/>
      <polygon class="edge" points="${pts.map(p => p.join(',')).join(' ')}"/>
      ${pts.map((p, i) => `<g class="handle" data-i="${i}"><circle cx="${p[0]}" cy="${p[1]}" r="26" class="hit"/><circle cx="${p[0]}" cy="${p[1]}" r="11" class="dot"/></g>`).join('')}`;
  };
  const ro = new ResizeObserver(draw); ro.observe(view);
  cleanup = () => ro.disconnect();
  let drag = -1;
  const toImg = e => { const r = view.getBoundingClientRect(); const s = cv.width / r.width; return [Math.max(0, Math.min(cv.width, (e.clientX - r.left) * s)), Math.max(0, Math.min(cv.height, (e.clientY - r.top) * s))]; };
  const showLoupe = (pt, e) => {
    loupe.hidden = false;
    const r = stage.getBoundingClientRect();
    loupe.style.left = (e.clientX - r.left < r.width / 2 ? r.width - 152 : 12) + 'px';
    lctx.fillStyle = '#fff'; lctx.fillRect(0, 0, 140, 140);
    const half = 70 / (sc() * 2.5); // ekrandakinin 2,5 katı büyütme
    lctx.drawImage(cv, pt[0] - half, pt[1] - half, half * 2, half * 2, 0, 0, 140, 140);
    lctx.strokeStyle = '#c8264f'; lctx.lineWidth = 2; lctx.beginPath(); lctx.moveTo(70, 50); lctx.lineTo(70, 90); lctx.moveTo(50, 70); lctx.lineTo(90, 70); lctx.stroke();
  };
  svg.addEventListener('pointerdown', e => {
    const g = e.target.closest('.handle');
    if (g) drag = +g.dataset.i;
    else {
      // en yakın köşeyi tuttur
      const p = toImg(e); let bi = 0, bd = Infinity;
      P.quad.forEach((q, i) => { const d = Math.hypot(q[0] - p[0], q[1] - p[1]); if (d < bd) { bd = d; bi = i; } });
      if (bd * sc() > 70) return;
      drag = bi;
    }
    e.preventDefault(); svg.setPointerCapture(e.pointerId);
    const p = toImg(e); P.quad[drag] = p; draw(); showLoupe(p, e);
  });
  svg.addEventListener('pointermove', e => { if (drag < 0) return; const p = toImg(e); P.quad[drag] = p; draw(); showLoupe(p, e); });
  const end = () => { drag = -1; loupe.hidden = true; };
  svg.addEventListener('pointerup', end); svg.addEventListener('pointercancel', end);

  $('#p-rot', body).addEventListener('click', () => { P.photo.canvas = rotate90(cv); P.quad = detectPaper(P.photo.canvas) || insetQuad(P.photo.canvas, 0.06); drawCorners(body); });
  $('#p-all', body).addEventListener('click', () => { P.quad = insetQuad(cv, 0); draw(); });
  $('#p-paper', body).addEventListener('click', () => { const q = detectPaper(cv); if (q) { P.quad = q; draw(); } else toast('Sayfanın kenarları bulunamadı; köşeleri elle ayarlayın.', 'warn'); });
  $('#p-belge', body).addEventListener('change', e => { P.belge = e.target.checked; $('#p-gray', body).disabled = !P.belge; });
  $('#p-gray', body).addEventListener('change', e => { P.gray = e.target.checked; });
  $('#p-cancel', body).addEventListener('click', () => { P.photo = null; P.result = null; P.queue = []; drawStart(body); });
  $('#p-next', body).addEventListener('click', guard(async () => {
    const pg = progress('Görüntü düzeltiliyor');
    try {
      await new Promise(r => setTimeout(r, 30));
      let out = warpQuad(cv, orderQuad(P.quad), 1600);
      if (P.belge) enhanceDocument(out, { gray: P.gray });
      out = trimCanvas(out, 10, P.belge ? 245 : 235);
      P.result = out;
      P.yatay = out.width / out.height > 2.4;
    } catch (e) { pg.close(); await alertDlg('Görüntü düzeltilemedi: ' + e.message); return; }
    pg.close();
    drawSave(body);
  }));
}

/** Kullanıcı köşeleri çapraz sürüklediyse sıralamayı düzelt (sol üst, sağ üst, sağ alt, sol alt) */
function orderQuad(q) {
  const cx = q.reduce((a, p) => a + p[0], 0) / 4, cy = q.reduce((a, p) => a + p[1], 0) / 4;
  const s = q.slice().sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
  // atan2 sırası: sol üstten başlayarak saat yönü olacak şekilde döndür
  let k = 0, best = Infinity; s.forEach((p, i) => { const v = p[0] + p[1]; if (v < best) { best = v; k = i; } });
  return [0, 1, 2, 3].map(i => s[(k + i) % 4]);
}

function drawSave(body) {
  leave();
  P.step = 'save';
  window.scrollTo(0, 0);
  const dl = dersList();
  body.innerHTML = `<div class="photo-wrap save">
    <div class="photo-result"><div class="photo-result-in" id="p-res"></div></div>
    <div class="card photo-panel"><div class="stack">
      <label class="fld"><span>Ders</span><input id="p-d" list="p-dl" value="${esc(P.ders)}"><datalist id="p-dl">${dl.map(d => `<option value="${esc(d)}">`).join('')}</datalist></label>
      <label class="fld"><span>Konu</span><input id="p-k" list="p-kl" value="${esc(P.konu)}" placeholder="ör. Üslü İfadeler"><datalist id="p-kl">${konuList(P.ders).map(d => `<option value="${esc(d)}">`).join('')}</datalist></label>
      <div class="fld"><span>Zorluk <small>(1 kolay · 5 zor)</small></span><div class="seg" id="p-z">${[1, 2, 3, 4, 5].map(z => `<button type="button" data-z="${z}" class="${String(z) === P.zorluk ? 'on' : ''}">${z}</button>`).join('')}</div></div>
      <div class="fld"><span>Doğru cevap</span><div class="ansbtns big" id="p-c">${LETTERS.map(L => `<button type="button" data-c="${L}" class="${L === P.cevap ? 'on' : ''}">${L}</button>`).join('')}</div></div>
      <label class="check"><input type="checkbox" id="p-y" ${P.yatay ? 'checked' : ''}> Yatay (sayfa genişliğinde) yerleştir</label>
      <button class="btn primary" id="p-save-new">Kaydet ve yeni fotoğraf çek</button>
      <div class="row gap-s">
        <button class="btn" id="p-save-same" style="flex:1">Kaydet, bu fotoğraftan başka soru seç</button>
      </div>
      <button class="btn ghost sm" id="p-back">‹ Köşelere dön</button>
      ${P.queue.length ? `<p class="small muted" style="margin:0">Sırada ${P.queue.length} fotoğraf daha var.</p>` : ''}
    </div></div></div>`;
  const res = $('#p-res', body);
  const img = new Image(); img.src = P.result.toDataURL('image/png'); img.alt = 'Düzeltilmiş soru'; res.appendChild(img);
  $('#p-d', body).addEventListener('change', e => { P.ders = e.target.value.trim(); $('#p-kl', body).innerHTML = konuList(P.ders).map(d => `<option value="${esc(d)}">`).join(''); });
  $('#p-d', body).addEventListener('input', e => { P.ders = e.target.value; });
  $('#p-k', body).addEventListener('input', e => { P.konu = e.target.value; });
  $$('#p-z button', body).forEach(b => b.addEventListener('click', () => { P.zorluk = b.dataset.z; $$('#p-z button', body).forEach(x => x.classList.toggle('on', x === b)); }));
  $$('#p-c button', body).forEach(b => b.addEventListener('click', () => { P.cevap = P.cevap === b.dataset.c ? '' : b.dataset.c; $$('#p-c button', body).forEach(x => x.classList.toggle('on', x.dataset.c === P.cevap)); }));
  $('#p-y', body).addEventListener('change', e => { P.yatay = e.target.checked; });
  $('#p-back', body).addEventListener('click', () => drawCorners(body));
  const doSave = async () => {
    P.ders = $('#p-d', body).value.trim(); P.konu = $('#p-k', body).value.trim();
    if (!P.ders || !P.konu) { toast('Ders ve konu girin.', 'err'); ($('#p-d', body).value.trim() ? $('#p-k', body) : $('#p-d', body)).focus(); return false; }
    const blob = await compactImage(P.result, { photo: true }); // sıkıştırılmış gri PNG: aynı görüntü, ~4-5 kat küçük
    const n = ++P.saved;
    const q = newQuestion({ ders: P.ders, konu: P.konu, zorluk: P.zorluk, ad: `foto_${todayISO()}_${String(n).padStart(2, '0')}${P.cevap ? '_' + P.cevap.toLowerCase() : ''}.png`, cevap: P.cevap, yatay: P.yatay, blob, w: P.result.width, h: P.result.height, kaynak: 'Telefon fotoğrafı' });
    await saveQuestions([q]); say('soru');
    toast(`Kaydedildi: ${P.ders} › ${P.konu} · Z${P.zorluk}${P.cevap ? ' · ' + P.cevap : ' · cevapsız'}`);
    P.cevap = ''; P.result = null;
    return true;
  };
  $('#p-save-new', body).addEventListener('click', guard(async () => {
    if (!await doSave()) return;
    if (P.queue.length) { const f = P.queue.shift(); await openPhoto(body, f); return; }
    P.photo = null; drawStart(body);
    // Kamera doğrudan açılsın (kullanıcı etkileşimi zinciri içinde)
    pick(body, true);
  }));
  $('#p-save-same', body).addEventListener('click', guard(async () => {
    if (!await doSave()) return;
    P.quad = insetQuad(P.photo.canvas, 0.2);
    drawCorners(body);
  }));
}
