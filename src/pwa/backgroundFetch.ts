// src/pwa/backgroundFetch.ts
// Wrapper around the browser Background Fetch API (supported in Android Chrome / Chromium).
// Allows large model downloads to keep running at the OS level even when the user
// switches apps or closes Panga. Gracefully reports unsupported on iOS Safari / Firefox.

export interface BgFetchJobMeta {
  cacheName: string;
  kind: "assistant" | "speech";
  id: string;
}

export interface BgFetchRegistrationLike {
  id: string;
  downloaded: number;
  downloadTotal: number;
  uploadTotal?: number;
  uploaded?: number;
  result?: "" | "success" | "failure";
  failureReason?: string;
  abort: () => Promise<boolean>;
  addEventListener: (type: "progress", listener: () => void) => void;
  removeEventListener: (type: "progress", listener: () => void) => void;
}

interface BgFetchManagerLike {
  fetch: (
    id: string,
    requests: string[],
    options?: { title?: string; downloadTotal?: number; icons?: Array<{ src: string; sizes?: string; type?: string }> }
  ) => Promise<BgFetchRegistrationLike>;
  get: (id: string) => Promise<BgFetchRegistrationLike | undefined>;
  getIds: () => Promise<string[]>;
}

export type BgFetchEventMessage =
  | {
      type: "BG_FETCH_SUCCESS";
      jobId: string;
      kind: "assistant" | "speech";
      id: string;
      cacheName: string;
      urls: string[];
      bytes: number;
    }
  | {
      type: "BG_FETCH_FAIL";
      jobId: string;
      kind: "assistant" | "speech";
      id: string;
      reason: string;
    }
  | {
      type: "BG_FETCH_ABORT";
      jobId: string;
      kind: "assistant" | "speech";
      id: string;
    };

export function buildBgFetchJobId(meta: BgFetchJobMeta): string {
  return `panga-dl:${meta.cacheName}:${meta.kind}:${meta.id}`;
}

export function parseBgFetchJobId(jobId: string): BgFetchJobMeta | null {
  const parts = String(jobId || "").split(":");
  if (parts.length < 4 || parts[0] !== "panga-dl") return null;
  const kind = parts[2] === "speech" ? "speech" : "assistant";
  return {
    cacheName: parts[1] || "transformers-cache",
    kind,
    id: parts.slice(3).join(":"),
  };
}

export function isBackgroundFetchSupported(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") return false;
  if (!("serviceWorker" in navigator)) return false;
  return "BackgroundFetchManager" in window;
}

async function getBgFetchManager(): Promise<BgFetchManagerLike | null> {
  if (!isBackgroundFetchSupported()) return null;
  try {
    const reg = await navigator.serviceWorker.ready;
    const manager = (reg as ServiceWorkerRegistration & { backgroundFetch?: BgFetchManagerLike }).backgroundFetch;
    if (!manager || typeof manager.fetch !== "function") return null;
    return manager;
  } catch {
    return null;
  }
}

export async function startBackgroundFetchJob(params: {
  meta: BgFetchJobMeta;
  title: string;
  urls: string[];
  downloadTotal: number;
}): Promise<BgFetchRegistrationLike | null> {
  const manager = await getBgFetchManager();
  if (!manager || params.urls.length === 0) return null;

  const jobId = buildBgFetchJobId(params.meta);
  const existing = await manager.get(jobId).catch(() => undefined);
  if (existing && existing.result === "") {
    return existing;
  }

  return manager.fetch(jobId, params.urls, {
    title: params.title,
    downloadTotal: params.downloadTotal > 0 ? params.downloadTotal : undefined,
    icons: [{ src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
  });
}

export async function getActiveBackgroundFetchRegistrations(): Promise<BgFetchRegistrationLike[]> {
  const manager = await getBgFetchManager();
  if (!manager) return [];
  try {
    const ids = await manager.getIds();
    const out: BgFetchRegistrationLike[] = [];
    for (const id of ids) {
      if (!parseBgFetchJobId(id)) continue;
      const reg = await manager.get(id).catch(() => undefined);
      if (reg) out.push(reg);
    }
    return out;
  } catch {
    return [];
  }
}

export async function abortBackgroundFetchJob(meta: BgFetchJobMeta): Promise<boolean> {
  const manager = await getBgFetchManager();
  if (!manager) return false;
  try {
    const reg = await manager.get(buildBgFetchJobId(meta));
    if (!reg) return false;
    return await reg.abort();
  } catch {
    return false;
  }
}

export function subscribeBackgroundFetchMessages(
  listener: (msg: BgFetchEventMessage) => void
): () => void {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return () => {};
  }
  const onMessage = (event: MessageEvent) => {
    const data = event.data as BgFetchEventMessage | undefined;
    if (!data || typeof data !== "object") return;
    if (
      data.type === "BG_FETCH_SUCCESS" ||
      data.type === "BG_FETCH_FAIL" ||
      data.type === "BG_FETCH_ABORT"
    ) {
      listener(data);
    }
  };
  navigator.serviceWorker.addEventListener("message", onMessage);
  return () => {
    navigator.serviceWorker.removeEventListener("message", onMessage);
  };
}
