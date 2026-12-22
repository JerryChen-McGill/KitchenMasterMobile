const STORAGE_KEY = 'kitchen-master-show-touch-position';
const activePointers = new Map<number, HTMLDivElement>();
let enabled = readPreference();

function readPreference(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function positionIndicator(indicator: HTMLDivElement, event: PointerEvent) {
  indicator.style.left = `${event.clientX}px`;
  indicator.style.top = `${event.clientY}px`;
}

function clearIndicators() {
  for (const indicator of activePointers.values()) indicator.remove();
  activePointers.clear();
}

function onPointerDown(event: PointerEvent) {
  if (!enabled || event.pointerType !== 'touch') return;
  activePointers.get(event.pointerId)?.remove();
  const indicator = document.createElement('div');
  indicator.className = 'touch-indicator';
  indicator.setAttribute('aria-hidden', 'true');
  positionIndicator(indicator, event);
  document.body.appendChild(indicator);
  activePointers.set(event.pointerId, indicator);
}

function onPointerMove(event: PointerEvent) {
  if (event.pointerType !== 'touch') return;
  const indicator = activePointers.get(event.pointerId);
  if (indicator) positionIndicator(indicator, event);
}

function onPointerEnd(event: PointerEvent) {
  activePointers.get(event.pointerId)?.remove();
  activePointers.delete(event.pointerId);
}

function onVisibilityChange() {
  if (document.visibilityState !== 'visible') clearIndicators();
}

export function isTouchIndicatorEnabled() {
  return enabled;
}

export function setTouchIndicatorEnabled(value: boolean) {
  enabled = value;
  try {
    window.localStorage.setItem(STORAGE_KEY, String(enabled));
  } catch {
    // The toggle still works for this session when storage is unavailable.
  }
  if (!enabled) clearIndicators();
}

export function initTouchIndicator() {
  document.addEventListener('pointerdown', onPointerDown, true);
  document.addEventListener('pointermove', onPointerMove, true);
  document.addEventListener('pointerup', onPointerEnd, true);
  document.addEventListener('pointercancel', onPointerEnd, true);
  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('blur', clearIndicators);
  window.addEventListener('pagehide', clearIndicators);

  return () => {
    document.removeEventListener('pointerdown', onPointerDown, true);
    document.removeEventListener('pointermove', onPointerMove, true);
    document.removeEventListener('pointerup', onPointerEnd, true);
    document.removeEventListener('pointercancel', onPointerEnd, true);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('blur', clearIndicators);
    window.removeEventListener('pagehide', clearIndicators);
    clearIndicators();
  };
}

