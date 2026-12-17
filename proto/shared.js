// Shared runtime for the UI prototypes: live camera -> Super-Mod simulation -> viewfinder,
// plus capture, quick review, in-app gallery and re-bend. Layouts (a/b/c.html) only arrange controls.
import { PROFILES, buildRaw, applyChannels, isp, potToTau } from '../panel/supermod.js';
export { potToTau };

export const BOARDS = {
  '2X': { name: '2X Super-Mod', camera: 'FZ-10', profile: 'fz10', channels: [
    { name: 'CH 1', inputs: ['D08', 'OPP'], opp: { of: 1, pair: ['D09', 'D10'] } },
    { name: 'CH 2', inputs: ['D09', 'D10'] },
  ]},
  '3X': { name: '3X Super-Mod', camera: 'S5IS', profile: 's5is', channels: [
    { name: 'CH A', inputs: ['D12', 'D11'] },
    { name: 'CH B', inputs: ['D10', 'D09'] },
    { name: 'CH C', inputs: ['D08', 'OPP'], opp: { of: 0, pair: ['D11', 'D12'] } },
  ]},
};
export const OUTPUTS = ['OFF', 'D09', 'D10', 'D11', 'D12'];

const DEFAULTS = {
  '2X': [{ input: 'D08', pot: 0.4, pol: '+', out: 'OFF' }, { input: 'D10', pot: 0.5, pol: '+', out: 'D12' }],
  '3X': [{ input: 'D12', pot: 0.6, pol: '+', out: 'D11' }, { input: 'D09', pot: 0.4, pol: '-', out: 'D12' },
         { input: 'D08', pot: 0.3, pol: '+', out: 'OFF' }],
};
const clone = (o) => JSON.parse(JSON.stringify(o));

export const S = { board: '2X', panels: clone(DEFAULTS), holding: false, mode: 'live', longSide: 480 };

const listeners = new Set();
export const onChange = (f) => { listeners.add(f); f(); };
let dirty = true;
export function changed() { dirty = true; listeners.forEach((f) => f()); }
export const setBoard = (b) => { S.board = b; changed(); };

export const panel = () => S.panels[S.board];
export const oppBit = (i, board = S.board, p = S.panels[board]) => {
  const o = BOARDS[board].channels[i].opp; if (!o) return null;
  return p[o.of].input === o.pair[0] ? o.pair[1] : o.pair[0];
};
export function resolved(board = S.board, p = S.panels[board]) {
  return p.map((c, i) => ({ input: c.input === 'OPP' ? oppBit(i, board, p) : c.input, pot: c.pot, pol: c.pol, out: c.out }));
}
export function randomise() {
  const def = BOARDS[S.board], rnd = (a) => a[Math.floor(Math.random() * a.length)];
  S.panels[S.board] = def.channels.map((d) => ({ input: rnd(d.inputs), pot: +(Math.random() * 0.9).toFixed(3),
    pol: rnd(['+', '-']), out: Math.random() < 0.65 ? rnd(OUTPUTS.slice(1)) : 'OFF' }));
  if (panel().every((c) => c.out === 'OFF')) panel()[0].out = rnd(OUTPUTS.slice(1));
  changed();
}

// ------------------------------------------------------------------ image source
let video = null, fallback = null, frameNo = 0;
export async function startCamera() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: false,
      video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } } });
    video = document.createElement('video'); video.playsInline = true; video.muted = true;
    video.srcObject = stream; await video.play();
    return true;
  } catch {
    fallback = testScene();   // no camera (or blocked): a test scene that still shows live noise
    return false;
  }
}

function testScene() {
  const c = document.createElement('canvas'); c.width = 600; c.height = 800; const g = c.getContext('2d');
  const sky = g.createLinearGradient(0, 0, 0, 470); sky.addColorStop(0, '#3c6ec8'); sky.addColorStop(1, '#c8dcf0');
  g.fillStyle = sky; g.fillRect(0, 0, 600, 470);
  for (let x = 0; x < 600; x += 9) { g.fillStyle = x % 18 ? '#467832' : '#5a9440'; g.fillRect(x, 470, 9, 330); }
  g.fillStyle = '#fffff5'; g.beginPath(); g.arc(450, 130, 54, 0, 7); g.fill();
  const cols = ['#735244', '#c29682', '#627a9d', '#576c43', '#8580b1', '#67bdaa', '#d67e2c', '#505ba6', '#c15a63', '#5e3c6c', '#9dbc40', '#e0a32e'];
  cols.forEach((c2, i) => { g.fillStyle = c2; g.fillRect(40 + (i % 4) * 56, 90 + Math.floor(i / 4) * 56, 50, 50); });
  for (let i = 0; i < 16; i++) { const v = i * 17; g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(40 + i * 32, 400, 32, 44); }
  g.fillStyle = '#962823'; g.fillRect(90, 560, 220, 170); g.fillStyle = '#3c2828';
  g.beginPath(); g.moveTo(70, 560); g.lineTo(200, 490); g.lineTo(330, 560); g.fill();
  return c;
}

// portrait frames are processed sideways: the sensor reads along its long side
function prepare(img) {
  const iw = img.videoWidth || img.width, ih = img.videoHeight || img.height;
  const portrait = ih > iw, long = Math.max(iw, ih), short = Math.min(iw, ih);
  const W0 = S.longSide, H0 = Math.round(short * S.longSide / long);
  const W = W0 - (W0 % 16), H = H0 - (H0 % 16);
  const c = new OffscreenCanvas(W, H), g = c.getContext('2d', { willReadFrequently: true });
  if (portrait) { g.translate(0, H0); g.rotate(-Math.PI / 2); g.drawImage(img, 0, 0, H0, W0); }
  else g.drawImage(img, 0, 0, W0, H0);
  return { rgba: g.getImageData(0, 0, W, H).data, w: W, h: H, portrait };
}

