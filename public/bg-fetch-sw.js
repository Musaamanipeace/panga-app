// public/bg-fetch-sw.js
// Custom Service Worker extension imported by the Workbox-generated service worker.
// Handles:
// 1. Prompt-only updates (activates waiting SW only when user taps "Update now").
// 2. Background Fetch events on Android Chrome / Chromium so large model downloads
//    continue at the OS level when the user switches apps or closes Panga.

const DEFAULT_CACHE_NAME = "transformers-cache";

function broadcastToClients(message) {
  return self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
    for (const client of clients) {
      try {
        client.postMessage(message);
      } catch {
        // Ignore disconnected clients.
      }
    }
  });
}

function parseJobMeta(jobId) {
  // Format: "panga-dl:<cacheName>:<kind>:<id>" or fallback.
  const parts = String(jobId || "").split(":");
  if (parts.length >= 4 && parts[0] === "panga-dl") {
    return {
      cacheName: parts[1] || DEFAULT_CACHE_NAME,
      kind: parts[2] || "assistant",
      id: parts.slice(3).join(":"),
    };
  }
  return {
    cacheName: DEFAULT_CACHE_NAME,
    kind: "assistant",
    id: String(jobId || ""),
  };
}

self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || typeof data !== "object") return;
  if (data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("backgroundfetchsuccess", (event) => {
  const registration = event.registration;
  const meta = parseJobMeta(registration.id);

  event.waitUntil(
    (async () => {
      const savedUrls = [];
      let totalBytes = 0;
      try {
        const cache = await caches.open(meta.cacheName);
        const records = await registration.matchAll();
        for (const record of records) {
          try {
            const response = await record.responseReady;
            if (!response || !response.ok) {
              throw new Error("A file failed to download cleanly.");
            }
            const url = record.request.url;
            const lenHeader = Number(response.headers.get("content-length") || "0");
            if (Number.isFinite(lenHeader) && lenHeader > 0) {
              totalBytes += lenHeader;
            }
            await cache.put(record.request, response);
            savedUrls.push(url);
          } catch (err) {
            // Remove partial file entries if committing any response fails.
            await cache.delete(record.request).catch(() => false);
            throw err;
          }
        }
        await event.updateUI({
          title: "Download complete — ready for offline use",
        });
        await broadcastToClients({
          type: "BG_FETCH_SUCCESS",
          jobId: registration.id,
          kind: meta.kind,
          id: meta.id,
          cacheName: meta.cacheName,
          urls: savedUrls,
          bytes: totalBytes,
        });
      } catch (err) {
        await event.updateUI({
          title: "Download could not be saved",
        });
        await broadcastToClients({
          type: "BG_FETCH_FAIL",
          jobId: registration.id,
          kind: meta.kind,
          id: meta.id,
          reason: err instanceof Error ? err.message : "Could not save downloaded files.",
        });
      }
    })()
  );
});

self.addEventListener("backgroundfetchfail", (event) => {
  const registration = event.registration;
  const meta = parseJobMeta(registration.id);
  event.waitUntil(
    (async () => {
      const reason = registration.failureReason || "network-error";
      await event.updateUI({
        title: "Download failed — open Panga to retry",
      });
      await broadcastToClients({
        type: "BG_FETCH_FAIL",
        jobId: registration.id,
        kind: meta.kind,
        id: meta.id,
        reason,
      });
    })()
  );
});

self.addEventListener("backgroundfetchabort", (event) => {
  const registration = event.registration;
  const meta = parseJobMeta(registration.id);
  event.waitUntil(
    broadcastToClients({
      type: "BG_FETCH_ABORT",
      jobId: registration.id,
      kind: meta.kind,
      id: meta.id,
    })
  );
});

self.addEventListener("backgroundfetchclick", (event) => {
  event.waitUntil(
    (async () => {
      const targetUrl = new URL("/downloads", self.location.origin).href;
      const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of clients) {
        if ("focus" in client) {
          await client.focus();
          if ("navigate" in client && !String(client.url).includes("/downloads")) {
            await client.navigate(targetUrl).catch(() => {});
          }
          return;
        }
      }
      if (self.clients.openWindow) {
        await self.clients.openWindow(targetUrl);
      }
    })()
  );
});
