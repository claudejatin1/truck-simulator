// Keyboard and multi-touch controls, merged into one set of driving inputs.

import { clamp } from './noise.js';

const KEYS = {
  KeyW: 'gas', ArrowUp: 'gas', KeyS: 'back', ArrowDown: 'back',
  KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right', Space: 'hand',
  ShiftLeft: 'soft', ShiftRight: 'soft',
};
const ACTIONS = { KeyC: 'camera', KeyH: 'horn', KeyL: 'lights', KeyR: 'recover', KeyP: 'pause', Escape: 'pause' };

export class Input {
  /** pads: elements with data-pad="gas|brake|left|right|hand|reverse|horn|camera" */
  constructor(root, pads, onAction) {
    this.keys = new Set();
    this.touch = new Set();
    this.pads = pads;
    this.onAction = onAction;
    this.enabled = false;
    this.pointers = new Map();
    this.amount = { left: 1, right: 1 }; // how far each steering pad is pressed outwards
    this.dir = 1;
    this.handLock = false;
    this.out = { throttle: 0, brake: 0, steer: 0, hand: false, dir: 1 };

    addEventListener('keydown', (e) => {
      if (!this.enabled && e.code !== 'Escape') return;
      if (KEYS[e.code]) {
        this.keys.add(KEYS[e.code]);
        e.preventDefault();
      } else if (ACTIONS[e.code] && !e.repeat) {
        onAction(ACTIONS[e.code], true);
        e.preventDefault();
      }
    });
    addEventListener('keyup', (e) => {
      if (KEYS[e.code]) this.keys.delete(KEYS[e.code]);
      else if (ACTIONS[e.code] === 'horn') onAction('horn', false);
    });
    addEventListener('blur', () => this.release());

    // Every finger is tracked on its own, and may slide from one pad to the next.
    const move = (e) => {
      if (!this.pointers.has(e.pointerId)) return;
      this.pointers.set(e.pointerId, this.hit(e.clientX, e.clientY, this.pointers.get(e.pointerId)));
      this.refresh();
      e.preventDefault();
    };
    const up = (e) => {
      if (!this.pointers.delete(e.pointerId)) return;
      this.refresh();
    };
    root.addEventListener('pointerdown', (e) => {
      if (!this.enabled) return;
      const pad = this.hit(e.clientX, e.clientY, null);
      if (!pad) return;
      e.preventDefault();
      this.pointers.set(e.pointerId, pad);
      this.refresh();
      this.press(pad);
    });
    addEventListener('pointermove', move, { passive: false });
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);
    root.addEventListener('contextmenu', (e) => e.preventDefault());
    // iOS: stop double-tap zoom, text selection and page bounce over the controls.
    root.addEventListener('touchstart', (e) => e.target.closest('[data-pad]') && e.cancelable && e.preventDefault(), { passive: false });
    document.addEventListener('gesturestart', (e) => e.preventDefault());
  }

  hit(x, y, current) {
    let best = null;
    let score = 26; // generous margin around each pad
    for (const el of this.pads) {
      const r = el.getBoundingClientRect();
      if (!r.width) continue;
      const dx = Math.max(r.left - x, 0, x - r.right);
      const dy = Math.max(r.top - y, 0, y - r.bottom);
      const d = Math.hypot(dx, dy);
      if (d < score) {
        score = d;
        best = el.dataset.pad;
      }
    }
    // Sliding only swaps between held controls; it never fires a tap button.
    this.measure(best, x);
    if (current) {
      const held = ['left', 'right', 'gas', 'brake'];
      if (!held.includes(current)) return current;
      return best && held.includes(best) ? best : null;
    }
    return best;
  }

  /** Steering pads work like a slider: a little near the middle of the screen, full lock further out. */
  measure(pad, x) {
    if (pad !== 'left' && pad !== 'right') return;
    const r = this.pads.find((el) => el.dataset.pad === pad).getBoundingClientRect();
    const out = clamp((pad === 'left' ? r.right - x : x - r.left) / r.width, 0, 1);
    this.amount[pad] = out < 0.5 ? 0.12 + out * 1.52 : 0.88 + (out - 0.5) * 0.4;
  }

  press(pad) {
    if (pad === 'reverse') {
      this.dir = -this.dir;
      this.onAction('gear', this.dir);
    } else if (pad === 'hand') this.handLock = !this.handLock;
    else if (pad === 'horn') this.onAction('horn', true);
    else if (pad === 'camera' || pad === 'pause') this.onAction(pad, true);
    navigator.vibrate?.(8);
    this.paint();
  }

  refresh() {
    const before = this.touch.has('horn');
    this.touch = new Set([...this.pointers.values()].filter(Boolean));
    if (before && !this.touch.has('horn')) this.onAction('horn', false);
    this.paint();
  }

  paint() {
    for (const el of this.pads) {
      const p = el.dataset.pad;
      el.classList.toggle('on', this.touch.has(p) || (p === 'hand' && this.handLock) || (p === 'reverse' && this.dir < 0));
    }
  }

  release() {
    this.keys.clear();
    this.pointers.clear();
    this.refresh();
  }

  reset() {
    this.release();
    this.dir = 1;
    this.handLock = false;
    this.paint();
  }

  /** Driving inputs for this frame. */
  read(speed) {
    const o = this.out;
    const k = (n) => this.keys.has(n) || this.touch.has(n);
    const key = this.keys.has('soft') ? 0.35 : 1;
    const turn = (n) => (this.keys.has(n) ? key : this.touch.has(n) ? this.amount[n] : 0);
    o.steer = clamp(turn('left') - turn('right'), -1, 1);
    o.throttle = 0;
    o.brake = this.touch.has('brake') ? 1 : 0;
    o.hand = this.keys.has('hand') || this.handLock;
    const dir = this.dir;
    if (this.keys.has('gas')) this.dir = 1;
    // S brakes first and only then selects reverse.
    if (this.keys.has('back')) {
      if (speed > 0.6) o.brake = 1;
      else this.dir = -1;
    }
    if (dir !== this.dir) this.paint();
    if (this.keys.has('gas') || this.touch.has('gas') || (this.keys.has('back') && this.dir < 0)) {
      // Changing direction at speed uses the brakes until the truck has nearly stopped.
      if (speed * this.dir < -1.4) o.brake = 1;
      else {
        o.throttle = 1;
        if (this.handLock && this.touch.has('gas')) {
          this.handLock = false;
          o.hand = this.keys.has('hand');
          this.paint();
        }
      }
    }
    o.dir = this.dir;
    return o;
  }
}
