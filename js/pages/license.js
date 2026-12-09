// Lisans sayfası: durum, yıllık planlar, sipariş ve ödeme, lisans anahtarı, sözleşmeler
import { state } from '../db.js';
import { say } from '../olcum.js';
import { esc, $, $$, fmtNum } from '../util.js';
import { modal, toast, guard, alertDlg, busy } from '../ui.js';
import { refresh } from '../app.js';
import { PLANLAR, DENEME_GUN, UCRETSIZ_OGRENCI, SATICI } from '../config.js';
import { lic, status, activate, removeLicense, fmtLisansTarih } from '../license.js';
import { api } from '../onlinepkg.js';
import { apiBase } from '../online.js';

const PENDING = 'sd-siparis';
const tl = v => fmtNum(v, 0) + ' TL';
const kdv = () => SATICI.kdvDahil ? 'KDV dahil' : '+ KDV';

function pending() { try { return JSON.parse(localStorage.getItem(PENDING) || 'null'); } catch { return null; } }
function setPending(v) { try { if (v) localStorage.setItem(PENDING, JSON.stringify(v)); else localStorage.removeItem(PENDING); } catch { /* */ } }

function statusCard(st) {
  const d = st.lisans;
  let head, sub;
  if (st.mode === 'deneme') {
    head = `Ücretsiz deneme · ${st.denemeKalan} gün kaldı`;
    sub = `İlk ${DENEME_GUN} gün tüm özellikler sınırsız. Deneme ${fmtLisansTarih(new Date(st.denemeBitis).toISOString())} tarihinde bitiyor; sonra ${UCRETSIZ_OGRENCI} öğrenciye kadar ücretsiz kullanmaya devam edebilirsiniz.`;
    if (d) sub += ` Aldığınız ${d.p} öğrencilik lisans deneme bitince başlayacak (${fmtLisansTarih(d.b)} – ${fmtLisansTarih(d.s)}).`;
  } else if (st.mode === 'lisans') {
    head = `Yıllık lisans · ${d.p} öğrenci`;
    sub = `${esc(d.k || '')} adına. ${fmtLisansTarih(d.s)} tarihine kadar geçerli (${st.lisansKalan} gün kaldı).`;
  } else if (st.mode === 'bitti') {
    head = 'Lisansın süresi doldu';
    sub = `${d.p} öğrencilik lisans ${fmtLisansTarih(d.s)} tarihinde bitti. Şu an ücretsiz sürümdesiniz: en fazla ${UCRETSIZ_OGRENCI} öğrenci. Verilerinizin hepsi duruyor.`;
  } else {
    head = 'Ücretsiz sürüm';
    sub = `En fazla ${UCRETSIZ_OGRENCI} öğrenci. Daha fazlası için yıllık lisans alabilirsiniz. Diğer bütün özellikler açık.`;
  }
  const lim = st.limit === Infinity ? null : st.limit;
  const pct = lim ? Math.min(100, st.count / lim * 100) : 0;
  return `<section class="card">
    <div class="row between gap wrap"><div><h3 style="margin:0 0 4px">${esc(head)}</h3><p class="muted" style="margin:0">${sub}</p></div>
    ${st.mode === 'lisans' || st.mode === 'deneme' && d ? `<span class="pill">Anahtar no: ${esc(d.id || '')}</span>` : ''}</div>
    <div style="margin-top:16px">
      <div class="row between small"><b>Kayıtlı öğrenci</b><span>${st.count}${lim ? ' / ' + lim : ' · sınırsız'}</span></div>
      ${lim ? `<div class="meter ${st.over ? 'warn' : ''}" style="margin-top:6px"><i style="width:${pct}%"></i></div>` : ''}
      ${st.over ? `<p class="small" style="color:#b42318;margin:8px 0 0">Öğrenci sayınız sınırın üstünde. Yeni öğrenci ekleme, optik sonuç kaydetme ve online yayın, uygun bir lisans alana kadar kapalı. Görüntüleme, analiz, çıktı ve yedek her zaman açık.</p>` : ''}
    </div>
  </section>`;
}

