import { useEffect, useState } from "react";
import { homeTabRoute, normalizeHomeTabId } from "../shortcuts";
import { accountDb } from "./accountDb";
import { APP_TAB_ROUTES, PANGA_APP_ROUTES, SETTINGS_GROUPS } from "./appRoutes";
import { addClip, clipTitle } from "./clips";
import { isTaskListArchived, readWorkspaceTablesForSearch } from "./db";
import { listReminderFolders } from "./reminderFolders";
import { listReminders } from "./reminders";
import { sanitizeExternalHttpUrl, type ReferenceEntityType } from "./referenceRoutes";
import { getActiveWorkspaceId } from "./workspaceState";
import { showToast } from "../components/ui";

export interface RouteReferenceDescriptor {
  token: string;
  label: string;
  route: string;
}

interface PublishedEntry {
  sourceId: string;
  priority: number;
  seq: number;
  descriptor: RouteReferenceDescriptor;
}

const publishedSources = new Map<string, PublishedEntry>();
let publishSeq = 0;

export function sanitizeRefLabel(raw: string): string {
  return raw.replace(/[\]|]/g, " ").replace(/\s+/g, " ").trim();
}

export function buildRefToken(
  type: ReferenceEntityType,
  id: string,
  label?: string | null
): string {
  const cleanLabel = sanitizeRefLabel(label ?? "");
  return cleanLabel ? `[[ref:${type}:${id}|${cleanLabel}]]` : `[[ref:${type}:${id}]]`;
}

export function extractAttr(
  token: string,
  label?: string | null,
  route?: string | null
): Record<string, string> {
  const cleanLabel = sanitizeRefLabel(label ?? "") || "Link";
  const attrs: Record<string, string> = {
    "data-extract-token": token,
    "data-extract-label": cleanLabel,
  };
  if (route) {
    attrs["data-extract-route"] = route;
  }
  return attrs;
}

export function publishRouteReference(
  sourceId: string,
  descriptor: RouteReferenceDescriptor | null,
  priority = 1
): void {
  if (!descriptor) {
    publishedSources.delete(sourceId);
    return;
  }
  const cleanLabel = sanitizeRefLabel(descriptor.label) || descriptor.label.trim() || "Link";
  publishSeq += 1;
  publishedSources.set(sourceId, {
    sourceId,
    priority,
    seq: publishSeq,
    descriptor: {
      token: descriptor.token,
      label: cleanLabel,
      route: descriptor.route,
    },
  });
}

export function useRouteReference(
  sourceId: string,
  descriptor: RouteReferenceDescriptor | null,
  priority = 1
): void {
  const token = descriptor?.token ?? "";
  const label = descriptor?.label ?? "";
  const route = descriptor?.route ?? "";

  useEffect(() => {
    if (!token) {
      publishedSources.delete(sourceId);
      return;
    }
    publishRouteReference(sourceId, { token, label, route }, priority);
    return () => {
      publishedSources.delete(sourceId);
    };
  }, [sourceId, token, label, route, priority]);
}

export function getActiveRouteReference(): RouteReferenceDescriptor | null {
  let best: PublishedEntry | null = null;
  for (const entry of publishedSources.values()) {
    if (
      !best ||
      entry.priority > best.priority ||
      (entry.priority === best.priority && entry.seq > best.seq)
    ) {
      best = entry;
    }
  }
  return best ? best.descriptor : null;
}

export function resetRouteReferenceRegistryForTests(): void {
  publishedSources.clear();
  publishSeq = 0;
  resetScreenLinkExtractModeForTests();
}

export async function extractTargetToClipboard(
  token: string,
  label?: string | null
): Promise<"saved" | "duplicate" | "empty"> {
  const trimmed = token.trim();
  if (!trimmed) return "empty";
  const cleanLabel = sanitizeRefLabel(label ?? "") || "Link";
  const res = await addClip(trimmed, { title: cleanLabel });
  if (res === "duplicate") {
    showToast(`"${cleanLabel}" link is already at the top of Clipboard`, "info");
  } else if (res === "saved") {
    showToast(`Saved "${cleanLabel}" link to Clipboard`, "success");
  }
  return res;
}

