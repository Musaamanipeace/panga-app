let orbVoiceHostCount = 0;
let orbSelectionHostCount = 0;

export function isOrbVoiceHosted(): boolean {
  return orbVoiceHostCount > 0;
}

export function isOrbSelectionHosted(): boolean {
  return orbSelectionHostCount > 0;
}

export function registerOrbVoiceHost(): () => void {
  orbVoiceHostCount += 1;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("panga-orb-voice-host", { detail: true }));
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    orbVoiceHostCount = Math.max(0, orbVoiceHostCount - 1);
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("panga-orb-voice-host", { detail: orbVoiceHostCount > 0 }),
      );
    }
  };
}

export function registerOrbSelectionHost(): () => void {
  orbSelectionHostCount += 1;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("panga-orb-selection-host", { detail: true }));
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    orbSelectionHostCount = Math.max(0, orbSelectionHostCount - 1);
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("panga-orb-selection-host", { detail: orbSelectionHostCount > 0 }),
      );
    }
  };
}
