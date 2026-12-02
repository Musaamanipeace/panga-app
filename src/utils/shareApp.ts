import { copyToClipboard, showToast } from "../components/ui";

export function getShareAppUrl(): string {
  const configured =
    typeof import.meta !== "undefined"
      ? (import.meta.env?.VITE_PUBLIC_APP_URL as string | undefined)?.trim()
      : undefined;
  if (configured) return configured;
  if (typeof window !== "undefined" && window.location?.origin) {
    return window.location.origin;
  }
  return "";
}

export async function shareApp(): Promise<"shared" | "copied" | "cancelled"> {
  const url = getShareAppUrl();
  if (!url) {
    showToast("Could not determine app link.", "error");
    return "cancelled";
  }

  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    try {
      await navigator.share({
        title: "Panga",
        text: "Capture thoughts, tasks, lists, notes, reminders, and links offline-first.",
        url,
      });
      return "shared";
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return "cancelled";
      }
      // Fall back cleanly to copying the URL below when Web Share rejects or is blocked.
    }
  }

  const ok = await copyToClipboard(url);
  if (ok) {
    showToast("App link copied to clipboard.", "success");
    return "copied";
  }
  showToast("Could not copy app link.", "error");
  return "cancelled";
}
