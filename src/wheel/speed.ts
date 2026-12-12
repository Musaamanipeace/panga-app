// Shared pure speed & scroll pacing calculations for Wheel Typer
// (used across the Panga web app, Orb Wheel Typer dock, and Chrome/Firefox extension).

export const MIN_WHEEL_SPEED = 1;
export const MAX_WHEEL_SPEED = 100;
export const DEFAULT_WHEEL_SPEED = 80;
export const SPEED_STEP = 5;
export const HOLD_DELAY_MS = 320;

export function clampWheelSpeed(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_WHEEL_SPEED;
  return Math.min(MAX_WHEEL_SPEED, Math.max(MIN_WHEEL_SPEED, Math.round(value)));
}

/** Converts a 1..100 speed setting into scroll distance threshold (px) and step cooldown (ms). */
export function wheelSpeedParams(speed: number): { thresholdPx: number; cooldownMs: number } {
  const clamped = clampWheelSpeed(speed);
  if (clamped >= MAX_WHEEL_SPEED) {
    return { thresholdPx: 1, cooldownMs: 0 };
  }
  const t = (clamped - MIN_WHEEL_SPEED) / (MAX_WHEEL_SPEED - MIN_WHEEL_SPEED);
  const slow = 1 - t;
  return {
    thresholdPx: Math.round(40 + 960 * slow * slow),
    cooldownMs: Math.round(600 * slow * slow),
  };
}

/** Repeat interval (ms) while holding down the physical left/right wheel scroller buttons. */
export function holdRepeatMs(speed: number): number {
  const t = (clampWheelSpeed(speed) - MIN_WHEEL_SPEED) / (MAX_WHEEL_SPEED - MIN_WHEEL_SPEED);
  const slow = 1 - t;
  return Math.round(65 + 585 * slow * slow);
}

/** Human-friendly label for a 1..100 Wheel speed setting. */
export function wheelSpeedLabel(speed: number): string {
  const clamped = clampWheelSpeed(speed);
  if (clamped <= 10) return `${clamped}% · Ultra slow`;
  if (clamped <= 30) return `${clamped}% · Very slow`;
  if (clamped <= 55) return `${clamped}% · Slow`;
  if (clamped <= 85) return `${clamped}% · Normal`;
  return `${clamped}% · Fast`;
}

/** Normalizes wheel deltaY across pixel, line, and page scroll modes into pixels. */
export function normalizeWheelDeltaY(e: { deltaY: number; deltaMode: number }): number {
  if (e.deltaMode === 1) return e.deltaY * 32;
  if (e.deltaMode === 2) return e.deltaY * 320;
  return e.deltaY;
}
