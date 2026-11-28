/**
 * Gauntlet touch controls. A floating stick on the left half moves the fighter camera-relative;
 * dragging anywhere else on the stage turns the camera (or sets the cut while Blade is held).
 * Buttons feed the same latched presses and held state as the keyboard and mouse (input.js), so
 * the simulation sees identical input frames whichever device produced them.
 *
 * Shown on coarse pointers and after the first touch; hidden again by mouse or keyboard use.
 * 'Cut mode' is the hold-V slowed-time blade: swipe to set the cut, then tap Cut.
 */
const BUTTONS = [
  // [label, key, hold, group]
  ['Cut', 'lmb', true, 'main'], ['Heavy', 'rmb', true, 'main'], ['Guard', 'f', true, 'main'],
  ['Dodge', 'q', false, 'main'], ['Jump', 'space', true, 'main'], ['Slide', 'c', false, 'main'],
  ['Gun', 'tab', false, 'side'], ['Next', 'x', false, 'side'], ['Pulse', 'r', false, 'side'],
  ['Finish', 'e', false, 'side'], ['Stance', 'z', false, 'side'], ['Cut mode', 'v', true, 'side'],
  ['Sprint', 'shiftleft', true, 'side'], ['Tactics', 't', false, 'side'],
  ['1', '1', false, 'abilities'], ['2', '2', false, 'abilities'], ['3', '3', false, 'abilities'], ['4', '4', false, 'abilities'],
];
const LOOK = 0.0055; // radians per CSS pixel of drag

export function installTouch({ root, stage, input, cam, view }) {
  const pad = document.createElement('div');
  pad.className = 'ah-touch';
  pad.setAttribute('aria-label', 'Gauntlet touch controls');
  pad.hidden = true;
  const stick = document.createElement('div');
  stick.className = 'ah-stick';
  stick.innerHTML = '<i></i>';
  const knob = stick.firstChild;
  const groups = Object.fromEntries(['main', 'side', 'abilities'].map((name) => {
    const el = document.createElement('div');
    el.className = `ah-touch-${name}`;
    return [name, el];
  }));
  const buttons = new Map();
  for (const [label, key, hold, group] of BUTTONS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.dataset.key = key;
    if (hold) button.dataset.hold = '';
    groups[group].append(button);
    buttons.set(key, button);
  }
  pad.append(stick, ...Object.values(groups));
  root.append(pad);

  const show = (on) => {
    pad.hidden = !on;
    document.body.classList.toggle('ah-touching', on);
  };
  if (matchMedia('(pointer: coarse)').matches) show(true);
  addEventListener('touchstart', () => show(true), { passive: true, capture: true });
  addEventListener('keydown', () => show(false));
  stage.addEventListener('mousemove', (e) => { if (!e.sourceCapabilities?.firesTouchEvents && (e.movementX || e.movementY)) show(false); });

  // Buttons: pointer capture keeps a held button down while the thumb slides off it.
  for (const button of buttons.values()) {
    const key = button.dataset.key;
    const hold = button.hasAttribute('data-hold');
    button.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      button.setPointerCapture?.(e.pointerId);
      button.classList.add('on');
      input.press(key);
      // The Cut button fires in gun mode (fire reads the same edge and held state as LMB).
      if (!hold) setTimeout(() => input.lift(key), 0);
    });
    const up = () => { button.classList.remove('on'); if (hold) input.lift(key); };
    button.addEventListener('pointerup', up);
    button.addEventListener('pointercancel', up);
    button.addEventListener('lostpointercapture', up);
  }

  // Stick and look: one pointer each. The stick appears where the left thumb lands.
  let move = null, look = null;
  const radius = () => Math.max(42, Math.min(70, stage.clientWidth * 0.09));
  stage.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' || pad.hidden || !input.enabled) return;
    const box = stage.getBoundingClientRect();
    if (!move && e.clientX - box.left < box.width * 0.45) {
      move = { id: e.pointerId, x: e.clientX, y: e.clientY };
      stick.style.left = `${e.clientX - box.left}px`;
      stick.style.top = `${e.clientY - box.top}px`;
      stick.classList.add('on');
      input.stick = [0, 0];
    } else if (!look) {
      look = { id: e.pointerId, x: e.clientX, y: e.clientY };
    }
    stage.setPointerCapture?.(e.pointerId);
  });
  stage.addEventListener('pointermove', (e) => {
    if (move?.id === e.pointerId) {
      const r = radius();
      let dx = (e.clientX - move.x) / r, dy = (e.clientY - move.y) / r;
      const l = Math.hypot(dx, dy);
      if (l > 1) { dx /= l; dy /= l; }
      input.stick = [dx, dy];
      knob.style.transform = `translate(${dx * r * 0.6}px, ${dy * r * 0.6}px)`;
    } else if (look?.id === e.pointerId) {
      const dx = e.clientX - look.x, dy = e.clientY - look.y;
      look.x = e.clientX; look.y = e.clientY;
      if (input.down.has('v')) input.swipe(dx, dy);
      else cam.look(dx * LOOK, dy * LOOK);
    }
  });
  const end = (e) => {
    if (move?.id === e.pointerId) {
      move = null;
      input.stick = null;
      knob.style.transform = '';
      stick.classList.remove('on');
    }
    if (look?.id === e.pointerId) look = null;
  };
  stage.addEventListener('pointerup', end);
  stage.addEventListener('pointercancel', end);

  // Labels follow the mode: Cut fires in gun mode, Gun becomes Blade.
  let mode = '';
  function update() {
    const game = view.game;
    if (!game || pad.hidden) return;
    const next = game.p.mode;
    if (next === mode) return;
    mode = next;
    buttons.get('lmb').textContent = next === 'gun' ? 'Fire' : 'Cut';
    buttons.get('rmb').textContent = next === 'gun' ? 'Aim' : 'Heavy';
    buttons.get('tab').textContent = next === 'gun' ? 'Sword' : 'Gun';
    buttons.get('r').textContent = next === 'gun' ? 'Reload' : 'Pulse';
  }
  return { element: pad, show, update, buttons };
}