export async function extractUrlToClipboard(
  url: string,
  label?: string | null
): Promise<"saved" | "duplicate" | "empty"> {
  const safeUrl = sanitizeExternalHttpUrl(url);
  if (!safeUrl) return "empty";
  const cleanLabel = (label ?? "").replace(/[[\]]/g, "").trim() || safeUrl;
  return extractTargetToClipboard(`[${cleanLabel}](${safeUrl})`, cleanLabel);
}

export interface ScreenExtractDomTarget {
  kind: "token" | "url" | "route";
  label: string;
  token?: string;
  url?: string;
  route?: string;
  element: Element;
}

export interface ScreenExtractHoverPreview {
  label: string;
  rect: { left: number; top: number; width: number; height: number } | null;
}

let screenExtractActive = false;
let currentHoverPreview: ScreenExtractHoverPreview | null = null;
let extractListenersAttached = false;
const extractModeSubscribers = new Set<(active: boolean) => void>();
const extractHoverSubscribers = new Set<(preview: ScreenExtractHoverPreview | null) => void>();

function toElement(target: EventTarget | null): Element | null {
  if (!target) return null;
  if (typeof Element !== "undefined" && target instanceof Element) return target;
  if (typeof Node !== "undefined" && target instanceof Node) return target.parentElement;
  return null;
}

function isExtractControlTarget(target: EventTarget | null): boolean {
  const el = toElement(target);
  return Boolean(el?.closest("[data-extract-control]"));
}

function deriveElementLabel(el: Element, fallback = "Link"): string {
  const explicit =
    el.getAttribute("data-extract-label") ??
    el.getAttribute("aria-label") ??
    el.getAttribute("title") ??
    el.textContent ??
    "";
  return sanitizeRefLabel(explicit).slice(0, 80) || fallback;
}

export function resolveTargetFromDomElement(
  target: EventTarget | null
): ScreenExtractDomTarget | null {
  const el = toElement(target);
  if (!el || el.closest("[data-extract-control]")) return null;

  const tokenEl = el.closest("[data-extract-token]");
  if (tokenEl) {
    const token = tokenEl.getAttribute("data-extract-token")?.trim() ?? "";
    if (token) {
      const route = tokenEl.getAttribute("data-extract-route")?.trim() || undefined;
      return {
        kind: "token",
        token,
        route,
        label: deriveElementLabel(tokenEl),
        element: tokenEl,
      };
    }
  }

  const routeEl = el.closest("[data-extract-route]");
  if (routeEl) {
    const route = routeEl.getAttribute("data-extract-route")?.trim() ?? "";
    if (route) {
      return {
        kind: "route",
        route,
        label: deriveElementLabel(routeEl, "Page link"),
        element: routeEl,
      };
    }
  }

  const anchorEl = el.closest("a[href]");
  if (anchorEl) {
    const href = anchorEl.getAttribute("href")?.trim() ?? "";
    if (href) {
      const safeExternal = sanitizeExternalHttpUrl(href);
      if (safeExternal) {
        return {
          kind: "url",
          url: safeExternal,
          label: deriveElementLabel(anchorEl, safeExternal),
          element: anchorEl,
        };
      }
      if (href.startsWith("/") || href.startsWith("#") || href.startsWith("?")) {
        return {
          kind: "route",
          route: href,
          label: deriveElementLabel(anchorEl, "Page link"),
          element: anchorEl,
        };
      }
    }
  }

  return null;
}

async function resolveRouteStringToDescriptor(routeStr: string): Promise<RouteReferenceDescriptor> {
  if (typeof window === "undefined") {
    return resolveRouteReferenceFromLocation(routeStr, "", "");
  }
  const parsed = new URL(routeStr, window.location.origin);
  return resolveRouteReferenceFromLocation(parsed.pathname, parsed.search, parsed.hash);
}

export async function extractTargetFromDomElement(
  target: EventTarget | null
): Promise<RouteReferenceDescriptor | null> {
  const resolved = resolveTargetFromDomElement(target);
  if (resolved) {
    if (resolved.kind === "token" && resolved.token) {
      await extractTargetToClipboard(resolved.token, resolved.label);
      return {
        token: resolved.token,
        label: resolved.label,
        route: resolved.route ?? "",
      };
    }
    if (resolved.kind === "url" && resolved.url) {
      await extractUrlToClipboard(resolved.url, resolved.label);
      return {
        token: `[${resolved.label}](${resolved.url})`,
        label: resolved.label,
        route: resolved.url,
      };
    }
    if (resolved.kind === "route" && resolved.route) {
      const desc = await resolveRouteStringToDescriptor(resolved.route);
      await extractTargetToClipboard(desc.token, desc.label);
      return desc;
    }
  }

  return extractCurrentRouteToClipboard();
}