function planCards(st) {
  const POP = 200; // "Popüler" olarak öne çıkan plan
  const cur = st.mode === 'lisans' ? st.lisans.p : 0;
  return `<div class="plans">${PLANLAR.map(p => {
    const small = p.ogrenci < st.count;
    const label = cur && p.ogrenci === cur ? 'Yenile' : cur && p.ogrenci > cur ? 'Yükselt' : 'Satın al';
    return `<div class="plan ${p.ogrenci === POP && !small ? 'rec' : ''} ${small ? 'dis' : ''}">
      <div class="n">${p.ogrenci} öğrenciye kadar</div>
      <div class="p">${tl(p.ucret)} <small>/ yıl</small></div>
      <div class="m">Aylık yaklaşık ${tl(Math.round(p.ucret / 12))} · öğrenci başı yılda ${tl(Math.round(p.ucret / p.ogrenci))}</div>
      <button class="btn ${p.ogrenci === POP && !small ? 'primary' : ''}" data-plan="${p.ogrenci}" ${small ? 'disabled title="Kayıtlı öğrenci sayınız bu planın sınırından fazla"' : ''}>${label}</button>
    </div>`;
  }).join('')}</div>
  <p class="small muted" style="margin:10px 0 0">Fiyatlar yıllıktır, ${kdv()}. Tek seferlik ödeme; otomatik yenileme yoktur. Bütün planlarda tüm özellikler açıktır, yalnızca öğrenci sayısı değişir. ${UCRETSIZ_OGRENCI} öğrenciye kadar ücretsizdir.</p>`;
}

function legal() {
  const S = SATICI;
  return `<section class="card legal" id="sozlesmeler"><h3>Satış koşulları</h3>
  <details><summary>Ön bilgilendirme formu</summary>
    <h4>Satıcı</h4><p>${esc(S.unvan)} · ${esc(S.adres)} · ${esc(S.eposta)} · ${esc(S.telefon)} · ${esc(S.vergi)}</p>
    <h4>Hizmet</h4><p>selfdeneme yıllık kullanım lisansı. Lisans, seçilen öğrenci sayısına kadar kayıt yapılmasına 365 gün süreyle izin verir. Lisans anahtarı ödeme onaylandığında bu sayfada ve sipariş sorgulamada anında teslim edilir; fiziksel teslimat yoktur.</p>
    <h4>Ücret ve ödeme</h4><p>Plan ücretleri yukarıda yazılıdır (${kdv()}). Ödeme kredi/banka kartıyla, ödeme kuruluşunun güvenli sayfasında alınır; kart bilgileri selfdeneme tarafından görülmez ve saklanmaz.</p>
    <h4>Cayma hakkı</h4><p>Mesafeli Sözleşmeler Yönetmeliği'nin 15. maddesi uyarınca elektronik ortamda anında ifa edilen hizmetlerde ve tüketiciye anında teslim edilen gayrimaddi mallarda, tüketicinin onayıyla ifaya başlanmışsa cayma hakkı kullanılamaz. Lisans anahtarı ödeme sonrası anında teslim edildiğinden, sipariş sırasında verdiğiniz onayla cayma hakkı sona erer.</p>
  </details>
  <details><summary>Mesafeli satış sözleşmesi</summary>
    <h4>1. Taraflar</h4><p>Satıcı: ${esc(S.unvan)}, ${esc(S.adres)}, ${esc(S.eposta)}. Alıcı: sipariş formunda bilgileri yazılı kişi ya da kurum.</p>
    <h4>2. Konu</h4><p>Alıcının siparişini verdiği selfdeneme yıllık lisansının satışı ve teslimine ilişkin hak ve yükümlülükler.</p>
    <h4>3. Hizmetin niteliği</h4><p>selfdeneme tarayıcıda çalışan bir yazılımdır; veriler alıcının kendi bilgisayarında saklanır. Lisans, öğrenci sayısı sınırını kaldırır ve 365 gün geçerlidir. Verilerin yedeklenmesi alıcının sorumluluğundadır; yazılım bunun için yedek alma aracı sunar.</p>
    <h4>4. Teslim</h4><p>Lisans anahtarı ödeme onayından hemen sonra elektronik olarak teslim edilir. Alıcı anahtarı sipariş numarası ve e-posta adresiyle istediği zaman yeniden alabilir.</p>
    <h4>5. Cayma hakkı</h4><p>Ön bilgilendirme formundaki cayma hakkı istisnası geçerlidir. Teknik bir sorun nedeniyle lisans kullanılamazsa ve satıcı sorunu makul sürede gideremezse ücret iade edilir.</p>
    <h4>6. Uyuşmazlık</h4><p>Uyuşmazlıklarda Ticaret Bakanlığı'nca ilan edilen parasal sınırlar dahilinde tüketici hakem heyetleri, aşan durumlarda tüketici mahkemeleri yetkilidir.</p>
  </details>
  <details><summary>İptal ve iade koşulları</summary>
    <p>Lisans anahtarı anında teslim edildiği için cayma hakkı bulunmaz. Ödeme alındığı halde lisans teslim edilemediyse ya da yazılım satıcıdan kaynaklanan bir hata nedeniyle kullanılamıyorsa ${esc(S.eposta)} adresine yazın; sorun giderilemezse ödemeniz 14 gün içinde aynı karta iade edilir.</p>
  </details>
  <details><summary>Gizlilik ve kişisel veriler (KVKK)</summary>
    <p>Öğrenci, soru ve sınav verileriniz kendi cihazlarınızda saklanır, satıcıya iletilmez. Cihazlar arası senkronizasyonu açarsanız veriler sunucuda yalnızca sizin şifrenizle şifrelenmiş olarak durur; satıcı bu verileri okuyamaz. Senkron hesabını Ayarlar sayfasından istediğiniz zaman silebilirsiniz. Sipariş sırasında verdiğiniz ad, kurum, e-posta, telefon ve fatura bilgileri yalnızca faturalandırma, lisans teslimi ve destek için işlenir; yasal saklama süreleri dışında tutulmaz ve üçüncü kişilerle (ödeme kuruluşu ve mali müşavir dışında) paylaşılmaz. Program, kapatılabilir anonim kullanım sayıları da gönderir (tarayıcıya özgü rastgele bir numara, günlük işlem sayıları, kullanım türü ve öğrenci sayısı aralığı); bunlar kişiyi tanımlamaz ve en fazla 13 ay saklanır. Ayarlar sayfasından kapatabilirsiniz. Haklarınız için: ${esc(S.eposta)}. Ayrıntılar: <a href="gizlilik.html" target="_blank" rel="noopener">Gizlilik Politikası</a>.</p>
  </details>
  </section>`;
}

