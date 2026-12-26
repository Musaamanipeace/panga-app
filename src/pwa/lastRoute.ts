// src/pwa/lastRoute.ts
// Remembers the user's last authenticated in-app route so if a mobile OS discards
// the backgrounded PWA tab on low memory, reopening Panga restores where they left off.

export const LAST_ROUTE_STORAGE_KEY = "panga_last_route_v1";

const DEFAULT_HOME_URL = "/home?tab=Home";
const RESTORE_BLOCKED_PATHS = new Set(["/", "/wheel-window"]);

export function shouldRecordRoute(pathname: string): boolean {
  const normalized = pathname.replace(/\/+$/, "") || "/";
  if (RESTORE_BLOCKED_PATHS.has(normalized)) return false;
  return normalized.startsWith("/");
}

export function saveLastRoute(pathname: string, search = "", hash = ""): void {
  if (typeof localStorage === "undefined") return;
  if (!shouldRecordRoute(pathname)) return;
  const full = `${pathname}${search}${hash}`;
  try {
    localStorage.setItem(LAST_ROUTE_STORAGE_KEY, full);
  } catch {
    // Ignore storage errors.
  }
}

export function getSavedLastRoute(): string | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(LAST_ROUTE_STORAGE_KEY);
    if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return null;
    return raw;
  } catch {
    return null;
  }
}

export function clearLastRoute(): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.removeItem(LAST_ROUTE_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

/**
 * Returns the saved route to restore on cold launch if the browser opened the
 * generic manifest start_url (`/home?tab=Home`) with no explicit deep link.
 */
export function resolveColdStartRestoreRoute(
  currentPathname: string,
  currentSearch: string,
  savedRoute: string | null = getSavedLastRoute()
): string | null {
  if (!savedRoute || savedRoute === DEFAULT_HOME_URL) return null;
  const normalizedPath = currentPathname.replace(/\/+$/, "") || "/";
  const isGenericHomeLaunch =
    normalizedPath === "/home" &&
    (!currentSearch || currentSearch === "?tab=Home");
  if (!isGenericHomeLaunch) return null;
  if (savedRoute === `${currentPathname}${currentSearch}`) return null;
  return savedRoute;
}
