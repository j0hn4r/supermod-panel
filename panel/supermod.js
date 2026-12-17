// JavaScript port of bend/pipeline.py (sensor + ISP) and bend/supermod.py.
// Kept deliberately close to the Python so the two can be checked against each other.
// Differences: no JPEG encode at the end (the 4:2:2 YUYV framebuffer step is kept).

export const RAW_MAX = 4095;
export const OVERSAMPLE = 8, PHASE_IDX = 6;          // latch at 0.75 of the pixel period
export const VT_HI = 0.60, VT_LO = 0.35;
export const TAU_MIN = 0.25, TAU_MAX = 60;
export const HBLANK = 48, FULL_WELL = 6000, READ_NOISE = 0.004;

export const PROFILES = {
  generic: { wb: [1.9, 1.0, 1.5], black: 64,
    ccm: [[1.60, -0.45, -0.15], [-0.25, 1.50, -0.25], [-0.05, -0.55, 1.60]] },
  fz10: { wb: [2.05, 1.0, 1.55], black: 64,
    ccm: [[1.55, -0.40, -0.15], [-0.22, 1.45, -0.23], [-0.03, -0.50, 1.53]] },
  s5is: { wb: [2.30, 1.0, 1.40], black: 128,
    ccm: [[1.85, -0.65, -0.20], [-0.30, 1.68, -0.38], [0.02, -0.75, 1.73]] },
};

export const lineBit = (name) => parseInt(name.slice(1), 10) - 1;  // D01 = bit 0 .. D12 = bit 11
export const potToTau = (p) => TAU_MIN * Math.pow(TAU_MAX / TAU_MIN, Math.min(1, Math.max(0, p)));

// ---------------------------------------------------------------- colour LUTs
const LIN = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const x = i / 255;
  LIN[i] = x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
}
const GAMMA_N = 16384, GAMMA = new Float32Array(GAMMA_N + 1);
for (let i = 0; i <= GAMMA_N; i++) {
  const x = i / GAMMA_N;
  GAMMA[i] = 255 * (x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055);
}
const gamma = (v) => GAMMA[Math.round((v < 0 ? 0 : v > 1 ? 1 : v) * GAMMA_N)];

function inv3(m) {
  const [a, b, c] = m[0], [d, e, f] = m[1], [g, h, i] = m[2];
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, det = a * A + b * B + c * C;
  return [[A / det, -(b * i - c * h) / det, (b * f - c * e) / det],
          [B / det, (a * i - c * g) / det, -(a * f - c * d) / det],
          [C / det, -(a * h - b * g) / det, (a * e - b * d) / det]];
}

function mulberry32(a) {
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ---------------------------------------------------------------- sensor + ADC
// rgba: Uint8ClampedArray (w*h*4, landscape). Returns Uint16Array RGGB raw, black-level offset.
export function buildRaw(rgba, w, h, prof, seed = 3, noise = true) {
  const inv = inv3(prof.ccm), wb = prof.wb, black = prof.black, span = RAW_MAX - black;
  const raw = new Uint16Array(w * h), rnd = mulberry32(seed);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, p = i * 4;
    const r = LIN[rgba[p]], g = LIN[rgba[p + 1]], b = LIN[rgba[p + 2]];
    const c = (y & 1) ? ((x & 1) ? 2 : 1) : ((x & 1) ? 1 : 0);
    let v = (inv[c][0] * r + inv[c][1] * g + inv[c][2] * b) / wb[c];
    v = v < 0 ? 0 : v > 1 ? 1 : v;
    if (noise) {
      const u1 = rnd() || 1e-12, u2 = rnd();
      v += Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2) * Math.sqrt(v / FULL_WELL + READ_NOISE * READ_NOISE);
    }
    const q = Math.round(black + v * span);
    raw[i] = q < 0 ? 0 : q > RAW_MAX ? RAW_MAX : q;
  }
  return raw;
}

