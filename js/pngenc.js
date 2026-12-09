// Soru görsellerini en az yer kaplayacak biçimde kaydet.
// Tarayıcının kendi PNG kodlayıcısı her zaman 32 bit renkli (RGBA) yazar. Soruların çoğu siyah-beyazdır;
// bunları 8 ya da 4 bitlik gri PNG olarak yazmak, görüntüde fark olmadan dosyayı birkaç kat küçültür.

let CRC = null;
function crc32(buf, crc = 0xffffffff) {
  if (!CRC) { CRC = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c >>> 0; } }
  for (let i = 0; i < buf.length; i++) crc = CRC[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return crc;
}
function chunk(type, data) {
  const out = new Uint8Array(12 + data.length); const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, (crc32(out.subarray(4, 8 + data.length)) ^ 0xffffffff) >>> 0);
  return out;
}
async function deflate(u8) {
  return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
}
const paeth = (a, b, c) => { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; };

/** gray: Uint8Array (w*h, 0..255). bits: 8 ya da 4. PNG Blob döndürür. */
export async function encodeGrayPng(gray, w, h, bits = 8) {
  const rowBytes = bits === 8 ? w : Math.ceil(w / 2);
  const raw = new Uint8Array(h * rowBytes);
  if (bits === 8) raw.set(gray);
  else for (let y = 0; y < h; y++) {
    const o = y * rowBytes, s = y * w;
    for (let x = 0; x < w; x += 2) {
      const a = (gray[s + x] * 15 + 127) / 255 | 0;
      const b = x + 1 < w ? (gray[s + x + 1] * 15 + 127) / 255 | 0 : 0;
      raw[o + (x >> 1)] = (a << 4) | b;
    }
  }
  // Satır filtreleri: her satır için en küçük toplamı veren filtreyi seç
  const out = new Uint8Array(h * (rowBytes + 1));
  const cand = [0, 1, 2, 3, 4].map(() => new Uint8Array(rowBytes));
  const zero = new Uint8Array(rowBytes);
  for (let y = 0; y < h; y++) {
    const cur = raw.subarray(y * rowBytes, (y + 1) * rowBytes);
    const up = y ? raw.subarray((y - 1) * rowBytes, y * rowBytes) : zero;
    let best = 0, bestSum = Infinity;
    for (let f = 0; f < 5; f++) {
      const c = cand[f]; let sum = 0;
      for (let i = 0; i < rowBytes; i++) {
        const a = i ? cur[i - 1] : 0, b = up[i], cc = i ? up[i - 1] : 0;
        const p = f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : paeth(a, b, cc);
        const v = (cur[i] - p) & 0xff; c[i] = v; sum += v < 128 ? v : 256 - v;
        if (sum >= bestSum) break;
      }
      if (sum < bestSum) { bestSum = sum; best = f; }
    }
    // seçilen filtreyi yeniden hesapla (erken çıkış yarım bırakmış olabilir)
    const c = cand[best];
    for (let i = 0; i < rowBytes; i++) {
      const a = i ? cur[i - 1] : 0, b = up[i], cc = i ? up[i - 1] : 0;
      const p = best === 0 ? 0 : best === 1 ? a : best === 2 ? b : best === 3 ? (a + b) >> 1 : paeth(a, b, cc);
      c[i] = (cur[i] - p) & 0xff;
    }
    const o = y * (rowBytes + 1); out[o] = best; out.set(c, o + 1);
  }
  const ihdr = new Uint8Array(13); const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w); dv.setUint32(4, h); ihdr[8] = bits; ihdr[9] = 0; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  return new Blob([sig, chunk('IHDR', ihdr), chunk('IDAT', await deflate(out)), chunk('IEND', new Uint8Array(0))], { type: 'image/png' });
}

/**
 * Yumuşak geçişli (fotoğraf/gölgeli çizim) bölgelerin oranı. Metin ve düz dolgular ~%0–0,6;
 * fotoğraflı sorular %2'nin üstünde. Yüksekse 16 ton bantlaşma yapabileceği için 256 ton kullanılır.
 */
function smoothness(g, w, h) {
  let n = 0, k = 0;
  for (let y = 0; y < h - 2; y += 2) for (let x = 0; x < w - 2; x += 2) {
    const i = y * w + x, p = g[i];
    const d = Math.abs(p - g[i + 2]) + Math.abs(p - g[i + 2 * w]);
    if (d >= 2 && d <= 12 && p > 30 && p < 225) n++;
    k++;
  }
  return k ? n / k : 0;
}

/**
 * Tuvali en küçük biçimde kaydet:
 *  - gri (siyah-beyaz) görsel → gri PNG: metin ağırlıklıysa 16 ton (gözle ayırt edilmez), fotoğraflıysa 256 ton
 *  - renkli görsel → tarayıcının PNG'si ya da JPEG'den hangisi küçükse (fotoğraf için JPEG)
 * Döndürür: Blob
 */
export async function compactImage(cv, { photo = false } = {}) {
  const w = cv.width, h = cv.height;
  const d = cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  const gray = new Uint8Array(w * h);
  let colored = 0;
  for (let i = 0, j = 0; j < gray.length; i += 4, j++) {
    const r = d[i], g = d[i + 1], b = d[i + 2], a = d[i + 3];
    if (a < 255) { const t = 255 - a; gray[j] = Math.min(255, ((r * 0.299 + g * 0.587 + b * 0.114) * a + 255 * t) / 255 | 0); continue; }
    if (Math.abs(r - g) > 10 || Math.abs(g - b) > 10 || Math.abs(r - b) > 10) colored++;
    gray[j] = r * 0.299 + g * 0.587 + b * 0.114 + 0.5 | 0;
  }
  const isGray = colored < gray.length * 0.002;
  if (isGray) {
    try { return await encodeGrayPng(gray, w, h, smoothness(gray, w, h) > 0.02 ? 8 : 4); } catch { /* CompressionStream yoksa aşağıya */ }
  }
  const toBlob = (t, q) => new Promise(r => cv.toBlob(b => r(b), t, q));
  const png = await toBlob('image/png');
  if (!photo) return png;
  const jpg = await toBlob('image/jpeg', 0.9);
  return jpg && jpg.size < png.size ? jpg : png;
}