function updateHoverPreview(target: EventTarget | null): void {
  const resolved = resolveTargetFromDomElement(target);
  let next: ScreenExtractHoverPreview | null = null;
  if (resolved) {
    const rawRect = resolved.element.getBoundingClientRect();
    const hasBox = rawRect.width > 0 && rawRect.height > 0;
    next = {
      label: resolved.label,
      rect: hasBox
        ? {
            left: Math.round(rawRect.left),
            top: Math.round(rawRect.top),
            width: Math.round(rawRect.width),
            height: Math.round(rawRect.height),
          }
        : null,
    };
  }
  const same =
    currentHoverPreview?.label === next?.label &&
    currentHoverPreview?.rect?.left === next?.rect?.left &&
    currentHoverPreview?.rect?.top === next?.rect?.top &&
    currentHoverPreview?.rect?.width === next?.rect?.width &&
    currentHoverPreview?.rect?.height === next?.rect?.height;
  if (same) return;
  currentHoverPreview = next;
  for (const fn of extractHoverSubscribers) {
    fn(currentHoverPreview);
  }
}

function onExtractCapturePointerBlock(e: Event): void {
  if (!screenExtractActive) return;
  if (isExtractControlTarget(e.target)) return;
  if (e.type === "mousedown" || e.type === "contextmenu") {
    e.preventDefault();
  }
  e.stopPropagation();
  e.stopImmediatePropagation();
}

function onExtractCaptureHover(e: Event): void {
  if (!screenExtractActive) return;
  updateHoverPreview(e.target);
}

function onExtractCaptureClick(e: Event): void {
  if (!screenExtractActive) return;
  if (isExtractControlTarget(e.target)) return;
  e.preventDefault();
  e.stopPropagation();
  e.stopImmediatePropagation();
  const target = e.target;
  stopScreenLinkExtraction();
  void extractTargetFromDomElement(target);
}

function onExtractCaptureKeyDown(e: KeyboardEvent): void {
  if (!screenExtractActive) return;
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    stopScreenLinkExtraction();
  }
}

function attachExtractCaptureListeners(): void {
  if (extractListenersAttached || typeof window === "undefined") return;
  extractListenersAttached = true;
  window.addEventListener("pointerdown", onExtractCapturePointerBlock, true);
  window.addEventListener("mousedown", onExtractCapturePointerBlock, true);
  window.addEventListener("touchstart", onExtractCapturePointerBlock, true);
  window.addEventListener("pointerup", onExtractCapturePointerBlock, true);
  window.addEventListener("mouseup", onExtractCapturePointerBlock, true);
  window.addEventListener("touchend", onExtractCapturePointerBlock, true);
  window.addEventListener("contextmenu", onExtractCapturePointerBlock, true);
  window.addEventListener("pointermove", onExtractCaptureHover, true);
  window.addEventListener("mousemove", onExtractCaptureHover, true);
  window.addEventListener("mouseover", onExtractCaptureHover, true);
  window.addEventListener("click", onExtractCaptureClick, true);
  window.addEventListener("keydown", onExtractCaptureKeyDown, true);
}

function detachExtractCaptureListeners(): void {
  if (!extractListenersAttached || typeof window === "undefined") return;
  extractListenersAttached = false;
  window.removeEventListener("pointerdown", onExtractCapturePointerBlock, true);
  window.removeEventListener("mousedown", onExtractCapturePointerBlock, true);
  window.removeEventListener("touchstart", onExtractCapturePointerBlock, true);
  window.removeEventListener("pointerup", onExtractCapturePointerBlock, true);
  window.removeEventListener("mouseup", onExtractCapturePointerBlock, true);
  window.removeEventListener("touchend", onExtractCapturePointerBlock, true);
  window.removeEventListener("contextmenu", onExtractCapturePointerBlock, true);
  window.removeEventListener("pointermove", onExtractCaptureHover, true);
  window.removeEventListener("mousemove", onExtractCaptureHover, true);
  window.removeEventListener("mouseover", onExtractCaptureHover, true);
  window.removeEventListener("click", onExtractCaptureClick, true);
  window.removeEventListener("keydown", onExtractCaptureKeyDown, true);
}