// ---------------------------------------------------------------- Super-Mod
// channels: [{input:'D10', pot:0.5, pol:'+'|'-', out:'OFF'|'D09'..'D12'}]
export function applyChannels(raw, w, h, channels, black) {
  const W = w + HBLANK, out = raw.slice();
  const driven = new Map();
  for (const ch of channels) {
    if (!ch.out || ch.out === 'OFF') continue;
    const ib = lineBit(ch.input), inv = ch.pol === '-' ? 1 : 0;
    const a = 1 - Math.exp(-1 / (potToTau(ch.pot) * OVERSAMPLE)), b1 = 1 - a;
    const ob = lineBit(ch.out);
    let sig = driven.get(ob);
    if (!sig) { sig = new Uint8Array(w * h); driven.set(ob, sig); }
    const blackBit = (black >> ib) & 1;
    let y = (raw[0] >> ib) & 1, state = y;
    for (let r = 0; r < h; r++) {
      const row = r * w;
      for (let c = 0; c < W; c++) {
        const x = c < w ? (raw[row + c] >> ib) & 1 : blackBit;
        for (let k = 0; k < OVERSAMPLE; k++) {
          y = a * x + b1 * y;
          if (y > VT_HI) state = 1; else if (y < VT_LO) state = 0;
          if (k === PHASE_IDX && c < w) sig[row + c] |= state ^ inv;   // wired-OR
        }
      }
    }
  }
  for (const [ob, sig] of driven) {
    const m = 1 << ob, nm = ~m & 0xFFFF;
    for (let i = 0; i < out.length; i++) out[i] = (out[i] & nm) | (sig[i] << ob);
  }
  return out;
}

// ---------------------------------------------------------------- ISP
const KRB = [0.25, 0.5, 0.25, 0.5, 1, 0.5, 0.25, 0.5, 0.25];
const KG = [0, 0.25, 0, 0.25, 1, 0.25, 0, 0.25, 0];
const mir = (i, n) => (i < 0 ? -i : i >= n ? 2 * n - 2 - i : i);

// raw -> RGBA (landscape) via black level, bilinear demosaic, WB+clip, CCM, gamma, YUYV 4:2:2.
export function isp(raw, w, h, prof) {
  const black = prof.black, span = RAW_MAX - black, wb = prof.wb, M = prof.ccm;
  const L = new Float32Array(w * h);
  for (let i = 0; i < L.length; i++) { const v = (raw[i] - black) / span; L[i] = v > 0 ? v : 0; }
  const rgba = new Uint8ClampedArray(w * h * 4);
  const R = new Float32Array(2), G = new Float32Array(2), B = new Float32Array(2);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0, t = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = mir(y + dy, h), ro = yy * w, sy = (yy & 1) << 1;
        for (let dx = -1; dx <= 1; dx++, t++) {
          const xx = mir(x + dx, w), v = L[ro + xx], s = sy | (xx & 1);
          if (s === 0) r += KRB[t] * v; else if (s === 3) b += KRB[t] * v; else g += KG[t] * v;
        }
      }
      r *= wb[0]; g *= wb[1]; b *= wb[2];
      r = r < 0 ? 0 : r > 1 ? 1 : r; g = g < 0 ? 0 : g > 1 ? 1 : g; b = b < 0 ? 0 : b > 1 ? 1 : b;
      const j = x & 1;
      R[j] = gamma(M[0][0] * r + M[0][1] * g + M[0][2] * b);
      G[j] = gamma(M[1][0] * r + M[1][1] * g + M[1][2] * b);
      B[j] = gamma(M[2][0] * r + M[2][1] * g + M[2][2] * b);
      if (j === 1) {  // YUYV pair: full-res luma, shared chroma
        let cb = 0, cr = 0;
        const Y = [0, 0];
        for (let k = 0; k < 2; k++) {
          Y[k] = Math.min(255, Math.max(0, Math.round(0.299 * R[k] + 0.587 * G[k] + 0.114 * B[k])));
          cb += 128 - 0.168736 * R[k] - 0.331264 * G[k] + 0.5 * B[k];
          cr += 128 + 0.5 * R[k] - 0.418688 * G[k] - 0.081312 * B[k];
        }
        const U = Math.min(255, Math.max(0, Math.round(cb / 2))) - 128;
        const V = Math.min(255, Math.max(0, Math.round(cr / 2))) - 128;
        for (let k = 0; k < 2; k++) {
          const p = (y * w + x - 1 + k) * 4;
          rgba[p] = Y[k] + 1.402 * V;
          rgba[p + 1] = Y[k] - 0.344136 * U - 0.714136 * V;
          rgba[p + 2] = Y[k] + 1.772 * U;
          rgba[p + 3] = 255;
        }
      }
    }
  }
  return rgba;
}

// Spec string understood by the Python side: Camera.shoot(img, [spec])
export function toPythonSpec(channels) {
  const parts = channels.map((c, i) =>
    `ch${i + 1}=${c.out === 'OFF' ? 'OFF' : `${c.input}${c.pol}${(+c.pot).toFixed(2)}>${c.out}`}`);
  return `supermod:${parts.join(',')}`;
}
