// src/dict/installer.worker.ts
// Dedicated Web Worker that downloads, SHA-256 verifies, decompresses, and
// writes offline dictionary pack chunks into PangaDictDB off the main thread.

import { deletePackEntriesBatched, dictDb } from "./PangaDictDB";
import { promoteStagingEntries, verifyAndWriteChunk } from "./installerCore";
import type { DictPackManifest, InstalledDictPack } from "./packTypes";

export type DictWorkerRequest =
  | {
      type: "install";
      manifest: DictPackManifest;
      baseUrl: string;
      startChunkIndex: number;
      targetPackId: string;
      isUpdate: boolean;
    }
  | { type: "pause"; packId: string }
  | { type: "cancel"; packId: string };

export type DictWorkerEvent =
  | {
      type: "progress";
      packId: string;
      chunksDone: number;
      chunksTotal: number;
      bytesDone: number;
      bytesTotal: number;
    }
  | {
      type: "paused";
      packId: string;
      chunksDone: number;
      chunksTotal: number;
      bytesDone: number;
      bytesTotal: number;
    }
  | {
      type: "cancelled";
      packId: string;
    }
  | {
      type: "done";
      packId: string;
      pack: InstalledDictPack;
    }
  | {
      type: "error";
      packId: string;
      message: string;
      cleanedUp: boolean;
    };

const activeControllers = new Map<string, { abort: AbortController; reason: "pause" | "cancel" | null }>();