export function isScreenLinkExtractActive(): boolean {
  return screenExtractActive;
}

export function startScreenLinkExtraction(): void {
  if (screenExtractActive) return;
  screenExtractActive = true;
  currentHoverPreview = null;
  attachExtractCaptureListeners();
  for (const fn of extractModeSubscribers) fn(true);
  for (const fn of extractHoverSubscribers) fn(null);
}

export function stopScreenLinkExtraction(): void {
  const wasActive = screenExtractActive;
  screenExtractActive = false;
  currentHoverPreview = null;
  detachExtractCaptureListeners();
  if (wasActive) {
    for (const fn of extractModeSubscribers) fn(false);
    for (const fn of extractHoverSubscribers) fn(null);
  }
}

export function resetScreenLinkExtractModeForTests(): void {
  screenExtractActive = false;
  currentHoverPreview = null;
  detachExtractCaptureListeners();
  extractModeSubscribers.clear();
  extractHoverSubscribers.clear();
}

export function subscribeScreenLinkExtractMode(listener: (active: boolean) => void): () => void {
  extractModeSubscribers.add(listener);
  return () => {
    extractModeSubscribers.delete(listener);
  };
}

export function subscribeExtractHoverPreview(
  listener: (preview: ScreenExtractHoverPreview | null) => void
): () => void {
  extractHoverSubscribers.add(listener);
  return () => {
    extractHoverSubscribers.delete(listener);
  };
}

export function useScreenLinkExtractMode(): boolean {
  const [active, setActive] = useState<boolean>(() => isScreenLinkExtractActive());
  useEffect(() => {
    setActive(isScreenLinkExtractActive());
    return subscribeScreenLinkExtractMode(setActive);
  }, []);
  return active;
}

export function descriptorForHomeTabRoute(tabId: string): RouteReferenceDescriptor {
  const matched =
    APP_TAB_ROUTES.find(
      (t) => t.id.toLowerCase() === tabId.toLowerCase() || t.label.toLowerCase() === tabId.toLowerCase()
    ) ?? null;
  if (matched) {
    return {
      token: buildRefToken("tab", matched.id, matched.label),
      label: matched.label,
      route: matched.route,
    };
  }
  const normalized = normalizeHomeTabId(tabId) ?? "TaskFlow";
  return {
    token: buildRefToken("tab", normalized, normalized),
    label: normalized,
    route: homeTabRoute(normalized),
  };
}

export function descriptorForSettingsSection(sectionId?: string | null): RouteReferenceDescriptor {
  if (sectionId) {
    const found = SETTINGS_GROUPS.find((g) => g.id === sectionId);
    if (found) {
      return {
        token: buildRefToken("settings", found.id, `${found.label} Settings`),
        label: `${found.label} Settings`,
        route: `/settings?section=${encodeURIComponent(found.id)}`,
      };
    }
  }
  return {
    token: buildRefToken("settings", "root", "Settings"),
    label: "Settings",
    route: "/settings",
  };
}

export function descriptorForPangaApp(
  appId?: string | null,
  item?: { id: string; label: string } | null
): RouteReferenceDescriptor {
  const appMeta =
    PANGA_APP_ROUTES.find((a) => a.id === appId) ?? PANGA_APP_ROUTES[0];
  if (item?.id) {
    const refType: ReferenceEntityType =
      appMeta.id === "sus"
        ? "sus"
        : appMeta.id === "vocabulary"
          ? "vocab"
          : appMeta.id === "offended"
            ? "offended"
            : "greengo";
    return {
      token: buildRefToken(refType, item.id, item.label),
      label: sanitizeRefLabel(item.label) || appMeta.label,
      route: `/apps?app=${encodeURIComponent(appMeta.id)}&id=${encodeURIComponent(item.id)}`,
    };
  }
  return {
    token: buildRefToken("app", appMeta.id, appMeta.label),
    label: appMeta.label,
    route: appMeta.route,
  };
}

