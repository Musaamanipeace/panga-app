// Profile validation, grapheme counting, and safe 256x256 raster avatar re-encoding.
// Rejects SVG uploads, enforces a file size cap, strips EXIF metadata by drawing
// through a canvas, and ensures bio text is strictly plain text capped at 200 graphemes.

export const MAX_BIO_GRAPHEMES = 200;
export const MAX_DISPLAY_NAME_GRAPHEMES = 60;
export const MAX_AVATAR_FILE_BYTES = 5 * 1024 * 1024; // 5 MB
export const AVATAR_SIZE_PX = 256;
export const MAX_AVATAR_DATA_URL_LENGTH = 260_000;

const ALLOWED_RASTER_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
  "image/avif",
  "image/bmp",
]);

const ALLOWED_RASTER_EXT_RE = /\.(png|jpe?g|webp|gif|avif|bmp)$/i;
const SVG_EXT_RE = /\.(svg|svgz)$/i;
const SAFE_DATA_URL_RE = /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/;

export function splitGraphemes(text: string): string[] {
  if (!text) return [];
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    try {
      const segmenter = new Intl.Segmenter("en", { granularity: "grapheme" });
      return Array.from(segmenter.segment(text), (s) => s.segment);
    } catch {
      // Fallback below
    }
  }
  return Array.from(text);
}

export function countGraphemes(text: string): number {
  return splitGraphemes(text).length;
}

export function clampGraphemes(text: string, max: number): string {
  const parts = splitGraphemes(text);
  if (parts.length <= max) return text;
  return parts.slice(0, max).join("");
}

export function isSafeAvatarDataUrl(url: unknown): url is string {
  if (typeof url !== "string") return false;
  if (url.length === 0 || url.length > MAX_AVATAR_DATA_URL_LENGTH) return false;
  return SAFE_DATA_URL_RE.test(url);
}

export function getProfileInitials(name: string): string {
  const cleaned = name.trim();
  if (!cleaned) return "L";
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length === 1) {
    return splitGraphemes(words[0]).slice(0, 1).join("").toUpperCase() || "L";
  }
  const first = splitGraphemes(words[0])[0] ?? "";
  const second = splitGraphemes(words[words.length - 1])[0] ?? "";
  return `${first}${second}`.toUpperCase() || "L";
}

async function readHeadText(file: File, byteCount = 512): Promise<string> {
  const slice = file.slice(0, byteCount);
  if (typeof slice.text === "function") {
    return await slice.text();
  }
  if (typeof slice.arrayBuffer === "function") {
    const buf = await slice.arrayBuffer();
    return new TextDecoder("utf-8", { fatal: false }).decode(buf);
  }
  return "";
}

export async function validateAvatarFile(
  file: File
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!file || file.size <= 0) {
    return { ok: false, error: "Please choose a non-empty image file." };
  }
  if (file.size > MAX_AVATAR_FILE_BYTES) {
    return { ok: false, error: "Image is too large. Please pick an image under 5 MB." };
  }

  const mime = (file.type || "").toLowerCase().trim();
  const name = (file.name || "").trim();

  if (mime.includes("svg") || SVG_EXT_RE.test(name)) {
    return { ok: false, error: "SVG files are not allowed. Please choose a PNG, JPEG, or WebP photo." };
  }

  try {
    const head = (await readHeadText(file, 512)).trimStart().toLowerCase();
    if (
      head.startsWith("<svg") ||
      head.includes("<svg ") ||
      head.includes("<svg>") ||
      head.startsWith("<?xml") ||
      head.includes("<!doctype svg")
    ) {
      return { ok: false, error: "SVG files are not allowed. Please choose a PNG, JPEG, or WebP photo." };
    }
  } catch {
    // Ignore read errors and fall through to MIME/extension checks.
  }

  if (mime && !ALLOWED_RASTER_MIMES.has(mime)) {
    return { ok: false, error: "Unsupported image format. Please choose a PNG, JPEG, WebP, or GIF image." };
  }
  if (!mime && !ALLOWED_RASTER_EXT_RE.test(name)) {
    return { ok: false, error: "Unsupported image format. Please choose a PNG, JPEG, WebP, or GIF image." };
  }

  return { ok: true };
}

async function loadImageSource(
  file: File
): Promise<{ source: CanvasImageSource; width: number; height: number; cleanup: () => void }> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => {
          if (typeof bitmap.close === "function") bitmap.close();
        },
      };
    } catch {
      // Fall back to HTMLImageElement below
    }
  }

  const objectUrl = URL.createObjectURL(file);
  return await new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      resolve({
        source: img,
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        cleanup: () => URL.revokeObjectURL(objectUrl),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("Could not decode that image. Please try another PNG, JPEG, or WebP file."));
    };
    img.src = objectUrl;
  });
}

export async function processProfileAvatar(file: File): Promise<string> {
  const check = await validateAvatarFile(file);
  if (!check.ok) {
    throw new Error(check.error);
  }

  const { source, width, height, cleanup } = await loadImageSource(file);
  try {
    if (width <= 0 || height <= 0) {
      throw new Error("Could not read image dimensions.");
    }

    const canvas = document.createElement("canvas");
    canvas.width = AVATAR_SIZE_PX;
    canvas.height = AVATAR_SIZE_PX;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Image processing is not supported in this browser.");
    }

    const side = Math.min(width, height);
    const sx = Math.floor((width - side) / 2);
    const sy = Math.floor((height - side) / 2);

    ctx.clearRect(0, 0, AVATAR_SIZE_PX, AVATAR_SIZE_PX);
    ctx.drawImage(source, sx, sy, side, side, 0, 0, AVATAR_SIZE_PX, AVATAR_SIZE_PX);

    let dataUrl = canvas.toDataURL("image/webp", 0.85);
    if (!dataUrl.startsWith("data:image/webp;base64,")) {
      dataUrl = canvas.toDataURL("image/jpeg", 0.85);
    }
    if (!isSafeAvatarDataUrl(dataUrl)) {
      throw new Error("Processed image could not be encoded safely.");
    }
    return dataUrl;
  } finally {
    cleanup();
  }
}
