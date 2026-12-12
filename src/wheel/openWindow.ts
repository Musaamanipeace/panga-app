export const WHEEL_WINDOW_PATH = "/wheel";

/**
 * Opens Wheel Typer in a small window. Call it directly from a click handler,
 * or popup blockers will refuse. The size is only a hint. Returns false if blocked.
 */
export function openWheelWindow(): boolean {
  const opened = window.open(WHEEL_WINDOW_PATH, "panga-wheel-typer", "popup,width=480,height=680");
  opened?.focus();
  return opened !== null;
}