export async function resolveRouteReferenceFromLocation(
  pathname: string,
  search = "",
  hash = ""
): Promise<RouteReferenceDescriptor> {
  const params = new URLSearchParams(search);
  const fullRoute = `${pathname || "/home"}${search}${hash}`;

  if (pathname === "/customize") {
    return {
      token: buildRefToken("customize", "orb", "Customize Orb"),
      label: "Customize Orb",
      route: "/customize",
    };
  }

  if (pathname === "/settings") {
    const sectionParam = params.get("section");
    const effectiveSection =
      sectionParam || (hash === "#read-aloud" ? "read-aloud" : null);
    return descriptorForSettingsSection(effectiveSection);
  }

  if (pathname === "/apps") {
    const rawApp = params.get("app");
    const itemId = params.get("id");
    const activeApp =
      rawApp === "sus" || rawApp === "vocabulary" || rawApp === "offended" || rawApp === "wheel"
        ? rawApp
        : "greengo";

    if (itemId) {
      if (activeApp === "greengo") {
        const p = await accountDb.greengoProblems.get(itemId).catch(() => undefined);
        if (p) return descriptorForPangaApp("greengo", { id: p.id, label: p.statement });
      } else if (activeApp === "sus") {
        const s = await accountDb.susCases.get(itemId).catch(() => undefined);
        if (s) return descriptorForPangaApp("sus", { id: s.id, label: s.subject });
      } else if (activeApp === "vocabulary") {
        const v = await accountDb.vocabEntries.get(itemId).catch(() => undefined);
        if (v) return descriptorForPangaApp("vocabulary", { id: v.id, label: v.word });
      } else if (activeApp === "offended") {
        const o = await accountDb.offendedEntries.get(itemId).catch(() => undefined);
        if (o) return descriptorForPangaApp("offended", { id: o.id, label: o.person });
      }
    }

    if (!rawApp && !itemId) {
      return {
        token: buildRefToken("app", "suite", "Panga apps"),
        label: "Panga apps",
        route: "/apps",
      };
    }

    return descriptorForPangaApp(activeApp);
  }

  // /home or root fallback
  const rawTab = params.get("tab");
  const view = params.get("view");
  const rview = params.get("rview");
  const taskId = params.get("task");
  const noteId = params.get("note");
  const listId = params.get("list");
  const linkId = params.get("link");
  const reminderId = params.get("reminder");
  const mediaId = params.get("media");
  const clipId = params.get("clip");
  const folderId = params.get("folder");

  const activeWsId = getActiveWorkspaceId();
  const hasItemQuery = Boolean(
    taskId || noteId || listId || linkId || reminderId || mediaId || clipId || folderId
  );

  if (hasItemQuery) {
    const [tables, reminders, reminderFolders] = await Promise.all([
      readWorkspaceTablesForSearch(activeWsId).catch(() => null),
      reminderId ? listReminders().catch(() => []) : Promise.resolve([]),
      folderId ? listReminderFolders().catch(() => []) : Promise.resolve([]),
    ]);

    if (taskId && tables) {
      const t = tables.tasks.find((x) => x.id === taskId);
      if (t) {
        return { token: buildRefToken("task", t.id, t.title), label: t.title, route: fullRoute };
      }
    }
    if (noteId && tables) {
      const n = tables.notes.find((x) => x.id === noteId);
      if (n) {
        return { token: buildRefToken("note", n.id, n.title), label: n.title, route: fullRoute };
      }
    }
    if (linkId && tables) {
      const l = tables.links.find((x) => x.id === linkId);
      if (l) {
        return { token: buildRefToken("link", l.id, l.title), label: l.title, route: fullRoute };
      }
    }
    if (mediaId && tables) {
      const m = tables.mediaItems.find((x) => x.id === mediaId);
      if (m) {
        const label = m.title || m.fileName || "Media";
        return { token: buildRefToken("media", m.id, label), label, route: fullRoute };
      }
    }
    if (clipId && tables) {
      const c = tables.clips.find((x) => x.id === clipId);
      if (c) {
        const label = (c.title ?? "").trim() || clipTitle(c.body ?? "") || "Clip";
        return { token: buildRefToken("clip", c.id, label), label, route: fullRoute };
      }
    }
    if (reminderId) {
      const r = reminders.find((x) => x.id === reminderId);
      if (r) {
        return {
          token: buildRefToken("reminder", r.id, r.message),
          label: r.message,
          route: fullRoute,
        };
      }
    }
    if (listId && tables) {
      const savedList = tables.lists.find((x) => x.id === listId);
      if (savedList) {
        return {
          token: buildRefToken("list", savedList.id, savedList.title),
          label: savedList.title,
          route: fullRoute,
        };
      }
      const tl = tables.taskLists.find((x) => x.id === listId && !isTaskListArchived(x));
      if (tl) {
        return {
          token: buildRefToken("task_list", tl.id, tl.title),
          label: tl.title,
          route: fullRoute,
        };
      }
    }
    if (folderId && tables) {
      const nf = tables.noteFolders.find((x) => x.id === folderId);
      if (nf) {
        return { token: buildRefToken("folder", nf.id, nf.title), label: nf.title, route: fullRoute };
      }
      const lf = tables.linkFolders.find((x) => x.id === folderId);
      if (lf) {
        return { token: buildRefToken("folder", lf.id, lf.title), label: lf.title, route: fullRoute };
      }
      const tf = tables.taskListFolders.find((x) => x.id === folderId);
      if (tf) {
        return { token: buildRefToken("folder", tf.id, tf.title), label: tf.title, route: fullRoute };
      }
      const rf = reminderFolders.find((x) => x.id === folderId);
      if (rf) {
        return { token: buildRefToken("folder", rf.id, rf.title), label: rf.title, route: fullRoute };
      }
    }
  }

  if (rawTab === "Home") {
    return descriptorForHomeTabRoute("Home");
  }

  const rawLower = rawTab?.trim().toLowerCase() ?? "";
  const isRemindersTarget =
    rawLower === "reminders" ||
    view === "reminders" ||
    view === "today" ||
    view === "overdue" ||
    view === "upcoming";

  if (isRemindersTarget) {
    const eff = rview ?? view;
    if (eff === "today") return descriptorForHomeTabRoute("RemindersToday");
    if (eff === "overdue") return descriptorForHomeTabRoute("RemindersOverdue");
    if (eff === "upcoming") return descriptorForHomeTabRoute("RemindersUpcoming");
    return descriptorForHomeTabRoute("Reminders");
  }

  const normalized = normalizeHomeTabId(rawTab) ?? "TaskFlow";
  if (normalized === "TaskFlow") {
    if (view === "calendar") return descriptorForHomeTabRoute("Calendar");
    if (view === "priority") return descriptorForHomeTabRoute("Priority");
    if (view === "archived") return descriptorForHomeTabRoute("Archived");
    return descriptorForHomeTabRoute("TaskFlow");
  }

  if (normalized === "Lists") {
    return descriptorForHomeTabRoute("Lists");
  }

  if (normalized === "Notes") {
    if (view === "lists") return descriptorForHomeTabRoute("Lists");
    if (view === "folders") return descriptorForHomeTabRoute("NotesFolders");
    return descriptorForHomeTabRoute("Notes");
  }

  if (normalized === "Links") {
    if (view === "all") return descriptorForHomeTabRoute("LinksAll");
    return descriptorForHomeTabRoute("Links");
  }

  if (normalized === "Track record") {
    if (view === "completed") return descriptorForHomeTabRoute("TrackRecordCompleted");
    return descriptorForHomeTabRoute("Track record");
  }

  return descriptorForHomeTabRoute(normalized);
}

export async function extractCurrentRouteToClipboard(
  pathname?: string,
  search?: string,
  hash?: string
): Promise<RouteReferenceDescriptor | null> {
  const active = getActiveRouteReference();
  if (active) {
    await extractTargetToClipboard(active.token, active.label);
    return active;
  }

  const locPath =
    pathname ?? (typeof window !== "undefined" ? window.location.pathname : "/home");
  const locSearch =
    search ?? (typeof window !== "undefined" ? window.location.search : "");
  const locHash =
    hash ?? (typeof window !== "undefined" ? window.location.hash : "");

  const resolved = await resolveRouteReferenceFromLocation(locPath, locSearch, locHash);
  await extractTargetToClipboard(resolved.token, resolved.label);
  return resolved;
}
