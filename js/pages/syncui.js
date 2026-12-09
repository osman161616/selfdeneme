// Ayarlar › Cihazlar arası senkronizasyon bölümü
import { state, wipeAll, hasSample } from '../db.js';
import { esc, $ } from '../util.js';
import { modal, confirmDlg, toast, progress, guard, alertDlg } from '../ui.js';
import { refresh } from '../app.js';
import { status, createAccount, joinAccount, syncNow, disconnect, deleteAccount, reauth, serverInfo, kodTemizle } from '../sync.js';
import qrcode from '../../vendor/qrcode.mjs';

const fmtZaman = t => t ? new Date(t).toLocaleString('tr-TR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) : 'henüz yok';
const fmtMB = b => (b / 1048576).toLocaleString('tr-TR', { maximumFractionDigits: 1 }) + ' MB';
function qrSvg(text, cell = 6) { const q = qrcode(0, 'M'); q.addData(text); q.make(); return q.createSvgTag({ cellSize: cell, margin: 2, scalable: true }); }
export function pairLink(kasa) { return new URL('#ayarlar?senkron=' + kasa.replace(/-/g, ''), location.href.split('#')[0]).href; }

let onSync = null;
export function leaveSync() { if (onSync) window.removeEventListener('sd:sync', onSync); onSync = null; }

export function renderSync(sec) {
  leaveSync();
  const draw = () => {
    if (!document.body.contains(sec)) { leaveSync(); return; }
    const st = status();
    if (!st.aktif) {
      sec.innerHTML = `<h3>Cihazlar arası senkronizasyon</h3>
        <p class="small muted" style="margin-top:0">Bilgisayarınızdaki verileri telefonunuzdaki selfdeneme uygulamasıyla (ya da başka bir bilgisayarla) eşitleyin. Bir cihazda eklediğiniz soru, öğrenci ve sınav sonuçları diğerlerinde de görünür.</p>
        <div class="note small" style="margin:10px 0 14px"><b>Uçtan uca şifreli.</b> Veriler sunucuya gitmeden önce bu cihazda, yalnızca sizin bildiğiniz senkron şifresiyle şifrelenir. Sunucu sorularınızı ve öğrenci bilgilerinizi okuyamaz. Bu yüzden şifreyi unutursanız buluttaki kopya açılamaz; cihazlarınızdaki veriler ise yerinde kalır.</div>
        <div class="row gap"><button class="btn primary" id="sy-new">Senkronu başlat</button><button class="btn" id="sy-join">Var olan hesaba bağlan</button></div>
        <p class="small muted" style="margin-bottom:0">İlk cihazda <b>Senkronu başlat</b>, diğer cihazlarda <b>Var olan hesaba bağlan</b> seçin.</p>`;
      $('#sy-new', sec).addEventListener('click', guard(() => newFlow(sec)));
      $('#sy-join', sec).addEventListener('click', guard(() => joinFlow(sec)));
      return;
    }
    const durum = st.hata ? `<span style="color:var(--bad)">${esc(st.hata)}</span>` : st.calisiyor ? 'Eşitleniyor…' : st.bekleyen ? `${st.bekleyen} değişiklik gönderilmeyi bekliyor` : 'Güncel';
    sec.innerHTML = `<h3>Cihazlar arası senkronizasyon <span class="pill ok" style="font-size:12px;vertical-align:middle">Açık</span></h3>
      <div class="sync-grid">
        <div class="stack" style="gap:8px">
          <div class="small muted">Senkron kodu</div>
          <div class="sync-code">${esc(st.kasa)}</div>
          <div class="small">Durum: <b>${durum}</b></div>
          <div class="small muted">Son eşitleme: ${esc(fmtZaman(st.son))}</div>
          <div class="small muted" id="sy-info"></div>
          <div class="row gap" style="margin-top:6px">
            ${st.hata && /bulunamadı/i.test(st.hata) ? '<button class="btn sm primary" id="sy-off2">Bu cihazda senkronu kapat</button>' : st.hata && /şifre|yanlış/i.test(st.hata) ? '<button class="btn sm primary" id="sy-reauth">Şifreyi yeniden gir</button>' : ''}
            <button class="btn sm ${st.hata ? '' : 'primary'}" id="sy-now" ${st.calisiyor ? 'disabled' : ''}>Şimdi eşitle</button>
            <button class="btn sm" id="sy-qr">${window.innerWidth > 900 ? 'Telefonu bağla' : 'Başka cihaz bağla'}</button>
          </div>
          <details class="small" style="margin-top:6px"><summary>Diğer işlemler</summary>
            <div class="row gap" style="margin-top:8px"><button class="btn sm" id="sy-off">Bu cihazda kapat</button><button class="btn sm danger" id="sy-del">Buluttaki verileri sil</button></div>
            <p class="muted">Kapatınca bu cihazdaki veriler yerinde kalır, yalnızca eşitleme durur. Buluttaki verileri silmek diğer cihazlardaki verilere dokunmaz; onlarda da senkron durur.</p>
          </details>
        </div>
        <div class="sync-qr-side"><div class="sync-qr" title="Telefonla okutun">${qrSvg(pairLink(st.kasa), 4)}</div><div class="small muted" style="text-align:center">Telefonun kamerasıyla okutun</div></div>
      </div>`;
    $('#sy-now', sec).addEventListener('click', guard(async () => {
      const pg = progress('Eşitleniyor');
      try { await syncNow({ onProgress: t => pg.set(null, t) }); toast('Eşitlendi.'); }
      catch (e) { await alertDlg(e.message, 'Eşitlenemedi'); }
      finally { pg.close(); }
      draw();
    }));
    $('#sy-qr', sec).addEventListener('click', () => showPair(st.kasa));
    const ra = $('#sy-reauth', sec); if (ra) ra.addEventListener('click', guard(async () => {
      const pw = await askPassword({ title: 'Senkron şifresi', text: 'Bu hesabın şifresi başka bir cihazda değiştirilmiş ya da hesap silinmiş olabilir. Güncel senkron şifresini girin.' });
      if (!pw) return;
      const pg = progress('Doğrulanıyor');
      try { await reauth(pw); } catch (e) { pg.close(); await alertDlg(e.message, 'Bağlanılamadı'); return; }
      pg.close(); syncNow({ quiet: true }); draw();
    }));
    const off2 = $('#sy-off2', sec); if (off2) off2.addEventListener('click', guard(async () => { await disconnect(); toast('Senkron kapatıldı. Veriler bu cihazda duruyor; isterseniz yeniden başlatabilirsiniz.'); draw(); }));
    $('#sy-off', sec).addEventListener('click', guard(async () => {
      const bek = status().bekleyen;
      if (!await confirmDlg((bek ? `${bek} değişiklik henüz buluta gönderilmedi; kapatırsanız diğer cihazlara gitmez. ` : '') + 'Bu cihazda senkron kapatılacak. Veriler bu cihazda kalır.', { ok: 'Kapat' })) return;
      await disconnect(); toast('Senkron kapatıldı.'); draw();
    }));
    $('#sy-del', sec).addEventListener('click', guard(async () => {
      if (!await confirmDlg('Buluttaki şifreli kopya ve senkron hesabı kalıcı olarak silinecek. Bu cihazdaki ve diğer cihazlardaki veriler silinmez.', { ok: 'Buluttaki verileri sil', danger: true, title: 'Senkron hesabını sil' })) return;
      const pg = progress('Siliniyor');
      try { await deleteAccount(); } catch (e) { pg.close(); await alertDlg(e.message, 'Silinemedi'); return; }
      pg.close(); toast('Senkron hesabı silindi.'); draw();
    }));
    serverInfo().then(i => { const el = $('#sy-info', sec); if (el) el.textContent = `Bulutta ${i.kayit} kayıt · ${fmtMB(i.boyut)} / ${fmtMB(i.kota)}`; }).catch(() => { });
  };
  onSync = () => { if (!sec.querySelector('details[open]')) draw(); };
  window.addEventListener('sd:sync', onSync);
  draw();
  // Karekoddan gelen bağlantı: #ayarlar?senkron=KOD
  const m = /[?&]senkron=([A-Za-z0-9-]+)/.exec(location.hash);
  if (m && !status().aktif) {
    history.replaceState(null, '', location.href.split('#')[0] + '#ayarlar');
    setTimeout(() => joinFlow(sec, m[1]), 50);
  }
}

function showPair(kasa) {
  modal({
    title: 'Cihaz bağla', wide: false,
    content: `<ol class="small" style="padding-left:18px;margin-top:0">
      <li>Telefonda selfdeneme uygulamasını açın (ya da telefonun kamerasıyla bu karekodu okutun).</li>
      <li><b>Ayarlar › Var olan hesaba bağlan</b> deyip karekodu okutun ya da kodu yazın.</li>
      <li>Senkron şifrenizi girin.</li></ol>
      <div style="display:grid;place-items:center;gap:10px"><div style="width:min(70vw,300px)">${qrSvg(pairLink(kasa), 8)}</div><div class="sync-code">${esc(kasa)}</div></div>`,
    buttons: [{ label: 'Kapat', value: null }],
  });
}

function askPassword({ title, text = '', confirm = false }) {
  return modal({
    title,
    content: `${text ? `<p class="small" style="margin-top:0">${text}</p>` : ''}
      <label class="fld"><span>Senkron şifresi</span><input type="password" id="pw1" autocomplete="${confirm ? 'new-password' : 'current-password'}" minlength="8"></label>
      ${confirm ? '<label class="fld" style="margin-top:10px"><span>Şifre (tekrar)</span><input type="password" id="pw2" autocomplete="new-password"></label>' : ''}
      <label class="check small" style="margin-top:8px"><input type="checkbox" id="pw-show"> Şifreyi göster</label>
      <p class="small" id="pw-err" style="color:var(--bad);min-height:1em;margin-bottom:0"></p>`,
    onMount: m => { $('#pw-show', m).addEventListener('change', e => m.querySelectorAll('input[type=password],input[data-pw]').forEach(i => { i.dataset.pw = 1; i.type = e.target.checked ? 'text' : 'password'; })); },
    buttons: [{ label: 'Vazgeç', value: null }, {
      label: 'Devam', value: m => $('#pw1', m).value,
      validate: m => {
        const a = $('#pw1', m).value, e = $('#pw-err', m);
        if (a.length < 8) { e.textContent = 'Şifre en az 8 karakter olmalı.'; return false; }
        if (confirm && a !== $('#pw2', m).value) { e.textContent = 'İki şifre aynı değil.'; return false; }
        return true;
      },
    }],
  });
}

async function newFlow(sec) {
  const pw = await askPassword({ title: 'Senkronu başlat', confirm: true, text: 'Bir senkron şifresi belirleyin. Diğer cihazları bağlarken bu şifreyi gireceksiniz. <b>Şifreyi unutmayın:</b> sunucu şifrenizi bilmediği için sıfırlanamaz.' });
  if (!pw) return;
  const pg = progress('Senkron hesabı oluşturuluyor');
  let kasa;
  try {
    kasa = await createAccount(pw);
    pg.set(null, 'Veriler şifrelenip gönderiliyor');
    await syncNow({ onProgress: t => pg.set(null, t) });
  } catch (e) { pg.close(); await alertDlg(e.message, 'Senkron başlatılamadı'); renderSync(sec); return; }
  pg.close();
  renderSync(sec);
  await modal({
    title: 'Senkron açıldı',
    content: `<p style="margin-top:0">Verileriniz şifrelenip buluta gönderildi. Senkron kodunuz:</p><div class="sync-code" style="text-align:center;margin:10px 0">${esc(kasa)}</div>
      <p class="small">Bu kodu ve şifrenizi bir yere not edin. Telefonu bağlamak için <b>Telefonu bağla</b> düğmesindeki karekodu kullanabilirsiniz.</p>`,
    buttons: [{ label: 'Tamam', value: null }],
  });
}

async function joinFlow(sec, preset = '') {
  const canScan = 'BarcodeDetector' in window && navigator.mediaDevices && navigator.mediaDevices.getUserMedia;
  const r = await modal({
    title: 'Var olan hesaba bağlan',
    content: `<p class="small" style="margin-top:0">İlk cihazda <b>Ayarlar › Cihazlar arası senkronizasyon</b> bölümündeki kodu ve şifreyi girin.</p>
      <label class="fld"><span>Senkron kodu</span><div class="row gap-s"><input id="j-kod" value="${esc(kodTemizle(preset) || preset)}" placeholder="ABCD-EFGH-JKLM-NPQR" autocapitalize="characters" autocomplete="off" spellcheck="false" style="font-family:ui-monospace,monospace;letter-spacing:.06em;flex:1">${canScan ? '<button type="button" class="btn sm" id="j-scan">Karekod okut</button>' : ''}</div></label>
      <label class="fld" style="margin-top:10px"><span>Senkron şifresi</span><input type="password" id="j-pw" autocomplete="current-password"></label>
      <label class="check small" style="margin-top:8px"><input type="checkbox" id="j-show"> Şifreyi göster</label>
      <p class="small" id="j-err" style="color:var(--bad);min-height:1em;margin-bottom:0"></p>`,
    onMount: m => {
      $('#j-show', m).addEventListener('change', e => { $('#j-pw', m).type = e.target.checked ? 'text' : 'password'; });
      const sb = $('#j-scan', m); if (sb) sb.addEventListener('click', guard(async () => { const t = await scanQr(); if (t) { const mm = /senkron=([A-Za-z0-9-]+)/.exec(t); $('#j-kod', m).value = kodTemizle(mm ? mm[1] : t) || t; $('#j-pw', m).focus(); } }));
      if (preset) setTimeout(() => $('#j-pw', m).focus(), 60);
    },
    buttons: [{ label: 'Vazgeç', value: null }, {
      label: 'Bağlan', value: m => ({ kod: $('#j-kod', m).value, pw: $('#j-pw', m).value }),
      validate: m => {
        const e = $('#j-err', m);
        if (!kodTemizle($('#j-kod', m).value)) { e.textContent = 'Kod 16 karakter olmalı (ör. ABCD-EFGH-JKLM-NPQR).'; return false; }
        if (!$('#j-pw', m).value) { e.textContent = 'Şifreyi girin.'; return false; }
        return true;
      },
    }],
  });
  if (!r) return;
  // Bu cihazda gerçek veri varsa ne yapılacağını sor
  const real = [...state.questions.values()].some(q => !q.ornek) || [...state.students.values()].some(s => !s.ornek) || [...state.exams.values()].some(e => !e.ornek);
  let wipe = false;
  if (real || hasSample()) {
    const ch = await modal({
      title: 'Bu cihazdaki veriler',
      content: `<p style="margin-top:0">Bu cihazda ${state.questions.size} soru, ${state.students.size} öğrenci ve ${state.exams.size} sınav var.</p>
        <p><b>Birleştir:</b> bu cihazdaki veriler de hesaba eklenir ve diğer cihazlara gider.</p><p><b>Hesaptakileri al:</b> bu cihazdaki veriler silinir, yalnızca hesaptaki veriler indirilir.</p>`,
      buttons: [{ label: 'Vazgeç', value: null }, { label: 'Hesaptakileri al', value: 'wipe', cls: real ? 'danger' : '' }, { label: 'Birleştir', value: 'merge' }],
    });
    if (!ch) return;
    wipe = ch === 'wipe';
    if (wipe && real && !await confirmDlg('Bu cihazdaki sorular, öğrenciler ve sınavlar silinecek; yerine hesaptaki veriler gelecek.', { ok: 'Sil ve indir', danger: true })) return;
  }
  const pg = progress('Bağlanılıyor');
  try {
    await joinAccount(r.kod, r.pw, { wipeLocal: wipe ? wipeAll : null });
    pg.set(null, 'Veriler indiriliyor');
    await syncNow({ onProgress: t => pg.set(null, t) });
  } catch (e) {
    pg.close();
    await alertDlg(e.message, 'Bağlanılamadı');
    renderSync(sec); return;
  }
  pg.close();
  toast(`Bağlandı: ${state.questions.size} soru, ${state.students.size} öğrenci, ${state.exams.size} sınav.`);
  refresh();
}

/** Kamera ile karekod oku (BarcodeDetector). Okunan metni döndürür ya da null. */
async function scanQr() {
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false }); }
  catch { await alertDlg('Kameraya erişilemedi. Kodu elle yazabilirsiniz.'); return null; }
  const det = new window.BarcodeDetector({ formats: ['qr_code'] });
  let stop = false;
  const res = await modal({
    title: 'Karekodu okutun',
    content: '<video id="qv" playsinline muted style="width:100%;border-radius:12px;background:#000;aspect-ratio:1;object-fit:cover"></video><p class="small muted">Bilgisayar ekranındaki karekodu çerçeveye getirin.</p>',
    buttons: [{ label: 'Vazgeç', value: null }],
    onMount: (m, close) => {
      const v = $('#qv', m); v.srcObject = stream; v.play().catch(() => { });
      const loop = async () => {
        if (stop) return;
        try { const c = await det.detect(v); if (c.length) { close(c[0].rawValue); return; } } catch { /* */ }
        setTimeout(loop, 250);
      };
      loop();
    },
  });
  stop = true;
  stream.getTracks().forEach(t => t.stop());
  return res;
}
