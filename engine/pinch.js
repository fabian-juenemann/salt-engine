// Lightweight multi-pointer 2-finger pinch-to-zoom, drag, and tap tracker.
// Suppresses accidental tap-picks on pinch release and hands off smoothly to 1-finger drag.

import { clamp } from './math.js';

export function attachPinchTracker(element, {
  onPinch,
  onDrag,
  onDragStart,
  onDragEnd,
  onTap,
  minDist = 8,
  tapThreshold = 6,
  minRatio = 0.72,
  maxRatio = 1.38
} = {}) {
  const pointers = new Map();
  let dragging = false;
  let dragDist = 0;
  let lastX = 0;
  let lastY = 0;
  let pinchDist = 0;

  const span = () => {
    if (pointers.size < 2) return 0;
    const it = pointers.values();
    const a = it.next().value;
    const b = it.next().value;
    return Math.hypot(a.x - b.x, a.y - b.y);
  };

  const onDown = ev => {
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    try { element.setPointerCapture(ev.pointerId); } catch {}
    if (pointers.size >= 2) {
      if (dragging) onDragEnd?.(ev);
      dragging = false;
      dragDist = 999;
      pinchDist = span();
      return;
    }
    dragging = true;
    dragDist = 0;
    lastX = ev.clientX;
    lastY = ev.clientY;
    onDragStart?.(ev);
  };

  const onMove = ev => {
    if (pointers.has(ev.pointerId)) {
      pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    }
    if (pointers.size >= 2) {
      const cur = span();
      if (pinchDist > minDist && cur > minDist) {
        const ratio = clamp(pinchDist / cur, minRatio, maxRatio);
        pinchDist = cur;
        onPinch?.(ratio, ev);
      } else {
        pinchDist = cur;
      }
      return;
    }
    if (dragging) {
      const dx = ev.clientX - lastX;
      const dy = ev.clientY - lastY;
      lastX = ev.clientX;
      lastY = ev.clientY;
      dragDist += Math.hypot(dx, dy);
      onDrag?.(dx, dy, ev);
    }
  };

  const finish = (ev, allowTap) => {
    pointers.delete(ev.pointerId);
    if (pointers.size >= 2) {
      pinchDist = span();
      return;
    }
    pinchDist = 0;
    if (pointers.size === 1) {
      const rem = pointers.values().next().value;
      lastX = rem.x;
      lastY = rem.y;
      dragging = true;
      dragDist = 999;
      return;
    }
    const wasDragging = dragging;
    dragging = false;
    if (wasDragging) onDragEnd?.(ev);
    if (allowTap && wasDragging && dragDist < tapThreshold) {
      onTap?.(ev);
    }
  };

  const onUp = ev => finish(ev, true);
  const onCancel = ev => finish(ev, false);

  element.addEventListener('pointerdown', onDown);
  element.addEventListener('pointermove', onMove);
  element.addEventListener('pointerup', onUp);
  element.addEventListener('pointercancel', onCancel);

  return {
    get activeCount() { return pointers.size; },
    dispose() {
      element.removeEventListener('pointerdown', onDown);
      element.removeEventListener('pointermove', onMove);
      element.removeEventListener('pointerup', onUp);
      element.removeEventListener('pointercancel', onCancel);
      pointers.clear();
    }
  };
}