function resolveChunkUrl(baseUrl: string, chunkFile: string): string {
  if (/^https?:\/\//i.test(chunkFile)) return chunkFile;
  const trimmedBase = baseUrl.replace(/\/+$/, "");
  const trimmedFile = chunkFile.replace(/^\/+/, "");
  return `${trimmedBase}/${trimmedFile}`;
}

async function handleInstall(req: Extract<DictWorkerRequest, { type: "install" }>): Promise<void> {
  const { manifest, baseUrl, startChunkIndex, targetPackId, isUpdate } = req;
  const packId = manifest.id;
  const controller = new AbortController();
  const state = { abort: controller, reason: null as "pause" | "cancel" | null };
  activeControllers.set(packId, state);

  const chunksTotal = manifest.chunks.length;
  const bytesTotal =
    manifest.bytes || manifest.chunks.reduce((sum, c) => sum + (c.bytes || 0), 0);

  let chunksDone = Math.max(0, startChunkIndex);
  let bytesDone = manifest.chunks
    .slice(0, chunksDone)
    .reduce((sum, c) => sum + (c.bytes || 0), 0);

  try {
    if (!dictDb.isOpen()) await dictDb.open();

    for (let i = chunksDone; i < chunksTotal; i++) {
      if (state.reason === "pause" || state.reason === "cancel") break;

      const chunk = manifest.chunks[i];
      const url = resolveChunkUrl(manifest.baseUrl || baseUrl, chunk.file);
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) {
        throw new Error(`Could not download ${chunk.file} (HTTP ${res.status}).`);
      }

      const buf = await res.arrayBuffer();
      const rawBytes = new Uint8Array(buf);

      if (state.reason === "pause" || state.reason === "cancel") break;

      await verifyAndWriteChunk({
        chunkFile: chunk.file,
        expectedSha256: chunk.sha256,
        rawBytes,
        targetPackId,
      });

      chunksDone = i + 1;
      bytesDone += chunk.bytes || rawBytes.byteLength;

      if (!isUpdate) {
        await dictDb.packs.put({
          id: packId,
          version: manifest.version,
          title: manifest.title,
          domain: manifest.domain,
          lang: manifest.lang,
          license: manifest.license,
          entries: manifest.entries,
          bytes: bytesTotal,
          installedBytes: manifest.installedBytes ?? Math.round(bytesTotal * 3),
          status: "downloading",
          chunksDone,
          chunksTotal,
          updatedAt: Date.now(),
        });
      }

      const progressMsg: DictWorkerEvent = {
        type: "progress",
        packId,
        chunksDone,
        chunksTotal,
        bytesDone,
        bytesTotal,
      };
      self.postMessage(progressMsg);
    }

    if (state.reason === "cancel") {
      await deletePackEntriesBatched(targetPackId);
      if (!isUpdate) {
        await dictDb.packs.delete(packId);
      }
      self.postMessage({ type: "cancelled", packId } satisfies DictWorkerEvent);
      return;
    }

    if (state.reason === "pause") {
      if (!isUpdate) {
        await dictDb.packs.update(packId, {
          status: "paused",
          chunksDone,
          updatedAt: Date.now(),
        });
      }
      self.postMessage({
        type: "paused",
        packId,
        chunksDone,
        chunksTotal,
        bytesDone,
        bytesTotal,
      } satisfies DictWorkerEvent);
      return;
    }

    // All chunks verified & written. If updating, swap atomically.
    if (isUpdate && targetPackId !== packId) {
      await deletePackEntriesBatched(packId);
      await promoteStagingEntries(targetPackId, packId);
    }

    const readyPack: InstalledDictPack = {
      id: packId,
      version: manifest.version,
      title: manifest.title,
      domain: manifest.domain,
      lang: manifest.lang,
      license: manifest.license,
      entries: manifest.entries,
      bytes: bytesTotal,
      installedBytes: manifest.installedBytes ?? Math.round(bytesTotal * 3),
      status: "ready",
      chunksDone: chunksTotal,
      chunksTotal,
      updatedAt: Date.now(),
    };
    await dictDb.packs.put(readyPack);
    self.postMessage({ type: "done", packId, pack: readyPack } satisfies DictWorkerEvent);
  } catch (err: unknown) {
    if (state.reason === "cancel") {
      await deletePackEntriesBatched(targetPackId).catch(() => {});
      if (!isUpdate) await dictDb.packs.delete(packId).catch(() => {});
      self.postMessage({ type: "cancelled", packId } satisfies DictWorkerEvent);
      return;
    }
    if (state.reason === "pause") {
      if (!isUpdate) {
        await dictDb.packs.update(packId, { status: "paused", chunksDone, updatedAt: Date.now() }).catch(() => {});
      }
      self.postMessage({
        type: "paused",
        packId,
        chunksDone,
        chunksTotal,
        bytesDone,
        bytesTotal,
      } satisfies DictWorkerEvent);
      return;
    }

    // Integrity failure or fatal error: remove partial/staged rows cleanly.
    const isIntegrity = err instanceof Error && err.name === "ChunkIntegrityError";
    if (isIntegrity) {
      await deletePackEntriesBatched(targetPackId).catch(() => {});
      if (!isUpdate) {
        await dictDb.packs.delete(packId).catch(() => {});
      }
    } else if (!isUpdate) {
      await dictDb.packs
        .put({
          id: packId,
          version: manifest.version,
          title: manifest.title,
          domain: manifest.domain,
          lang: manifest.lang,
          license: manifest.license,
          entries: manifest.entries,
          bytes: bytesTotal,
          installedBytes: manifest.installedBytes ?? Math.round(bytesTotal * 3),
          status: "paused",
          chunksDone,
          chunksTotal,
          updatedAt: Date.now(),
          error: err instanceof Error ? err.message : "Download interrupted.",
        })
        .catch(() => {});
    }

    self.postMessage({
      type: "error",
      packId,
      message: err instanceof Error ? err.message : "Dictionary pack download failed.",
      cleanedUp: isIntegrity,
    } satisfies DictWorkerEvent);
  } finally {
    activeControllers.delete(packId);
  }
}

self.addEventListener("message", (event: MessageEvent<DictWorkerRequest>) => {
  const msg = event.data;
  if (!msg) return;
  if (msg.type === "install") {
    void handleInstall(msg);
  } else if (msg.type === "pause") {
    const active = activeControllers.get(msg.packId);
    if (active) {
      active.reason = "pause";
      active.abort.abort();
    }
  } else if (msg.type === "cancel") {
    const active = activeControllers.get(msg.packId);
    if (active) {
      active.reason = "cancel";
      active.abort.abort();
    }
  }
});