export async function render(host) {
  const st = status();
  const p = pending();
  host.innerHTML = `
  <div class="page-head"><div><h1>Lisans</h1><p>İlk ${DENEME_GUN} gün her şey ücretsiz ve sınırsız. Sonra ${UCRETSIZ_OGRENCI} öğrenciye kadar ücretsiz; daha fazla öğrenci için yıllık lisans.</p></div></div>
  ${p ? `<div class="banner" id="l-pend" style="margin-bottom:16px;border-left-color:var(--brand)"><span>Sipariş <b>${esc(p.id)}</b> için ödeme bekleniyor.</span><span class="row gap"><button class="btn sm primary" id="l-check">Ödemeyi kontrol et</button><button class="btn sm" id="l-forget">Vazgeç</button></span></div>` : ''}
  <div class="stack" style="gap:18px">
    ${statusCard(st)}
    <section class="card"><h3>Yıllık planlar</h3>${planCards(st)}</section>
    <div class="grid g2">
      <section class="card"><h3>Lisans anahtarını girin</h3>
        <p class="small muted">Başka bir bilgisayarda aldıysanız ya da size e-postayla gönderildiyse anahtarı buraya yapıştırın. Aynı kurumun bütün bilgisayarlarında kullanabilirsiniz.</p>
        <textarea id="l-key" rows="4" placeholder="SD1.…" style="width:100%;font-family:ui-monospace,monospace;font-size:12px"></textarea>
        <div class="row gap" style="margin-top:10px"><button class="btn primary" id="l-act">Etkinleştir</button>${lic.data ? '<button class="btn" id="l-copy">Mevcut anahtarı kopyala</button><button class="btn" id="l-rm">Anahtarı kaldır</button>' : ''}</div>
      </section>
      <section class="card"><h3>Lisansımı geri al</h3>
        <p class="small muted">Sipariş numaranız ve siparişte yazdığınız e-posta ile lisans anahtarınızı yeniden alın.</p>
        <div class="form-grid"><label class="fld"><span>Sipariş no</span><input id="l-sno" placeholder="ör. S7K2M9QX"></label><label class="fld"><span>E-posta</span><input id="l-se" type="email"></label></div>
        <button class="btn" id="l-fetch" style="margin-top:10px">Lisansı getir</button>
      </section>
    </div>
    ${legal()}
  </div>`;

  $$('[data-plan]', host).forEach(b => b.addEventListener('click', guard(async () => { await orderDialog(+b.dataset.plan); })));
  $('#l-act', host).addEventListener('click', guard(async () => {
    const d = await activate($('#l-key', host).value);
    toast(`Lisans etkinleştirildi: ${d.p} öğrenci, ${fmtLisansTarih(d.s)} tarihine kadar.`);
    refresh();
  }));
  $('#l-copy', host) && $('#l-copy', host).addEventListener('click', async () => { try { await navigator.clipboard.writeText(lic.token); toast('Anahtar kopyalandı.'); } catch { $('#l-key', host).value = lic.token; $('#l-key', host).select(); } });
  $('#l-rm', host) && $('#l-rm', host).addEventListener('click', guard(async () => {
    const v = await modal({ title: 'Anahtar kaldırılsın mı?', content: '<p>Bu bilgisayardaki lisans anahtarı silinir. Anahtarınızı kopyaladıysanız ya da sipariş numaranız varsa sonra yeniden girebilirsiniz.</p>', buttons: [{ label: 'Vazgeç', value: false }, { label: 'Kaldır', value: true, cls: 'danger' }] });
    if (v === true) { await removeLicense(); refresh(); }
  }));
  $('#l-fetch', host).addEventListener('click', guard(async () => {
    const id = $('#l-sno', host).value.trim().toUpperCase(), e = $('#l-se', host).value.trim();
    if (!id || !e) { await alertDlg('Sipariş numarası ve e-posta gerekli.'); return; }
    await checkOrder({ id, eposta: e }, { loud: true });
  }));
  if (p) {
    $('#l-check', host).addEventListener('click', guard(() => checkOrder(p, { loud: true })));
    $('#l-forget', host).addEventListener('click', () => { setPending(null); refresh(); });
  }
  // Ödeme sayfasından dönüş: #lisans?siparis=…
  const q = new URLSearchParams((location.hash.split('?')[1]) || '');
  if (p && (q.get('siparis') || '').toUpperCase() === p.id) pollOrder(p);
}

