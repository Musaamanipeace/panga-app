import { strToU8, zipSync } from "fflate";
import { stripMarkdown } from "../components/home/noteFormat";

export type NoteExportFormat = "md" | "txt" | "html" | "docx" | "pdf";

export interface NoteExportFormatOption {
  id: NoteExportFormat;
  label: string;
  extension: string;
  mimeType: string;
  description: string;
}

export const NOTE_EXPORT_FORMATS: NoteExportFormatOption[] = [
  {
    id: "md",
    label: "Markdown (.md)",
    extension: "md",
    mimeType: "text/markdown;charset=utf-8",
    description: "Plain text with formatting markers",
  },
  {
    id: "txt",
    label: "Plain text (.txt)",
    extension: "txt",
    mimeType: "text/plain;charset=utf-8",
    description: "Clean text without formatting markers",
  },
  {
    id: "html",
    label: "HTML (.html)",
    extension: "html",
    mimeType: "text/html;charset=utf-8",
    description: "Standalone formatted webpage",
  },
  {
    id: "docx",
    label: "Word (.docx)",
    extension: "docx",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    description: "Microsoft Word / Google Docs compatible",
  },
  {
    id: "pdf",
    label: "PDF (.pdf)",
    extension: "pdf",
    mimeType: "application/pdf",
    description: "Portable document for sharing & printing",
  },
];

export interface ExportedNoteResult {
  format: NoteExportFormat;
  fileName: string;
  mimeType: string;
  blob: Blob;
}

