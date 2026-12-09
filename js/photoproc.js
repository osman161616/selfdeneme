// Telefon fotoğrafı işleme: perspektif düzeltme ve belge görünümü (arka planı beyazlatma)
import { makeCanvas } from './util.js';

/** 4 noktadan 4 noktaya homografi. src/dst: [[x,y]×4]. Döndürür h[0..7] (h8=1) */
function homography(src, dst) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i], [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  // Gauss eleme
  const n = 8;
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]];
    const d = A[c][c]; if (Math.abs(d) < 1e-12) throw new Error('Köşeler geçersiz');
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = A[r][c] / d; if (!f) continue;
      for (let k = c; k < n; k++) A[r][k] -= f * A[c][k];
      b[r] -= f * b[c];
    }
  }
  return b.map((x, i) => x / A[i][i]);
}

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/**
 * Kaynak tuvalden dörtgeni (sol üst, sağ üst, sağ alt, sol alt) düz bir dikdörtgene aç.
 * maxW: çıktının en büyük genişliği.
 */
export function warpQuad(src, quad, maxW = 1600) {
  const [tl, tr, br, bl] = quad;
  let W = Math.max(dist(tl, tr), dist(bl, br)), H = Math.max(dist(tl, bl), dist(tr, br));
  const s = Math.min(1, maxW / W, 2600 / H);
  W = Math.max(8, Math.round(W * s)); H = Math.max(8, Math.round(H * s));
  const h = homography([[0, 0], [W, 0], [W, H], [0, H]], quad);
  const sw = src.width, sh = src.height;
  const sd = src.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, sw, sh).data;
  const out = makeCanvas(W, H);
  const octx = out.getContext('2d');
  const od = octx.createImageData(W, H);
  const o = od.data;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const xx = x + 0.5, yy = y + 0.5;
      const den = h[6] * xx + h[7] * yy + 1;
      const fx = (h[0] * xx + h[1] * yy + h[2]) / den - 0.5;
      const fy = (h[3] * xx + h[4] * yy + h[5]) / den - 0.5;
      const oi = (y * W + x) * 4;
      if (fx < 0 || fy < 0 || fx > sw - 1 || fy > sh - 1) { o[oi] = o[oi + 1] = o[oi + 2] = 255; o[oi + 3] = 255; continue; }
      const x0 = fx | 0, y0 = fy | 0, x1 = Math.min(sw - 1, x0 + 1), y1 = Math.min(sh - 1, y0 + 1);
      const ax = fx - x0, ay = fy - y0;
      const i00 = (y0 * sw + x0) * 4, i10 = (y0 * sw + x1) * 4, i01 = (y1 * sw + x0) * 4, i11 = (y1 * sw + x1) * 4;
      for (let c = 0; c < 3; c++) {
        const top = sd[i00 + c] * (1 - ax) + sd[i10 + c] * ax;
        const bot = sd[i01 + c] * (1 - ax) + sd[i11 + c] * ax;
        o[oi + c] = top * (1 - ay) + bot * ay;
      }
      o[oi + 3] = 255;
    }
  }
  octx.putImageData(od, 0, 0);
  return out;
}

/**
 * Belge görünümü: gölgeleri ve kâğıt rengini kaldırıp arka planı beyaza çeker.
 * gray: siyah-beyaz (baskı için önerilen). Tuvali yerinde değiştirir ve döndürür.
 */
export function enhanceDocument(cv, { gray = true } = {}) {
  const w = cv.width, h = cv.height;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  const img = ctx.getImageData(0, 0, w, h); const d = img.data;
  const L = new Float32Array(w * h);
  for (let i = 0, j = 0; j < L.length; i += 4, j++) L[j] = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
  // Blok başına kâğıt parlaklığı (%92'lik dilim): yazı koyu olduğu için kâğıdı verir
  const B = Math.max(12, Math.round(Math.min(w, h) / 36));
  const gw = Math.ceil(w / B), gh = Math.ceil(h / B);
  let g = new Float32Array(gw * gh);
  const hist = new Uint32Array(256);
  for (let by = 0; by < gh; by++) for (let bx = 0; bx < gw; bx++) {
    hist.fill(0); let n = 0;
    const x0 = bx * B, y0 = by * B, x1 = Math.min(w, x0 + B), y1 = Math.min(h, y0 + B);
    for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) { hist[L[y * w + x] | 0]++; n++; }
    let target = n * 0.92, acc = 0, v = 255;
    for (let k = 0; k < 256; k++) { acc += hist[k]; if (acc >= target) { v = k; break; } }
    g[by * gw + bx] = v;
  }
  // Tamamen şekil/yazı olan bloklar için komşuların en parlağı, sonra yumuşat
  const pass = (src, fn) => { const out = new Float32Array(src.length); for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) { const vals = []; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const yy = y + dy, xx = x + dx; if (yy >= 0 && yy < gh && xx >= 0 && xx < gw) vals.push(src[yy * gw + xx]); } out[y * gw + x] = fn(vals, src[y * gw + x]); } return out; };
  g = pass(g, (v, c) => Math.max(c, Math.max(...v) * 0.9 > c ? Math.max(...v) * 0.97 : c));
  g = pass(g, v => v.reduce((a, b) => a + b, 0) / v.length);
  g = pass(g, v => v.reduce((a, b) => a + b, 0) / v.length);
  const bgAt = (x, y) => {
    const fx = Math.min(gw - 1, Math.max(0, x / B - 0.5)), fy = Math.min(gh - 1, Math.max(0, y / B - 0.5));
    const x0 = fx | 0, y0 = fy | 0, x1 = Math.min(gw - 1, x0 + 1), y1 = Math.min(gh - 1, y0 + 1);
    const ax = fx - x0, ay = fy - y0;
    return (g[y0 * gw + x0] * (1 - ax) + g[y0 * gw + x1] * ax) * (1 - ay) + (g[y1 * gw + x0] * (1 - ax) + g[y1 * gw + x1] * ax) * ay;
  };
  const lo = 25, hi = 228;
  const curve = v => { v = (v - lo) * 255 / (hi - lo); v = v < 0 ? 0 : v > 255 ? 255 : v; return v > 238 ? 255 : v; };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const j = y * w + x, i = j * 4;
      const gain = 255 / Math.max(60, bgAt(x, y));
      if (gray) { const v = curve(L[j] * gain); d[i] = d[i + 1] = d[i + 2] = v; }
      else {
        const lv = curve(L[j] * gain);
        if (lv === 255) { d[i] = d[i + 1] = d[i + 2] = 255; }
        else for (let c = 0; c < 3; c++) d[i + c] = curve(d[i + c] * gain);
      }
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return cv;
}