let polling = false;
async function pollOrder(p) {
  if (polling) return; polling = true;
  try {
    for (let i = 0; i < 10; i++) {
      if (await checkOrder(p, { loud: false })) return;
      await new Promise(r => setTimeout(r, 3000));
    }
  } finally { polling = false; }
}

/** Sipariş durumunu sor; ödenmişse lisansı etkinleştir. true: tamamlandı */
async function checkOrder(p, { loud }) {
  let r;
  try { r = await api(apiBase(), `/lisans/siparis/${encodeURIComponent(p.id)}?e=${encodeURIComponent(p.eposta)}`); }
  catch (e) { if (loud) await alertDlg(e.message, 'Sipariş sorgulanamadı'); return false; }
  if (r.durum === 'odendi' && r.lisans) {
    const d = await activate(r.lisans).catch(async e => { if (loud) await alertDlg(e.message); return null; });
    setPending(null);
    if (d) { await alertDlg(`Ödemeniz alındı, teşekkürler. Lisansınız etkinleştirildi: ${d.p} öğrenci, ${fmtLisansTarih(d.b)} – ${fmtLisansTarih(d.s)}.\n\nSipariş no: ${r.id}. Başka bir bilgisayarda kullanmak için sipariş numaranız ve e-postanızla "Lisansımı geri al" bölümünü kullanabilirsiniz.`, 'Lisans etkin'); refresh(); }
    return true;
  }
  if (loud) await alertDlg(r.durum === 'bekliyor' ? 'Bu sipariş için henüz ödeme görünmüyor. Ödemeyi tamamladıysanız birkaç dakika sonra tekrar kontrol edin.' : r.durum === 'iptal' ? 'Bu sipariş iptal edilmiş.' : 'Sipariş durumu: ' + r.durum, 'Sipariş ' + r.id);
  return false;
}