export function sanitizeExportFilename(rawTitle: string, format: NoteExportFormat): string {
  const withoutExt = rawTitle.trim().replace(/\.(md|txt|html?|docx|pdf)$/i, "");
  const cleaned = withoutExt
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .replace(/[<>:"/\\|?*]+/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[.-]+|[.-]+$/g, "")
    .slice(0, 80);
  const stem = cleaned || "untitled-note";
  return `${stem}.${format}`;
}

function resolveNoteTitle(title: string, body: string): string {
  const trimmed = title.trim();
  if (trimmed) return trimmed;
  const firstLine = stripMarkdown(body).trim().split("\n")[0]?.trim() ?? "";
  return firstLine.slice(0, 60) || "Untitled note";
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatInlineHtml(escapedLine: string): string {
  return escapedLine
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\*(.+?)\*/g, "<em>$1</em>");
}

function buildHtmlDocument(title: string, body: string): string {
  const safeTitle = escapeHtml(title);
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  const blocks: string[] = [];
  let listMode: "ul" | "ol" | null = null;

  const closeList = () => {
    if (listMode) {
      blocks.push(`</${listMode}>`);
      listMode = null;
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      closeList();
      continue;
    }

    const headingMatch = rawLine.match(/^(#{1,3})\s+(.*)$/);
    if (headingMatch) {
      closeList();
      const level = Math.min(3, headingMatch[1].length) + 1;
      blocks.push(`<h${level}>${formatInlineHtml(escapeHtml(headingMatch[2]))}</h${level}>`);
      continue;
    }

    const checklistMatch = rawLine.match(/^- \[([ xX])\]\s+(.*)$/);
    if (checklistMatch) {
      if (listMode !== "ul") {
        closeList();
        listMode = "ul";
        blocks.push('<ul class="checklist">');
      }
      const checked = checklistMatch[1].toLowerCase() === "x";
      const marker = checked ? "&#9745;" : "&#9744;";
      blocks.push(`<li><span aria-hidden="true">${marker}</span> ${formatInlineHtml(escapeHtml(checklistMatch[2]))}</li>`);
      continue;
    }

    const bulletMatch = rawLine.match(/^[-*]\s+(.*)$/);
    if (bulletMatch) {
      if (listMode !== "ul") {
        closeList();
        listMode = "ul";
        blocks.push("<ul>");
      }
      blocks.push(`<li>${formatInlineHtml(escapeHtml(bulletMatch[1]))}</li>`);
      continue;
    }

    const numberedMatch = rawLine.match(/^\d+\.\s+(.*)$/);
    if (numberedMatch) {
      if (listMode !== "ol") {
        closeList();
        listMode = "ol";
        blocks.push("<ol>");
      }
      blocks.push(`<li>${formatInlineHtml(escapeHtml(numberedMatch[1]))}</li>`);
      continue;
    }

    const quoteMatch = rawLine.match(/^>\s?(.*)$/);
    if (quoteMatch) {
      closeList();
      blocks.push(`<blockquote>${formatInlineHtml(escapeHtml(quoteMatch[1]))}</blockquote>`);
      continue;
    }

    closeList();
    blocks.push(`<p>${formatInlineHtml(escapeHtml(rawLine))}</p>`);
  }
  closeList();

  return [
    "<!doctype html>",
    "<html>",
    "<head>",
    '<meta charset="utf-8">',
    `<title>${safeTitle}</title>`,
    "<style>",
    "body { font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; max-width: 720px; margin: 40px auto; padding: 0 20px; line-height: 1.65; color: #16161d; }",
    "h1 { font-size: 1.9rem; margin-bottom: 1rem; border-bottom: 1px solid #e2e2ea; padding-bottom: 0.4rem; }",
    "h2, h3, h4 { margin-top: 1.4rem; }",
    "ul.checklist { list-style: none; padding-left: 0.25rem; }",
    "blockquote { border-left: 3px solid #6b46c1; margin: 1rem 0; padding: 0.25rem 0 0.25rem 1rem; color: #4a4a58; }",
    "p { margin: 0.65rem 0; }",
    "@media print { body { margin: 0; } }",
    "</style>",
    "</head>",
    "<body>",
    `<h1>${safeTitle}</h1>`,
    ...blocks,
    "</body>",
    "</html>",
  ].join("\n");
}

function escapeXml(text: string): string {
  // Strip control characters disallowed in XML 1.0
  const safe = text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "");
  return safe
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function docxParagraph(text: string, opts?: { bold?: boolean; sizeHalfPt?: number; spaceAfter?: number }): string {
  const rPrParts: string[] = [];
  if (opts?.bold) rPrParts.push("<w:b/>");
  if (opts?.sizeHalfPt) rPrParts.push(`<w:sz w:val="${opts.sizeHalfPt}"/><w:szCs w:val="${opts.sizeHalfPt}"/>`);
  const rPr = rPrParts.length > 0 ? `<w:rPr>${rPrParts.join("")}</w:rPr>` : "";
  const pPr = opts?.spaceAfter !== undefined ? `<w:pPr><w:spacing w:after="${opts.spaceAfter}"/></w:pPr>` : "";
  if (!text) return `<w:p>${pPr}</w:p>`;
  return `<w:p>${pPr}<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`;
}

function buildDocxBytes(title: string, body: string): Uint8Array {
  const paragraphs: string[] = [docxParagraph(title, { bold: true, sizeHalfPt: 34, spaceAfter: 200 })];
  const lines = body.replace(/\r\n?/g, "\n").split("\n");

  for (const rawLine of lines) {
    const headingMatch = rawLine.match(/^(#{1,3})\s+(.*)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const size = level === 1 ? 28 : level === 2 ? 24 : 22;
      paragraphs.push(docxParagraph(stripMarkdown(headingMatch[2]), { bold: true, sizeHalfPt: size, spaceAfter: 120 }));
      continue;
    }
    const checkMatch = rawLine.match(/^- \[([ xX])\]\s+(.*)$/);
    if (checkMatch) {
      const box = checkMatch[1].toLowerCase() === "x" ? "[x]" : "[ ]";
      paragraphs.push(docxParagraph(`${box} ${stripMarkdown(checkMatch[2])}`, { spaceAfter: 80 }));
      continue;
    }
    const bulletMatch = rawLine.match(/^[-*]\s+(.*)$/);
    if (bulletMatch) {
      paragraphs.push(docxParagraph(`• ${stripMarkdown(bulletMatch[1])}`, { spaceAfter: 80 }));
      continue;
    }
    const quoteMatch = rawLine.match(/^>\s?(.*)$/);
    if (quoteMatch) {
      paragraphs.push(docxParagraph(`| ${stripMarkdown(quoteMatch[1])}`, { spaceAfter: 100 }));
      continue;
    }
    paragraphs.push(docxParagraph(stripMarkdown(rawLine), { spaceAfter: rawLine.trim() ? 100 : 80 }));
  }

  const contentTypesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    "</Types>";

  const rootRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    "</Relationships>";

  const docRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>';

  const documentXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    `<w:body>${paragraphs.join("")}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body>` +
    "</w:document>";

  return zipSync({
    "[Content_Types].xml": strToU8(contentTypesXml),
    "_rels/.rels": strToU8(rootRelsXml),
    "word/_rels/document.xml.rels": strToU8(docRelsXml),
    "word/document.xml": strToU8(documentXml),
  });
}

interface PdfStyledLine {
  text: string;
  font: "F1" | "F2";
  size: number;
  leading: number;
}

function toWinAnsiString(input: string): string {
  const normalized = input
    .replace(/\r\n?/g, "\n")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2014/g, "--")
    .replace(/\u2013/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/\u2022/g, "*")
    .replace(/\u2610/g, "[ ]")
    .replace(/[\u2611\u2612]/g, "[x]");

  let out = "";
  for (let i = 0; i < normalized.length; i++) {
    const code = normalized.charCodeAt(i);
    if (code === 0x09) {
      out += "  ";
    } else if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff)) {
      out += normalized[i];
    } else {
      out += "?";
    }
  }
  return out;
}

function escapePdfLiteral(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function wrapTextLine(text: string, maxChars: number): string[] {
  if (!text) return [""];
  const words = text.split(/(\s+)/);
  const lines: string[] = [];
  let current = "";

  for (const part of words) {
    if (!part) continue;
    if (current.length + part.length <= maxChars) {
      current += part;
      continue;
    }
    if (current.trimEnd()) {
      lines.push(current.trimEnd());
      current = part.trimStart();
    } else {
      let chunk = part;
      while (chunk.length > maxChars) {
        lines.push(chunk.slice(0, maxChars));
        chunk = chunk.slice(maxChars);
      }
      current = chunk;
    }
  }
  if (current.trimEnd() || lines.length === 0) {
    lines.push(current.trimEnd());
  }
  return lines;
}

function latin1ToBytes(str: string): Uint8Array {
  const bytes = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    bytes[i] = str.charCodeAt(i) & 0xff;
  }
  return bytes;
}

function buildPdfBytes(title: string, body: string): Uint8Array {
  const styledLines: PdfStyledLine[] = [];
  for (const wrapped of wrapTextLine(toWinAnsiString(title), 54)) {
    styledLines.push({ text: wrapped, font: "F2", size: 16, leading: 22 });
  }
  styledLines.push({ text: "", font: "F1", size: 11, leading: 10 });

  const rawLines = body.replace(/\r\n?/g, "\n").split("\n");
  for (const rawLine of rawLines) {
    const headingMatch = rawLine.match(/^(#{1,3})\s+(.*)$/);
    if (headingMatch) {
      const clean = toWinAnsiString(stripMarkdown(headingMatch[2]));
      styledLines.push({ text: "", font: "F1", size: 11, leading: 6 });
      for (const wrapped of wrapTextLine(clean, 66)) {
        styledLines.push({ text: wrapped, font: "F2", size: 13, leading: 18 });
      }
      continue;
    }
    const clean = toWinAnsiString(
      rawLine
        .replace(/^- \[ \]\s+/, "[ ] ")
        .replace(/^- \[[xX]\]\s+/, "[x] ")
        .replace(/^[-*]\s+/, "* ")
    );
    const plain = clean.startsWith("[ ] ") || clean.startsWith("[x] ") || clean.startsWith("* ")
      ? stripMarkdown(clean.slice(0, 4)) + stripMarkdown(clean.slice(4))
      : stripMarkdown(clean);

    for (const wrapped of wrapTextLine(plain, 82)) {
      styledLines.push({ text: wrapped, font: "F1", size: 11, leading: 16 });
    }
  }

  // Paginate lines across US Letter (612 x 792) pages
  const pageHeight = 792;
  const topY = pageHeight - 58;
  const bottomY = 56;
  const pages: string[][] = [[]];
  let y = topY;

  for (const line of styledLines) {
    if (y - line.leading < bottomY && pages[pages.length - 1].length > 0) {
      pages.push([]);
      y = topY;
    }
    if (line.text) {
      const cmd = `BT /${line.font} ${line.size} Tf 54 ${y} Td (${escapePdfLiteral(line.text)}) Tj ET`;
      pages[pages.length - 1].push(cmd);
    }
    y -= line.leading;
  }

  // Build PDF objects:
  // 1 = Catalog, 2 = Pages, 3 = F1 (Helvetica), 4 = F2 (Helvetica-Bold),
  // then pairs for each page: Page object & Content stream object.
  const objects: string[] = [];
  const pageObjNumbers: number[] = [];

  // Placeholder slots 1..4
  objects.push(""); // 1
  objects.push(""); // 2
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"); // 3
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>"); // 4

  for (const commands of pages) {
    const streamData = commands.join("\n");
    const pageObjNum = objects.length + 1;
    const contentObjNum = objects.length + 2;
    pageObjNumbers.push(pageObjNum);

    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObjNum} 0 R >>`
    );
    objects.push(`<< /Length ${streamData.length} >>\nstream\n${streamData}\nendstream`);
  }

  objects[0] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[1] = `<< /Type /Pages /Kids [${pageObjNumbers.map((n) => `${n} 0 R`).join(" ")}] /Count ${pageObjNumbers.length} >>`;

  const chunks: Uint8Array[] = [];
  let byteOffset = 0;
  const pushStr = (s: string) => {
    const b = latin1ToBytes(s);
    chunks.push(b);
    byteOffset += b.length;
  };

  pushStr("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  const offsets: number[] = [0];

  for (let i = 0; i < objects.length; i++) {
    offsets.push(byteOffset);
    pushStr(`${i + 1} 0 obj\n${objects[i]}\nendobj\n`);
  }

  const xrefOffset = byteOffset;
  const totalEntries = objects.length + 1;
  const xrefLines = [`xref\n0 ${totalEntries}\n0000000000 65535 f \n`];
  for (let i = 1; i < offsets.length; i++) {
    xrefLines.push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  }
  pushStr(xrefLines.join(""));
  pushStr(`trailer\n<< /Size ${totalEntries} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  const merged = new Uint8Array(byteOffset);
  let pos = 0;
  for (const c of chunks) {
    merged.set(c, pos);
    pos += c.length;
  }
  return merged;
}

export async function exportNoteToBlob(input: {
  title: string;
  body: string;
  format: NoteExportFormat;
  fileNameBase?: string;
}): Promise<ExportedNoteResult> {
  const title = resolveNoteTitle(input.title, input.body);
  const body = input.body.replace(/\r\n?/g, "\n");
  const fileName = sanitizeExportFilename(input.fileNameBase?.trim() || title, input.format);
  const meta = NOTE_EXPORT_FORMATS.find((f) => f.id === input.format) ?? NOTE_EXPORT_FORMATS[0];

  switch (input.format) {
    case "md": {
      const content = body ? `# ${title}\n\n${body.trimEnd()}\n` : `# ${title}\n`;
      return {
        format: "md",
        fileName,
        mimeType: meta.mimeType,
        blob: new Blob([content], { type: meta.mimeType }),
      };
    }
    case "txt": {
      const plain = stripMarkdown(body).trim();
      const content = plain ? `${title}\n\n${plain}\n` : `${title}\n`;
      return {
        format: "txt",
        fileName,
        mimeType: meta.mimeType,
        blob: new Blob([content], { type: meta.mimeType }),
      };
    }
    case "html": {
      const html = buildHtmlDocument(title, body);
      return {
        format: "html",
        fileName,
        mimeType: meta.mimeType,
        blob: new Blob([html], { type: meta.mimeType }),
      };
    }
    case "docx": {
      const bytes = buildDocxBytes(title, body);
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      return {
        format: "docx",
        fileName,
        mimeType: meta.mimeType,
        blob: new Blob([copy], { type: meta.mimeType }),
      };
    }
    case "pdf": {
      const bytes = buildPdfBytes(title, body);
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      return {
        format: "pdf",
        fileName,
        mimeType: meta.mimeType,
        blob: new Blob([copy], { type: meta.mimeType }),
      };
    }
  }
}

export function downloadExportedNote(result: ExportedNoteResult): void {
  const url = URL.createObjectURL(result.blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = result.fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
