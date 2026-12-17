// Glue between the simulation state and the hardware controls, shared by the three layouts.
import { S, BOARDS, OUTPUTS, panel, oppBit, changed, onChange, setBoard, randomise,
  startCamera, mountViewfinder, mountThumb, capture } from './shared.js';
import { toggle, slidePot, rotary, led } from './controls.js';

/** All the controls for channel i of the current board. */
export function channel(i, { potVertical = false, rotSize = 84 } = {}) {
  const def = BOARDS[S.board].channels[i], ch = () => panel()[i];
  const set = (k, v) => { ch()[k] = v; changed(); };
  const parts = {
    name: def.name,
    led: led(() => ch().out !== 'OFF'),
    input: toggle({ name: `${def.name} reads`, get: () => def.inputs.indexOf(ch().input),
      set: (v) => set('input', def.inputs[v]),
      labels: () => def.inputs.map((x) => (x === 'OPP' ? `OPP·${oppBit(i).slice(1)}` : x)) }),
    pol: toggle({ name: `${def.name} polarity`, labels: ['NORM', 'INV'],
      get: () => (ch().pol === '-' ? 1 : 0), set: (v) => set('pol', v ? '-' : '+') }),
    pot: slidePot({ name: `${def.name} smear`, vertical: potVertical, get: () => ch().pot, set: (v) => set('pot', v) }),
    out: rotary({ name: `${def.name} writes to`, size: rotSize, options: OUTPUTS.map((o) => [o, o]),
      get: () => ch().out, set: (v) => set('out', v) }),
  };
  parts.sync = () => ['led', 'input', 'pol', 'pot', 'out'].forEach((k) => parts[k].sync());
  return parts;
}

/** Board selector: 2X / 3X segmented control. */
export function boardSwitch(el) {
  el.className = 'seg';
  el.innerHTML = Object.keys(BOARDS).map((b) => `<button type="button" data-b="${b}">${b}</button>`).join('');
  el.querySelectorAll('button').forEach((btn) => (btn.onclick = () => setBoard(btn.dataset.b)));
  onChange(() => el.querySelectorAll('button').forEach((btn) => btn.setAttribute('aria-pressed', btn.dataset.b === S.board)));
}

/** Rebuilds the board when the board type changes, otherwise just syncs the controls. */
export function mountBoard(build) {
  let built = null, chans = [];
  onChange(() => {
    if (built !== S.board) { built = S.board; chans = build(BOARDS[S.board]); }
    chans.forEach((c) => c.sync());
  });
}

/** Common wiring: camera, viewfinder, shutter, thumbnail, random. */
export async function boot({ canvas, badge, shutter, thumb, random }) {
  mountViewfinder(canvas, badge);
  shutter.onclick = capture;
  mountThumb(thumb);
  if (random) random.onclick = randomise;
  document.addEventListener('keydown', (e) => { if (e.key === ' ' && e.target === document.body) { e.preventDefault(); capture(); } });
  const ok = await startCamera();
  if (!ok) badge.dataset.note = 'test scene';
}
export { S, BOARDS };