/** Tuvali 90° döndür (saat yönünde) */
export function rotate90(cv) {
  const out = makeCanvas(cv.height, cv.width);
  const c = out.getContext('2d');
  c.translate(out.width, 0); c.rotate(Math.PI / 2); c.drawImage(cv, 0, 0);
  return out;
}

/** Uzun kenarı en fazla maxSide olacak şekilde küçült */
export function fitCanvas(cv, maxSide = 2400) {
  const s = Math.min(1, maxSide / Math.max(cv.width, cv.height));
  if (s >= 1) return cv;
  const out = makeCanvas(cv.width * s, cv.height * s);
  const c = out.getContext('2d'); c.imageSmoothingQuality = 'high';
  c.drawImage(cv, 0, 0, out.width, out.height);
  return out;
}

/**
 * Sayfanın (açık renkli kâğıdın) köşelerini kabaca bul: koyu masa zemininde çekilmiş fotoğraflar için.
 * Bulamazsa null.
 */
export function detectPaper(cv) {
  const S = 200;
  const s = S / Math.max(cv.width, cv.height);
  const w = Math.max(8, Math.round(cv.width * s)), h = Math.max(8, Math.round(cv.height * s));
  const t = makeCanvas(w, h); const c = t.getContext('2d', { willReadFrequently: true });
  c.drawImage(cv, 0, 0, w, h);
  const d = c.getImageData(0, 0, w, h).data;
  const L = new Float32Array(w * h);
  for (let i = 0, j = 0; j < L.length; i += 4, j++) L[j] = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
  // Otsu eşiği
  const hist = new Array(256).fill(0); for (const v of L) hist[v | 0]++;
  let sum = 0; for (let k = 0; k < 256; k++) sum += k * hist[k];
  let sB = 0, wB = 0, best = 0, thr = 128;
  for (let k = 0; k < 256; k++) { wB += hist[k]; if (!wB) continue; const wF = L.length - wB; if (!wF) break; sB += k * hist[k]; const mB = sB / wB, mF = (sum - sB) / wF; const v = wB * wF * (mB - mF) ** 2; if (v > best) { best = v; thr = k; } }
  const bright = j => L[j] > thr;
  let n = 0; for (let j = 0; j < L.length; j++) if (bright(j)) n++;
  const frac = n / L.length;
  if (frac < 0.2 || frac > 0.97) return null; // zemin ayırt edilemiyor
  // Köşeler: x+y ve x−y uç değerleri (parlak bölge içinde)
  let tl = null, tr = null, br = null, bl = null, a = Infinity, b = -Infinity, cc = -Infinity, e = Infinity;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!bright(y * w + x)) continue;
    const p = x + y, q = x - y;
    if (p < a) { a = p; tl = [x, y]; } if (p > b) { b = p; br = [x, y]; }
    if (q > cc) { cc = q; tr = [x, y]; } if (q < e) { e = q; bl = [x, y]; }
  }
  if (!tl) return null;
  const quad = [tl, tr, br, bl].map(([x, y]) => [x / s, y / s]);
  // Çok küçük ya da tüm kare ise anlamsız
  const area = Math.abs((quad[1][0] - quad[3][0]) * (quad[2][1] - quad[0][1]) - (quad[2][0] - quad[0][0]) * (quad[1][1] - quad[3][1])) / 2;
  const full = cv.width * cv.height;
  if (area < full * 0.15 || area > full * 0.96) return null;
  return quad;
}