async function orderDialog(planN) {
  const plan = PLANLAR.find(p => p.ogrenci === planN);
  const st = status();
  const s = state.settings;
  const prev = (() => { try { return JSON.parse(localStorage.getItem('sd-fatura') || '{}'); } catch { return {}; } })();
  const v = (k, d = '') => esc(prev[k] ?? d);
  let note = '';
  if (st.mode === 'lisans' && st.lisans.p === planN) note = `Yenileme: yeni lisans mevcut lisansınızın bittiği ${fmtLisansTarih(st.lisans.s)} tarihinde başlar.`;
  else if (st.mode === 'lisans' && st.lisans.p < planN) note = `Yükseltme: yeni lisans hemen başlar; mevcut lisansınızın kalan ${st.lisansKalan} günü ücret oranında yeni plana gün olarak eklenir.`;
  else if (st.mode === 'deneme') note = `Ücretsiz denemenizin kalan ${st.denemeKalan} günü kaybolmaz: lisans deneme bitince başlar.`;
  const res = await modal({
    title: `${plan.ogrenci} öğrencilik yıllık lisans · ${tl(plan.ucret)}`, wide: true,
    content: `${note ? `<div class="banner" style="margin:0 0 12px;border-left-color:var(--brand)"><span>${esc(note)}</span></div>` : ''}
    <div class="form-grid">
      <label class="fld full"><span>Kurum adı (lisansın üzerinde yazar)</span><input name="kurum" value="${v('kurum', s.kurum)}" required></label>
      <label class="fld"><span>Ad soyad</span><input name="ad" value="${v('ad')}" required></label>
      <label class="fld"><span>Telefon</span><input name="telefon" type="tel" value="${v('telefon')}" required></label>
      <label class="fld full"><span>E-posta (lisans ve fatura buraya gönderilir)</span><input name="eposta" type="email" value="${v('eposta')}" required></label>
      <label class="fld"><span>Fatura türü</span><select name="faturaTur"><option value="bireysel" ${prev.faturaTur !== 'kurumsal' ? 'selected' : ''}>Bireysel</option><option value="kurumsal" ${prev.faturaTur === 'kurumsal' ? 'selected' : ''}>Kurumsal</option></select></label>
      <label class="fld"><span data-vno>${prev.faturaTur === 'kurumsal' ? 'Vergi no' : 'T.C. kimlik no'}</span><input name="vno" inputmode="numeric" value="${v('vno')}" required></label>
      <label class="fld" data-vd style="${prev.faturaTur === 'kurumsal' ? '' : 'display:none'}"><span>Vergi dairesi</span><input name="vergiDairesi" value="${v('vergiDairesi')}"></label>
      <label class="fld" data-unvan style="${prev.faturaTur === 'kurumsal' ? '' : 'display:none'}"><span>Fatura unvanı</span><input name="unvan" value="${v('unvan')}"></label>
      <label class="fld"><span>İl</span><input name="il" value="${v('il')}" required></label>
      <label class="fld full"><span>Fatura adresi</span><input name="adres" value="${v('adres')}" required></label>
      <label class="check full small" style="align-items:flex-start;display:flex;gap:10px"><input type="checkbox" name="onay" style="margin-top:2px"><span><a href="#lisans" data-legal>Ön bilgilendirme formunu ve mesafeli satış sözleşmesini</a> okudum, kabul ediyorum. Lisansın ödemeden hemen sonra teslim edileceğini ve bu nedenle cayma hakkımın sona ereceğini onaylıyorum.</span></label>
    </div>
    <p class="small muted" style="margin:12px 0 0">Ödeme kartla, ödeme kuruluşunun güvenli sayfasında alınır. Ödeme tamamlanınca bu sayfaya dönersiniz ve lisansınız kendiliğinden etkinleşir.</p>`,
    onMount: m => {
      const sel = m.querySelector('[name=faturaTur]');
      sel.addEventListener('change', () => { const k = sel.value === 'kurumsal'; m.querySelector('[data-vno]').textContent = k ? 'Vergi no' : 'T.C. kimlik no'; m.querySelector('[data-vd]').style.display = k ? '' : 'none'; m.querySelector('[data-unvan]').style.display = k ? '' : 'none'; });
      m.querySelector('[data-legal]').addEventListener('click', e => { e.preventDefault(); const d = document.querySelector('#sozlesmeler details'); if (d) { d.open = true; } toast('Sözleşmeler sayfanın en altında; pencereyi kapatmadan da onaylayabilirsiniz.'); });
    },
    buttons: [{ label: 'Vazgeç', value: null }, {
      label: `Ödemeye geç · ${tl(plan.ucret)}`, cls: 'primary',
      validate: async m => {
        const f = Object.fromEntries([...m.querySelectorAll('[name]')].map(i => [i.name, i.type === 'checkbox' ? i.checked : i.value.trim()]));
        const bad = [...m.querySelectorAll('[required]')].find(i => !i.value.trim() && i.offsetParent);
        if (bad) { bad.focus(); toast('Lütfen bütün alanları doldurun.', 'err'); return false; }
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.eposta)) { m.querySelector('[name=eposta]').focus(); toast('E-posta adresi geçersiz.', 'err'); return false; }
        const digits = f.vno.replace(/\D/g, '');
        if (f.faturaTur === 'kurumsal' ? digits.length !== 10 : digits.length !== 11) { m.querySelector('[name=vno]').focus(); toast(f.faturaTur === 'kurumsal' ? 'Vergi numarası 10 haneli olmalı.' : 'T.C. kimlik numarası 11 haneli olmalı.', 'err'); return false; }
        if (f.faturaTur === 'kurumsal' && (!f.vergiDairesi || !f.unvan)) { toast('Kurumsal fatura için vergi dairesi ve unvan gerekli.', 'err'); return false; }
        if (!f.onay) { toast('Devam etmek için sözleşmeyi onaylayın.', 'err'); return false; }
        m._form = f; return true;
      },
      value: m => m._form,
    }],
  });
  if (!res) return;
  const { onay: _o, ...save } = res;
  try { localStorage.setItem('sd-fatura', JSON.stringify(save)); } catch { /* */ }
  let r;
  try {
    r = await api(apiBase(), '/lisans/siparis', { method: 'POST', body: {
      plan: planN, ...save, sozlesme: true,
      mevcut: lic.token || '', denemeBitis: st.mode === 'deneme' ? new Date(st.denemeBitis).toISOString() : '',
      donus: location.origin + location.pathname + '#lisans?siparis={id}',
    } });
  } catch (e) {
    if (e.code === 'odeme-yok') { await alertDlg('Online ödeme henüz açılmadı. Lisans satın almak için ' + SATICI.eposta + ' adresine yazabilirsiniz.' + (e.message ? '\n\n' + e.message : ''), 'Ödeme şu an kullanılamıyor'); return; }
    await alertDlg(e.message, 'Sipariş oluşturulamadı'); return;
  }
  setPending({ id: r.id, eposta: save.eposta, plan: planN, t: Date.now() }); say('siparis');
  if (r.odemeUrl) { location.href = r.odemeUrl; return; }
  // Online ödeme henüz bağlı değilse: sipariş kaydedildi, ödeme havale/EFT ile alınıp satıcı tarafından onaylanır
  await alertDlg(`Siparişiniz alındı. Sipariş no: ${r.id}\nTutar: ${tl(r.tutar)}\n\n${r.mesaj || `Kartla online ödeme şu an kullanılamıyor. Ödeme bilgileri için sipariş numaranızla ${SATICI.eposta} adresine yazın.`}\n\nÖdemeniz onaylanınca bu sayfadaki "Ödemeyi kontrol et" düğmesiyle lisansınız etkinleşir.`, 'Sipariş alındı');
  refresh();
}
