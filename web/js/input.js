// locks in the frame: input events -> wasm push_input (keys, pointers, focus loss, gamepad)
import { INPUT } from '../protocol.generated.js';

const GAMEPAD_KEYS = { left: 65, right: 68, jump: 32, call: 67, watch: 86, intent: 88, back: 27 };

export function createInput({ canvas, getLogical, send, protocol }) {
  const KEYCODES = protocol.KEYCODES;
  const pressed = new Set();
  const pointers = new Set();
  const pads = new Map();

  function keyEvent(code, down) {
    send(down ? INPUT.keyDown : INPUT.keyUp, code, 0, 0, 0);
  }

  window.addEventListener('keydown', (e) => {
    const code = KEYCODES[e.code];
    if (code === undefined) return;
    e.preventDefault();
    if (e.repeat) return;
    pressed.add(e.code);
    keyEvent(code, true);
  });
  window.addEventListener('keyup', (e) => {
    const code = KEYCODES[e.code];
    if (code === undefined) return;
    e.preventDefault();
    pressed.delete(e.code);
    keyEvent(code, false);
  });

  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    const id = e.pointerId >>> 0;
    pointers.add(id);
    const [lx, ly] = getLogical(e.clientX, e.clientY);
    send(INPUT.pointerDown, id, 0, lx, ly);
  });
  window.addEventListener('pointermove', (e) => {
    const id = e.pointerId >>> 0;
    if (!pointers.has(id)) return;
    const [lx, ly] = getLogical(e.clientX, e.clientY);
    send(INPUT.pointerMove, id, 0, lx, ly);
  });
  function endPointer(e) {
    const id = e.pointerId >>> 0;
    if (!pointers.has(id)) return;
    pointers.delete(id);
    const [lx, ly] = getLogical(e.clientX, e.clientY);
    send(INPUT.pointerUp, id, 0, lx, ly);
  }
  window.addEventListener('pointerup', endPointer, true);
  window.addEventListener('pointercancel', endPointer, true);
  window.addEventListener('blur', () => {
    for (const code of pressed) keyEvent(KEYCODES[code], false);
    for (const id of pointers) send(INPUT.pointerUp, id, 0, 0, 0);
    pressed.clear();
    pointers.clear();
    send(INPUT.focusLost, 0, 0, 0, 0);
  });

  // Gamepad support: sticks/dpad steer, A hops, X calls, Y watches, B cycles intent, Start backs out.
  function pollGamepads() {
    if (!navigator.getGamepads) return;
    const list = navigator.getGamepads();
    for (const gp of list) {
      if (!gp) continue;
      const prev = pads.get(gp.index) || { left: false, right: false, jump: false, call: false, watch: false, intent: false, back: false };
      const ax = gp.axes[0] || 0;
      const btn = (i) => !!(gp.buttons[i] && gp.buttons[i].pressed);
      const next = {
        left: ax < -0.35 || btn(14),
        right: ax > 0.35 || btn(15),
        jump: btn(0),
        call: btn(2),
        watch: btn(3),
        intent: btn(1),
        back: btn(9),
      };
      for (const k of Object.keys(next)) {
        if (next[k] !== prev[k]) keyEvent(GAMEPAD_KEYS[k], next[k]);
      }
      pads.set(gp.index, next);
    }
  }

  return { pollGamepads };
}
