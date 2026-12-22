// How often a running match is drawn. Battery saver halves the frames; the sim keeps its 20 ticks per second.
export const FRAME_RATE = 60, SAVER_FRAME_RATE = 30;
const KEY = 'batterySaver';

export function readBatterySaver(storage) {
  try { return storage?.getItem(KEY) === 'on'; } catch { return false; /* Storage may be unavailable. */ }
}
export function saveBatterySaver(on, storage) {
  try { storage?.setItem(KEY, on ? 'on' : 'off'); } catch { /* The setting still applies to this page. */ }
}
// Milliseconds between frames; ?fps= overrides the setting.
export function frameInterval(search, batterySaver) {
  const requested = Number(new URLSearchParams(search).get('fps'));
  return 1000 / (requested > 0 ? requested : batterySaver ? SAVER_FRAME_RATE : FRAME_RATE);
}
