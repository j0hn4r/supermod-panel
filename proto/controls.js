// Real-looking hardware controls. Each returns { el, sync } and reads/writes through get/set,
// so layouts can rebuild cheaply: call sync() after any change.

const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };

/** Bat-handle toggle switch, two positions. labels: [up, down] or a function returning them. */
export function toggle({ name, labels, get, set, horizontal = false }) {
  const b = el('button', 'tog' + (horizontal ? ' h' : ''));
  b.type = 'button';
  b.innerHTML = '<span class="tog-lbl"></span><span class="tog-body"><span class="tog-nut"></span><span class="tog-bat"></span></span><span class="tog-lbl"></span>';
  const [la, lb] = b.querySelectorAll('.tog-lbl');
  b.onclick = () => set(1 - get());
  const sync = () => {
    const L = typeof labels === 'function' ? labels() : labels, v = get();
    la.textContent = L[0]; lb.textContent = L[1];
    b.dataset.pos = v;
    b.setAttribute('aria-label', `${name}: ${L[v]}. Tap to switch to ${L[1 - v]}.`);
  };
  sync();
  return { el: b, sync };
}

/** Slide potentiometer, 0..1. Drag the cap or tap the track; arrow keys nudge it. */
export function slidePot({ name, get, set, vertical = false }) {
  const w = el('div', 'pot' + (vertical ? ' v' : ''), '<span class="pot-track"><span class="pot-cap"></span></span>');
  w.tabIndex = 0; w.setAttribute('role', 'slider'); w.setAttribute('aria-label', name);
  w.setAttribute('aria-valuemin', '0'); w.setAttribute('aria-valuemax', '100');
  const track = w.querySelector('.pot-track');
  const at = (e) => {
    const r = track.getBoundingClientRect();
    const v = vertical ? 1 - (e.clientY - r.top) / r.height : (e.clientX - r.left) / r.width;
    set(Math.min(1, Math.max(0, v)));
  };
  w.addEventListener('pointerdown', (e) => { w.setPointerCapture(e.pointerId); at(e); e.preventDefault(); });
  w.addEventListener('pointermove', (e) => { if (w.hasPointerCapture(e.pointerId)) at(e); });
  w.addEventListener('keydown', (e) => {
    const d = { ArrowUp: 0.05, ArrowRight: 0.05, ArrowDown: -0.05, ArrowLeft: -0.05 }[e.key];
    if (d) { e.preventDefault(); set(Math.min(1, Math.max(0, get() + d))); }
  });
  const sync = () => { const v = get(); w.style.setProperty('--v', v); w.setAttribute('aria-valuenow', Math.round(v * 100)); };
  sync();
  return { el: w, sync };
}

/** Rotary selector switch. Tap the knob to step, tap a marking to jump, or drag round. */
export function rotary({ name, options, get, set, size = 84 }) {
  const n = options.length, span = 200, start = -span / 2;            // markings over 200 degrees
  const angle = (i) => start + (span * i) / (n - 1);
  const w = el('div', 'rot'); w.style.setProperty('--size', size + 'px');
  w.tabIndex = 0; w.setAttribute('role', 'slider'); w.setAttribute('aria-label', name);
  const marks = options.map(([v, label], i) => {
    const m = el('button', 'rot-mark', label); m.type = 'button'; m.tabIndex = -1;
    const a = angle(i) * Math.PI / 180, R = 0.5;
    m.style.left = `calc(50% + ${Math.sin(a) * R * 100}%)`; m.style.top = `calc(50% - ${Math.cos(a) * R * 100}%)`;
    m.onclick = (e) => { e.stopPropagation(); set(v); };
    w.appendChild(m); return m;
  });
  const knob = el('span', 'rot-knob', '<span class="rot-pointer"></span>'); w.appendChild(knob);
  const index = () => Math.max(0, options.findIndex(([v]) => v === get()));
  let dragged = false;
  knob.addEventListener('pointerdown', (e) => { knob.setPointerCapture(e.pointerId); dragged = false; e.preventDefault(); });
  knob.addEventListener('pointermove', (e) => {
    if (!knob.hasPointerCapture(e.pointerId)) return;
    const r = w.getBoundingClientRect(), dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
    if (Math.hypot(dx, dy) < 12) return;
    const a = Math.atan2(dx, -dy) * 180 / Math.PI;
    let best = 0; options.forEach((_, i) => { if (Math.abs(angle(i) - a) < Math.abs(angle(best) - a)) best = i; });
    if (best !== index()) { dragged = true; set(options[best][0]); }
  });
  knob.addEventListener('pointerup', () => { if (!dragged) set(options[(index() + 1) % n][0]); });
  w.addEventListener('keydown', (e) => {
    const d = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key];
    if (d) { e.preventDefault(); set(options[(index() + d + n) % n][0]); }
  });
  const sync = () => {
    const i = index();
    knob.style.transform = `rotate(${angle(i)}deg)`;
    marks.forEach((m, k) => m.classList.toggle('on', k === i));
    w.setAttribute('aria-valuetext', options[i][1]);
  };
  sync();
  return { el: w, sync };
}

/** Indicator LED: lit while get() is true. */
export function led(get, color = 'red') {
  const l = el('span', 'led ' + color);
  return { el: l, sync: () => l.classList.toggle('on', !!get()) };
}
