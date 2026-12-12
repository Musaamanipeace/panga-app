import "fake-indexeddb/auto";
import { strFromU8, unzipSync } from "fflate";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import NotesPanel from "../../components/home/NotesPanel";
import { ConfirmDialogHost, ToastContainer } from "../../components/ui";
import * as googleAuth from "../../sync/googleAuth";
import { uploadExportedNoteToDrive } from "../../sync/googleDriveExport";
import { DriveAuthExpiredError } from "../../sync/googleDriveSync";
import { exportNoteToBlob, sanitizeExportFilename } from "../noteExport";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement | null = null;
let root: Root | null = null;

async function settle(ms = 40) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

async function readBlobText(blob: Blob): Promise<string> {
  if (typeof blob.text === "function") return blob.text();
  return new Response(blob).text();
}

async function readBlobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === "function") {
    return new Uint8Array(await blob.arrayBuffer());
  }
  return new Uint8Array(await new Response(blob).arrayBuffer());
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(async () => {
  vi.restoreAllMocks();
  if (root) {
    await act(async () => root!.unmount());
    root = null;
  }
  host?.remove();
  host = null;
  localStorage.clear();
});

describe("free note export (Downloads & Google Drive)", () => {
  it("sanitizes filenames cleanly across formats", () => {
    expect(sanitizeExportFilename("Project Plan: Q4 / Draft.md", "docx")).toBe("Project-Plan-Q4-Draft.docx");
    expect(sanitizeExportFilename("   ", "pdf")).toBe("untitled-note.pdf");
  });

  it("exports valid .md, .txt, XSS-safe .html, unzippable .docx, and valid .pdf blobs", async () => {
    const title = 'Sprint <script>alert("xss")</script> Notes';
    const body = "# Overview\n\n- [ ] Ship exporter\n- [x] Remove paywall\n\n> Keep **simple** & *fast*.";

    const md = await exportNoteToBlob({ title, body, format: "md" });
    const mdText = await readBlobText(md.blob);
    expect(md.fileName).toMatch(/\.md$/);
    expect(mdText).toContain(`# ${title}`);
    expect(mdText).toContain("- [ ] Ship exporter");

    const txt = await exportNoteToBlob({ title, body, format: "txt" });
    const txtText = await readBlobText(txt.blob);
    expect(txt.fileName).toMatch(/\.txt$/);
    expect(txtText).toContain("Keep simple & fast.");
    expect(txtText).not.toContain("**");

    const html = await exportNoteToBlob({ title, body, format: "html" });
    const htmlText = await readBlobText(html.blob);
    expect(htmlText).not.toContain("<script>");
    expect(htmlText).toContain("&lt;script&gt;");
    expect(htmlText).toContain("<strong>simple</strong>");

    const docx = await exportNoteToBlob({ title: "Clean Title", body, format: "docx" });
    const docxBytes = await readBlobBytes(docx.blob);
    const unzipped = unzipSync(docxBytes);
    expect(unzipped["word/document.xml"]).toBeDefined();
    const docXml = strFromU8(unzipped["word/document.xml"]);
    expect(docXml).toContain("Clean Title");
    expect(docXml).toContain("Ship exporter");

    const pdf = await exportNoteToBlob({ title: "Clean Title", body, format: "pdf" });
    const pdfBytes = await readBlobBytes(pdf.blob);
    const pdfText = new TextDecoder("latin1").decode(pdfBytes);
    expect(pdfText.startsWith("%PDF-1.4\n")).toBe(true);
    expect(pdfText.trimEnd().endsWith("%%EOF")).toBe(true);
    expect(pdfText).toContain("(Clean Title) Tj");
    expect(pdfText).toContain("xref");
  });

  it("uploads exported notes into panga/exports on Google Drive and surfaces DriveAuthExpiredError on 401", async () => {
    const fetchMock = vi
      .fn()
      // 1. findDriveFolder -> root exists
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ files: [{ id: "root-panga-id" }] }), { status: 200 })
      )
      // 2. findDriveExportsFolder -> missing
      .mockResolvedValueOnce(new Response(JSON.stringify({ files: [] }), { status: 200 }))
      // 3. create exports subfolder
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: "exports-folder-id" }), { status: 200 }))
      // 4. multipart upload
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: "drive-file-99",
            name: "Clean-Title.pdf",
            webViewLink: "https://drive.google.com/file/d/drive-file-99/view",
            size: "512",
          }),
          { status: 200 }
        )
      );
    vi.stubGlobal("fetch", fetchMock);

    const pdf = await exportNoteToBlob({ title: "Clean Title", body: "Hello", format: "pdf" });
    const uploaded = await uploadExportedNoteToDrive("tok-1", pdf.blob, pdf.fileName, pdf.mimeType);
    expect(uploaded.driveFileId).toBe("drive-file-99");
    expect(uploaded.driveRoute).toBe("panga/exports/Clean-Title.pdf");
    expect(uploaded.driveUrl).toBe("https://drive.google.com/file/d/drive-file-99/view");

    // Verify 401 raises DriveAuthExpiredError
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(new Response("Unauthorized", { status: 401 }))
    );
    await expect(
      uploadExportedNoteToDrive("expired-tok", pdf.blob, pdf.fileName, pdf.mimeType)
    ).rejects.toBeInstanceOf(DriveAuthExpiredError);
  });

  it("renders Export note modal in NotesPanel for free download or Google Drive upload", async () => {
    vi.spyOn(googleAuth, "getDriveAccessToken").mockResolvedValue("live-token");
    const fetchMock = vi
      .fn()
      // 1. ensureDriveFolder -> findDriveFolder
      .mockResolvedValueOnce(new Response(JSON.stringify({ files: [{ id: "root-id" }] }), { status: 200 }))
      // 2. ensureDriveExportsFolder -> findDriveExportsFolder -> findDriveFolder
      .mockResolvedValueOnce(new Response(JSON.stringify({ files: [{ id: "root-id" }] }), { status: 200 }))
      // 3. findDriveExportsFolder -> exports subfolder query
      .mockResolvedValueOnce(new Response(JSON.stringify({ files: [{ id: "exp-id" }] }), { status: 200 }))
      // 4. uploadExportedNoteToDrive -> multipart POST
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: "exp-file-1",
            name: "Field-Report.md",
            webViewLink: "https://drive.google.com/file/d/exp-file-1/view",
            size: "128",
          }),
          { status: 200 }
        )
      );
    vi.stubGlobal("fetch", fetchMock);

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    await act(async () => {
      root!.render(
        <MemoryRouter>
          <NotesPanel />
          <ToastContainer />
          <ConfirmDialogHost />
        </MemoryRouter>
      );
    });
    await settle();

    const addFab = document.body.querySelector('button[aria-label="Add note"]') as HTMLButtonElement;
    expect(addFab).not.toBeNull();
    await act(async () => {
      addFab.click();
    });
    await act(async () => {
      Array.from(document.body.querySelectorAll<HTMLButtonElement>("button"))
        .find((b) => b.textContent?.trim() === "New note")
        ?.click();
    });
    await settle();

    const titleInput = host.querySelector("input.notes-title-input") as HTMLInputElement;
    const bodyArea = host.querySelector("textarea.notes-body-input") as HTMLTextAreaElement;
    const inputSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    const areaSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;

    await act(async () => {
      inputSetter.call(titleInput, "Field Report");
      titleInput.dispatchEvent(new Event("input", { bubbles: true }));
      areaSetter.call(bodyArea, "All free exports work cleanly.");
      bodyArea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await settle();

    const noteActionsBtn = host.querySelector('button[aria-label="Note actions"]') as HTMLButtonElement;
    expect(noteActionsBtn).not.toBeNull();
    await act(async () => {
      noteActionsBtn.click();
    });
    await settle();

    const exportBtn = [...document.body.querySelectorAll('[role="menu"] button')].find(
      (b) => b.textContent?.trim() === "Export"
    ) as HTMLButtonElement;
    expect(exportBtn).toBeDefined();
    expect(exportBtn.disabled).toBe(false);

    await act(async () => {
      exportBtn.click();
    });
    await settle();

    const dialog = document.body.querySelector('[role="dialog"][aria-label="Export note"]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).not.toContain("Upgrade");

    const driveDest = [...dialog.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Google Drive")
    ) as HTMLButtonElement;
    await act(async () => {
      driveDest.click();
    });
    await settle();

    const submitBtn = dialog.querySelector('button[type="submit"]') as HTMLButtonElement;
    await act(async () => {
      submitBtn.click();
    });
    await settle(80);

    expect(dialog.textContent).toContain("panga/exports/Field-Report.md");
    expect(dialog.textContent).toContain("Copy Drive link");
  });
});
