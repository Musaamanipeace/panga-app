// src/offline/pinnedModelFetch.ts
// Shared by the two model workers so downloaded files are found offline.
//
// Transformers.js 4.x drops `revision` on some of its file checks and looks under
// /resolve/main/ (huggingface/transformers.js#1893). Our files are cached under the
// pinned commit, so the commit is written into the URL template itself.

export const MISSING_MODEL_MSG =
  "A model file is missing on this device. Delete this model in Downloads and download it again.";

interface TransformersEnvLike {
  remoteHost: string;
  remotePathTemplate: string;
}

export function pinModelRevision(env: unknown, revision: string | undefined): void {
  const target = env as TransformersEnvLike;
  if (!revision) {
    target.remotePathTemplate = "{model}/resolve/{revision}/";
    return;
  }
  // The downloader keys the cache with huggingface.co URLs even when a mirror is used.
  target.remoteHost = "https://huggingface.co/";
  target.remotePathTemplate = `{model}/resolve/${encodeURIComponent(revision)}/`;
}

/**
 * Never touches the network for model files. Anything not already cached answers
 * 404, so optional files are skipped instead of failing the whole load.
 */
export function createCacheOnlyFetch(nativeFetch: typeof fetch, origin: string) {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const sameOrigin = url.startsWith(`${origin}/`) || (url.startsWith("/") && !url.startsWith("//"));
    if (sameOrigin) return nativeFetch(input, init);
    return new Response(null, { status: 404, statusText: "Not cached" });
  };
}
