#!/usr/bin/env node
/**
 * Stack lock guardrail (Node built-ins only — zero extra dependencies).
 * Enforces the approved stack rules in AGENTS.md and docs/agent/PLAN_MASTER_2026-12.md.
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const errors = [];
const warnings = [];

// 1. Forbidden dependencies in package.json
const BANNED_DEPS = [
  /^firebase$/,
  /^@firebase\//,
  /^firebase-admin$/,
  /^@google-cloud\//,
];

// 2. Forbidden config files at repo root
const BANNED_FILES = [
  "firebase.json",
  ".firebaserc",
  "firestore.rules",
  "firebase-applet-config.json",
  "app.yaml",
];

// Pre-existing file flagged as a warning until owner approves removing it + CI image job (Q9)
const WARN_FILES = ["Dockerfile"];

// 3. Allowed VITE_* variables (new Supabase vars + pre-existing repo vars documented in PROGRESS.md)
const ALLOWED_VITE_VARS = new Set([
  "VITE_SUPABASE_URL",
  "VITE_SUPABASE_ANON_KEY",
  // Existing repo variables (see docs/agent/PROGRESS.md)
  "VITE_GOOGLE_CLIENT_ID",
  "VITE_MODEL_HOST",
  "VITE_DICT_PACKS_BASE_URL",
  "VITE_PWA_DEV",
  "VITE_PUBLIC_APP_URL",
  "VITE_WHEEL_CHROME_STORE_URL",
  "VITE_WHEEL_FIREFOX_ADDON_URL",
]);

function fail(msg) {
  errors.push(msg);
}

function warn(msg) {
  warnings.push(msg);
}

function walkFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (
      entry.name === "node_modules" ||
      entry.name === "dist" ||
      entry.name === ".git" ||
      entry.name === "coverage"
    ) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, out);
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

function rel(fullPath) {
  return path.relative(ROOT, fullPath).replaceAll(path.sep, "/");
}

// Check package.json dependencies
const pkgPath = path.join(ROOT, "package.json");
if (fs.existsSync(pkgPath)) {
  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
  for (const section of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
    const deps = pkg[section];
    if (!deps || typeof deps !== "object") continue;
    for (const name of Object.keys(deps)) {
      if (BANNED_DEPS.some((re) => re.test(name))) {
        fail(`Banned dependency "${name}" found in package.json (${section}).`);
      }
    }
  }
}

// Check banned root files
for (const file of BANNED_FILES) {
  if (fs.existsSync(path.join(ROOT, file))) {
    fail(`Banned config file "${file}" exists in repo root.`);
  }
}

for (const file of WARN_FILES) {
  if (fs.existsSync(path.join(ROOT, file))) {
    warn(`Pre-existing "${file}" is present (pending owner decision Q9 to remove it and CI image job).`);
  }
}

// Check src/ files for firebase imports, service_role, and disallowed VITE_* variables
const srcFiles = walkFiles(path.join(ROOT, "src")).filter((f) =>
  /\.(ts|tsx|js|jsx|mjs|cjs)$/i.test(f),
);
const FIREBASE_IMPORT_RE = /(?:from\s+["'](?:@?firebase|firebase\/)|import\s*\(\s*["'](?:@?firebase|firebase\/)|require\s*\(\s*["'](?:@?firebase|firebase\/))/;
const VITE_VAR_RE = /\bVITE_[A-Z0-9_]+\b/g;

for (const file of srcFiles) {
  const text = fs.readFileSync(file, "utf8");
  const r = rel(file);
  const isTest = r.includes("/__tests__/") || /\.(test|spec)\.[jt]sx?$/.test(r);

  if (!isTest && FIREBASE_IMPORT_RE.test(text)) {
    fail(`Forbidden Firebase import found in ${r}.`);
  }
  if (!isTest && /\bservice_role\b/.test(text)) {
    fail(`Forbidden "service_role" reference found in ${r}.`);
  }
  const viteMatches = text.match(VITE_VAR_RE);
  if (viteMatches) {
    for (const v of viteMatches) {
      if (!ALLOWED_VITE_VARS.has(v)) {
        fail(`Disallowed client env variable "${v}" referenced in ${r}.`);
      }
    }
  }
}

// Check vite.config.ts for API key definitions / define injection
const viteConfigPath = path.join(ROOT, "vite.config.ts");
if (fs.existsSync(viteConfigPath)) {
  const text = fs.readFileSync(viteConfigPath, "utf8");
  if (/GEMINI_API_KEY|OPENAI_API_KEY|ANTHROPIC_API_KEY|SUPABASE_SERVICE_ROLE|service_role/i.test(text)) {
    fail("vite.config.ts must not reference or define API keys or service_role.");
  }
  const viteMatches = text.match(VITE_VAR_RE);
  if (viteMatches) {
    for (const v of viteMatches) {
      if (!ALLOWED_VITE_VARS.has(v)) {
        fail(`Disallowed client env variable "${v}" referenced in vite.config.ts.`);
      }
    }
  }
}

for (const w of warnings) {
  console.warn(`[check:stack] WARNING: ${w}`);
}

if (errors.length > 0) {
  for (const e of errors) {
    console.error(`[check:stack] ERROR: ${e}`);
  }
  process.exit(1);
}

console.log(`[check:stack] OK (${srcFiles.length} src files scanned, ${warnings.length} warning(s)).`);
