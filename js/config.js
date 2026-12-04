// Online sınav sunucusunun varsayılan adresi (Cloudflare Worker).
// Ayarlar sayfasından değiştirilebilir.
export const API_DEFAULT = 'https://api.selfdeneme.com';
// Öğrencilerin açacağı çözüm sayfası (sitenin kendi adresi altında)
export const SOLVE_PATH = 'coz/';

// ---------- Lisans ----------
// İlk kullanımdan itibaren bu kadar gün her şey sınırsız ve ücretsiz.
export const DENEME_GUN = 90;
// Deneme süresinden sonra (ya da lisansın süresi dolunca) ücretsiz kullanılabilecek öğrenci sayısı.
export const UCRETSIZ_OGRENCI = 30;
// Yıllık planlar: öğrenci sınırı → yıllık ücret (TL). Sunucudaki (worker.js) tablo ile aynı olmalı;
// ödeme tutarını sunucu belirler, buradaki yalnızca gösterim içindir.
export const PLANLAR = [
  { ogrenci: 50, ucret: 4000 },
  { ogrenci: 100, ucret: 7000 },
  { ogrenci: 200, ucret: 12000 },
  { ogrenci: 500, ucret: 20000 },
  { ogrenci: 1000, ucret: 30000 },
];
// Lisans imzasını doğrulayan açık anahtar (gizli eşi yalnızca sunucuda durur).
export const LISANS_ACIK_ANAHTAR = {"kty":"EC","crv":"P-256","x":"M-RNoExHdGUIiSG3ApSdPDIHq6PSxZTPwlee5IrbRNE","y":"NTuwlSLJeSa_oCUnwkXN5U8AbfLtKc7KbhwIVbqbe_M"};
// Satıcı bilgileri (ödeme sayfası ve sözleşmelerde görünür). Ödeme sağlayıcısı başvurusundan önce doldurun.
export const SATICI = {
  unvan: '[ŞİRKET / ŞAHIS FİRMASI UNVANI]',
  adres: '[AÇIK ADRES]',
  eposta: '[destek@selfdeneme.com]',
  telefon: '[TELEFON]',
  vergi: '[VERGİ DAİRESİ / VERGİ NO]',
  kdvDahil: true,
};
