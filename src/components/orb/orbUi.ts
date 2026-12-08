/**
 * True when an event target is part of the Orb's own controls (the Orb, its ring,
 * Back/Forward/Execute and the layer-jump button). Dropdowns that close on an outside
 * press must ignore these, otherwise driving a dropdown with the Orb closes it.
 */
export function isOrbUiTarget(target: EventTarget | null): boolean {
  const el = target as Element | null;
  return Boolean(el && typeof el.closest === "function" && el.closest("[data-orb-ui]"));
}
