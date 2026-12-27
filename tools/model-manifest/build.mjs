#!/usr/bin/env node
/**
 * Builds src/offline/manifest.json directly from the Hugging Face Hub API,
 * pinning every offline pack to an exact commit SHA and exact file sizes.
 *
 * Usage: node tools/model-manifest/build.mjs
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const outPath = resolve(root, "src/offline/manifest.json");

const SPEECH_REQUIRED = [
  "config.json",
  "generation_config.json",
  "preprocessor_config.json",
  "tokenizer.json",
  "tokenizer_config.json",
  "onnx/encoder_model_quantized.onnx",
  "onnx/decoder_model_merged_quantized.onnx",
];

const SPEECH_OPTIONAL = [
  "added_tokens.json",
  "special_tokens_map.json",
  "vocab.json",
  "merges.txt",
  "normalizer.json",
];

const ASSISTANT_REQUIRED_ROOT = [
  "config.json",
  "generation_config.json",
  "tokenizer.json",
  "tokenizer_config.json",
];

const PACK_SPECS = [
  {
    id: "assistant-lfm",
    capability: "assistant",
    label: "LFM2.5 350M",
    description: "Fast, compact offline assistant for tasks, notes, and everyday commands.",
    languages: "English",
    repo: "LiquidAI/LFM2.5-350M-ONNX",
    dtype: "q4",
    modelPrefix: "onnx/model_q4.onnx",
    recommended: true,
    requiresShaderF16: false,
    licence: "LFM Open License v1.0",
    licenceUrl: "https://huggingface.co/LiquidAI/LFM2.5-350M-ONNX/blob/main/LICENSE",
  },
  {
    id: "assistant-qwen",
    capability: "assistant",
    label: "Qwen3 0.6B",
    description: "Larger offline assistant for devices with 16-bit graphics acceleration.",
    languages: "English and multilingual",
    repo: "onnx-community/Qwen3-0.6B-ONNX",
    dtype: "q4f16",
    modelPrefix: "onnx/model_q4f16.onnx",
    recommended: false,
    requiresShaderF16: true,
    licence: "Apache 2.0",
    licenceUrl: "https://huggingface.co/onnx-community/Qwen3-0.6B-ONNX",
  },
  {
    id: "assistant-smollm",
    capability: "assistant",
    label: "SmolLM2 360M",
    description: "Alternative compact offline assistant.",
    languages: "English",
    repo: "onnx-community/SmolLM2-360M-Instruct-ONNX",
    dtype: "q4",
    modelPrefix: "onnx/model_q4.onnx",
    recommended: false,
    requiresShaderF16: false,
    licence: "Apache 2.0",
    licenceUrl: "https://huggingface.co/onnx-community/SmolLM2-360M-Instruct-ONNX",
  },
  {
    id: "voice-en",
    capability: "voice",
    label: "English (fast)",
    description: "Speak instead of typing. Works without internet.",
    languages: "English",
    repo: "onnx-community/whisper-tiny.en",
    dtype: "q8",
    recommended: true,
    requiresShaderF16: false,
    licence: "Apache 2.0",
    licenceUrl: "https://huggingface.co/onnx-community/whisper-tiny.en",
  },
  {
    id: "voice-en-sw",
    capability: "voice",
    label: "English + Kiswahili",
    description: "Dictation in English and Kiswahili without internet.",
    languages: "English, Kiswahili",
    repo: "onnx-community/whisper-base",
    dtype: "q8",
    recommended: false,
    requiresShaderF16: false,
    licence: "Apache 2.0",
    licenceUrl: "https://huggingface.co/onnx-community/whisper-base",
  },
  {
    id: "voice-en-sw-large",
    capability: "voice",
    label: "English + Kiswahili (higher accuracy)",
    description: "Most accurate offline dictation. Larger download.",
    languages: "English, Kiswahili",
    repo: "onnx-community/whisper-small",
    dtype: "q8",
    recommended: false,
    requiresShaderF16: false,
    licence: "Apache 2.0",
    licenceUrl: "https://huggingface.co/onnx-community/whisper-small",
  },
];

async function fetchJson(url) {
  const res = await fetch(url, { headers: { Accept: "application/json" } });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  return res.json();
}

function getFileSize(entry) {
  const raw = typeof entry.size === "number" ? entry.size : entry.lfs?.size;
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) {
    throw new Error(`Missing or invalid size for ${entry.path}`);
  }
  return raw;
}

function selectAssistantFiles(entries, spec) {
  const byPath = new Map(entries.filter((e) => e.type === "file").map((e) => [e.path, e]));
  for (const req of ASSISTANT_REQUIRED_ROOT) {
    if (!byPath.has(req)) {
      throw new Error(`[manifest] ${spec.id} (${spec.repo}) missing required file: ${req}`);
    }
  }
  const selected = [];
  for (const [path, entry] of byPath.entries()) {
    const isRootConfig =
      !path.includes("/") &&
      (path.endsWith(".json") || path.endsWith(".jinja") || path === "merges.txt");
    const isModelWeight = path === spec.modelPrefix || path.startsWith(`${spec.modelPrefix}_`);
    if (isRootConfig || isModelWeight) {
      selected.push({ path, size: getFileSize(entry) });
    }
  }
  if (!selected.some((f) => f.path === spec.modelPrefix)) {
    throw new Error(
      `[manifest] ${spec.id} (${spec.repo}) missing required weight file: ${spec.modelPrefix}`,
    );
  }
  return selected.sort((a, b) => a.path.localeCompare(b.path));
}

function selectSpeechFiles(entries, spec) {
  const byPath = new Map(entries.filter((e) => e.type === "file").map((e) => [e.path, e]));
  const selected = [];
  for (const req of SPEECH_REQUIRED) {
    const entry = byPath.get(req);
    if (!entry) {
      throw new Error(`[manifest] ${spec.id} (${spec.repo}) missing required file: ${req}`);
    }
    selected.push({ path: req, size: getFileSize(entry) });
  }
  for (const opt of SPEECH_OPTIONAL) {
    const entry = byPath.get(opt);
    if (entry) {
      selected.push({ path: opt, size: getFileSize(entry) });
    }
  }
  return selected.sort((a, b) => a.path.localeCompare(b.path));
}

function readOrtRuntimeMeta() {
  const pkgPath = resolve(root, "node_modules/onnxruntime-web/package.json");
  const distDir = resolve(root, "node_modules/onnxruntime-web/dist");
  if (!existsSync(pkgPath) || !existsSync(distDir)) {
    throw new Error("[manifest] onnxruntime-web is not installed.");
  }
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  const fileNames = [
    "ort-wasm-simd-threaded.asyncify.mjs",
    "ort-wasm-simd-threaded.asyncify.wasm",
    "ort-wasm-simd-threaded.mjs",
    "ort-wasm-simd-threaded.wasm",
  ];
  const files = fileNames.map((name) => {
    const full = resolve(distDir, name);
    if (!existsSync(full)) {
      throw new Error(`[manifest] Missing runtime file: ${name}`);
    }
    return { path: `/ort/${name}`, size: statSync(full).size };
  });
  return {
    version: String(pkg.version || "unknown"),
    files,
  };
}

async function main() {
  const packs = [];
  for (const spec of PACK_SPECS) {
    console.log(`[manifest] Inspecting ${spec.repo}...`);
    const info = await fetchJson(`https://huggingface.co/api/models/${spec.repo}`);
    const revision = typeof info?.sha === "string" ? info.sha.trim() : "";
    if (!/^[0-9a-f]{40}$/i.test(revision)) {
      throw new Error(`[manifest] Invalid commit SHA for ${spec.repo}: ${revision}`);
    }
    const tree = await fetchJson(
      `https://huggingface.co/api/models/${spec.repo}/tree/${revision}?recursive=1`,
    );
    if (!Array.isArray(tree)) {
      throw new Error(`[manifest] Unexpected tree payload for ${spec.repo}`);
    }
    const files =
      spec.capability === "voice"
        ? selectSpeechFiles(tree, spec)
        : selectAssistantFiles(tree, spec);
    const totalBytes = files.reduce((sum, f) => sum + f.size, 0);
    packs.push({
      id: spec.id,
      capability: spec.capability,
      label: spec.label,
      description: spec.description,
      languages: spec.languages,
      repo: spec.repo,
      revision,
      dtype: spec.dtype,
      recommended: spec.recommended,
      requiresShaderF16: spec.requiresShaderF16,
      licence: spec.licence,
      licenceUrl: spec.licenceUrl,
      totalBytes,
      files,
    });
    console.log(
      `[manifest]   ${spec.id} @ ${revision.slice(0, 8)} — ${files.length} files, ${(
        totalBytes /
        (1024 * 1024)
      ).toFixed(1)} MB`,
    );
  }

  const ortRuntime = readOrtRuntimeMeta();
  const manifest = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    ortRuntime,
    packs,
  };

  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  console.log(`[manifest] Wrote ${outPath}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