function toCanvas(rgba, w, h, portrait, canvas) {
  const off = new OffscreenCanvas(w, h);
  off.getContext('2d').putImageData(new ImageData(rgba, w, h), 0, 0);
  canvas.width = portrait ? h : w; canvas.height = portrait ? w : h;
  const g = canvas.getContext('2d');
  if (portrait) { g.translate(h, 0); g.rotate(Math.PI / 2); }
  g.drawImage(off, 0, 0); g.setTransform(1, 0, 0, 1, 0, 0);
  return canvas;
}

// ------------------------------------------------------------------ viewfinder loop
let view = null, badge = null, last = null;
export function mountViewfinder(canvas, badgeEl) {
  view = canvas; badge = badgeEl;
  const hold = (on) => { S.holding = on; dirty = true; };
  canvas.addEventListener('pointerdown', () => hold(true));
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((e) => canvas.addEventListener(e, () => hold(false)));
  requestAnimationFrame(loop);
}

function loop() {
  requestAnimationFrame(loop);
  let src;
  if (S.mode === 'live') {
    const img = video && video.videoWidth ? video : fallback;
    if (!img) return;
    const p = prepare(img);
    const prof = PROFILES[BOARDS[S.board].profile];
    src = { ...p, prof, raw: buildRaw(p.rgba, p.w, p.h, prof, 3 + frameNo++, true) };
    last = src;
  } else {
    if (!dirty) return;
    const sh = S.shot;
    src = { ...sh, prof: PROFILES[BOARDS[sh.board].profile] };
  }
  dirty = false;
  const out = S.holding ? isp(src.raw, src.w, src.h, src.prof)
    : isp(applyChannels(src.raw, src.w, src.h, resolved(), src.prof.black), src.w, src.h, src.prof);
  toCanvas(out, src.w, src.h, src.portrait, view);
  if (badge) badge.textContent = S.holding ? 'Original' : S.mode === 'rebend' ? 'Re-bending' : 'Live';
}

// ------------------------------------------------------------------ capture, review, gallery, re-bend
const shots = [];
let thumbEl = null;

function render(shot, bent) {
  const prof = PROFILES[BOARDS[shot.board].profile];
  const out = bent ? isp(applyChannels(shot.raw, shot.w, shot.h, resolved(shot.board, shot.panel), prof.black), shot.w, shot.h, prof)
    : isp(shot.raw, shot.w, shot.h, prof);
  return toCanvas(out, shot.w, shot.h, shot.portrait, document.createElement('canvas')).toDataURL('image/jpeg', 0.88);
}

function addShot(base) {
  const shot = { ...base, board: S.board, panel: clone(panel()), n: shots.length + 1 };
  shot.bent = render(shot, true); shot.clean = render(shot, false);
  shots.push(shot);
  if (thumbEl) thumbEl.style.backgroundImage = `url(${shot.bent})`;
  return shot;
}

export function capture() {
  if (S.mode === 'rebend') { review(addShot(S.shot)); return; }
  if (!last) return;
  review(addShot({ raw: last.raw.slice(), w: last.w, h: last.h, portrait: last.portrait }));
}

function overlay(cls, html) {
  const o = document.createElement('div'); o.className = 'overlay ' + cls; o.innerHTML = html;
  document.body.appendChild(o); return o;
}

function review(shot) {
  const o = overlay('review', `<img alt="Photo just taken" src="${shot.bent}"><p>Hold to compare with the original</p>`);
  const img = o.querySelector('img');
  let timer = setTimeout(() => o.remove(), 2600), held = false;
  o.addEventListener('pointerdown', () => { held = true; clearTimeout(timer); img.src = shot.clean; });
  o.addEventListener('pointerup', () => { img.src = shot.bent; if (held) timer = setTimeout(() => o.remove(), 900); held = false; });
  o.addEventListener('click', () => { if (!held) o.remove(); });
}

export function mountThumb(el) {
  thumbEl = el;
  el.setAttribute('aria-label', 'Open your shots');
  el.addEventListener('click', openGallery);
}

function openGallery() {
  const o = overlay('gallery', `<header><b>Your shots</b><button type="button" class="close">Close</button></header>
    <div class="grid">${shots.length ? shots.slice().reverse().map((s) => `<button type="button" data-n="${s.n}"><img alt="Shot ${s.n}" src="${s.bent}"></button>`).join('')
      : '<p class="empty">Shots you take appear here. Open one to bend it again.</p>'}</div>`);
  o.querySelector('.close').onclick = () => o.remove();
  o.querySelectorAll('[data-n]').forEach((b) => (b.onclick = () => { o.remove(); enterRebend(shots[+b.dataset.n - 1]); }));
}

let saved = null;
function enterRebend(shot) {
  if (S.mode === 'live') saved = { board: S.board, panels: clone(S.panels) };
  S.mode = 'rebend'; S.shot = shot; S.board = shot.board; S.panels[shot.board] = clone(shot.panel);
  document.body.classList.add('rebending');
  let bar = document.querySelector('.rebend-bar');
  if (!bar) {
    bar = overlay('rebend-bar', `<span>Bending shot ${shot.n} again</span>
      <button type="button" class="keep">Save version</button><button type="button" class="done">Back to camera</button>`);
    bar.querySelector('.keep').onclick = capture;
    bar.querySelector('.done').onclick = exitRebend;
  }
  bar.querySelector('span').textContent = `Bending shot ${shot.n} again`;
  changed();
}
function exitRebend() {
  S.mode = 'live'; S.shot = null; S.board = saved.board; S.panels = saved.panels;
  document.body.classList.remove('rebending');
  document.querySelector('.rebend-bar')?.remove();
  changed();
}
