import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useInRouterContext, useNavigate } from "react-router-dom";
import {
  collectGlobalWorkspaceSnapshot,
  deleteNoteInWorkspace,
  isGodWorkspaceMode,
  updateNoteInWorkspace,
} from "../../data/globalWorkspace";
import {
  extractExplicitHypertextSegments,
  loadReferenceIndex,
  navigateToReference,
  resolveExplicitTargetOnDemand,
  type ReferenceIndex,
} from "../../data/referenceRoutes";
import {
  createNote,
  listAllNotes,
  type Note,
} from "../../data/notes";
import {
  createNoteFolder,
  deleteNoteFolder,
  listNoteFolders,
  type NoteFolder,
} from "../../data/noteFolders";
import { db } from "../../data/db";
import { switchWorkspace } from "../../data/workspaces";
import { DEFAULT_WORKSPACE_ID, getActiveWorkspaceId } from "../../data/workspaceState";
import { getSessionUserId } from "../../auth/sessionUserId";
import { confirmAction, confirmDelete, copyToClipboard, showToast } from "../ui";
import MoveToWorkspaceButton from "../MoveToWorkspaceButton";
import ReadAloudButton from "../ReadAloudButton";
import ResourceLinkPickerModal from "../ResourceLinkPickerModal";
import { ProofreadTrigger } from "../Proofread";
import { focusComposerSync, publishComposeTarget } from "../orb/orbCompose";
import {
  stripMarkdown,
  toggleLinePrefix,
  wrapSelection,
  type EditResult,
  type LineFormat,
} from "./noteFormat";
import { spellCheckInputProps, useSpellCheckEnabled } from "../../data/useSpellCheck";
import {
  downloadExportedNote,
  exportNoteToBlob,
  NOTE_EXPORT_FORMATS,
  sanitizeExportFilename,
  type NoteExportFormat,
} from "../../data/noteExport";
import {
  getDriveAccessToken,
  googleSignIn,
  subscribeGoogleAuth,
  type GoogleAuthState,
} from "../../sync/googleAuth";
import {
  uploadExportedNoteToDrive,
  type UploadedDriveExport,
} from "../../sync/googleDriveExport";

const ALL = "__all__";
const UNFILED = "__unfiled__";
const WS_PREFIX = "ws:";
const NOTES_STATE_PREFIX = "panga_notes_editor_state";
const NOTES_DB_DRAFT_ID = "notes_active_draft";

interface Draft {
  /** null while the note has not been saved yet. */
  id: string | null;
  workspaceId?: string;
  workspaceName?: string;
  title: string;
  body: string;
  folderId: string | null;
  baseTitle: string;
  baseBody: string;
}

interface PersistedNotesState {
  view: string;
  draft: Draft | null;
}

interface ScopedNote {
  workspaceId: string;
  workspaceName: string;
  isMain: boolean;
  folderName: string | null;
  note: Note;
}

interface WorkspaceNoteGroup {
  workspaceId: string;
  workspaceName: string;
  isMain: boolean;
  folders: NoteFolder[];
  notes: Note[];
}

function emptyDraft(folderId: string | null = null): Draft {
  return {
    id: null,
    workspaceId: getActiveWorkspaceId(),
    title: "",
    body: "",
    folderId,
    baseTitle: "",
    baseBody: "",
  };
}

function storageKey(): string {
  return `${NOTES_STATE_PREFIX}_${getSessionUserId() ?? "guest"}_${getActiveWorkspaceId()}`;
}

function readLocalNotesState(): PersistedNotesState | null {
  if (typeof window === "undefined" || !window.localStorage) return null;
  try {
    const raw = localStorage.getItem(storageKey());
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedNotesState>;
    if (!parsed || typeof parsed !== "object") return null;
    const view = typeof parsed.view === "string" && parsed.view ? parsed.view : ALL;
    const d = parsed.draft;
    if (d && typeof d === "object") {
      return {
        view,
        draft: {
          id: typeof d.id === "string" ? d.id : null,
          workspaceId: typeof d.workspaceId === "string" ? d.workspaceId : undefined,
          workspaceName: typeof d.workspaceName === "string" ? d.workspaceName : undefined,
          title: typeof d.title === "string" ? d.title : "",
          body: typeof d.body === "string" ? d.body : "",
          folderId: typeof d.folderId === "string" ? d.folderId : null,
          baseTitle: typeof d.baseTitle === "string" ? d.baseTitle : "",
          baseBody: typeof d.baseBody === "string" ? d.baseBody : "",
        },
      };
    }
    return { view, draft: null };
  } catch {
    return null;
  }
}

function writeLocalNotesState(state: PersistedNotesState): void {
  if (typeof window === "undefined" || !window.localStorage) return;
  try {
    localStorage.setItem(storageKey(), JSON.stringify(state));
  } catch {
    /* ignore storage quota errors */
  }
}

function clipTitle(t: string): string {
  return stripMarkdown(t).trim().split("\n")[0].slice(0, 60) || "Untitled note";
}

function folderDepth(folders: NoteFolder[], f: NoteFolder): number {
  let depth = 0;
  let cur: NoteFolder | undefined = f;
  while (cur?.parentFolderId && depth < 10) {
    cur = folders.find((x) => x.id === cur!.parentFolderId);
    depth++;
  }
  return depth;
}

function useSafeNavigate(): (to: string) => void {
  const inRouter = useInRouterContext();
  if (!inRouter) {
    return () => {};
  }
  // eslint-disable-next-line react-hooks/rules-of-hooks
  return useNavigate();
}

export default function NotesPanel({
  initialFolderId,
  initialNoteId,
  initialBrowse,
}: {
  initialFolderId?: string | null;
  initialNoteId?: string | null;
  initialBrowse?: boolean;
}) {
  const navigate = useSafeNavigate();
  const initialSaved = useMemo(() => readLocalNotesState(), []);
  const [folders, setFolders] = useState<NoteFolder[]>([]);
  const [groups, setGroups] = useState<WorkspaceNoteGroup[]>([]);
  const [godMode, setGodMode] = useState(false);
  const [view, setView] = useState<string>(() => {
    if (initialFolderId) return initialFolderId;
    return initialSaved?.view || ALL;
  });
  // Default Notes tab directly into an open editor unless ?browse=1 was opened from Insights.
  const [draft, setDraft] = useState<Draft | null>(() => {
    if (initialBrowse && !initialNoteId) {
      const savedDraft = initialSaved?.draft;
      const savedHasContent = Boolean(
        savedDraft && (savedDraft.title !== savedDraft.baseTitle || savedDraft.body !== savedDraft.baseBody)
      );
      if (!savedHasContent) return null;
    }
    if (initialSaved?.draft) return initialSaved.draft;
    const initFolder =
      initialFolderId && initialFolderId !== ALL && initialFolderId !== UNFILED
        ? initialFolderId
        : initialSaved?.view &&
            initialSaved.view !== ALL &&
            initialSaved.view !== UNFILED &&
            !initialSaved.view.startsWith(WS_PREFIX)
          ? initialSaved.view
          : null;
    return emptyDraft(initFolder);
  });
  const [noteMode, setNoteMode] = useState<"edit" | "preview">("edit");
  const [refIndex, setRefIndex] = useState<ReferenceIndex | null>(null);
  const [linkPickerOpen, setLinkPickerOpen] = useState(false);
  const [linkSelection, setLinkSelection] = useState<{
    start: number;
    end: number;
    selectedText: string;
  }>({ start: 0, end: 0, selectedText: "" });
  const [folderMenuOpen, setFolderMenuOpen] = useState(false);
  const [addingFolder, setAddingFolder] = useState(false);
  const [folderName, setFolderName] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportFormat, setExportFormat] = useState<NoteExportFormat>("md");
  const [exportDestination, setExportDestination] = useState<"download" | "drive">("download");
  const [exportFilename, setExportFilename] = useState("");
  const [exportBusy, setExportBusy] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportDriveResult, setExportDriveResult] = useState<UploadedDriveExport | null>(null);
  const [driveAuth, setDriveAuth] = useState<GoogleAuthState | null>(null);
  const { enabled: spellCheckEnabled, toggle: toggleSpellCheck } = useSpellCheckEnabled();
  const spellInput = spellCheckInputProps(spellCheckEnabled);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const foldersRef = useRef<HTMLElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const pendingSelection = useRef<{ start: number; end: number } | null>(null);
  const hydratedFromDb = useRef(false);

  useEffect(() => {
    return subscribeGoogleAuth(setDriveAuth);
  }, []);

  useEffect(() => {
    if (noteMode !== "preview") return;
    let cancelled = false;
    void loadReferenceIndex().then((idx) => {
      if (!cancelled) setRefIndex(idx);
    });
    return () => {
      cancelled = true;
    };
  }, [noteMode, draft?.body]);

  const reload = useCallback(async () => {
    if (isGodWorkspaceMode()) {
      const snap = await collectGlobalWorkspaceSnapshot();
      const wsGroups: WorkspaceNoteGroup[] = snap.groups.map((g) => ({
        workspaceId: g.workspace.id,
        workspaceName: g.label,
        isMain: g.isMain,
        folders: g.tables.noteFolders,
        notes: g.tables.notes,
      }));
      const mainGroup = wsGroups.find((g) => g.isMain);
      const mainFolders = mainGroup?.folders ?? [];
      setGodMode(true);
      setGroups(wsGroups);
      setFolders(mainFolders);
      setView((prev) =>
        prev === ALL ||
        prev === UNFILED ||
        (prev.startsWith(WS_PREFIX) && wsGroups.some((g) => `${WS_PREFIX}${g.workspaceId}` === prev)) ||
        mainFolders.some((f) => f.id === prev)
          ? prev
          : ALL
      );
      return;
    }

    const [allFolders, allNotes] = await Promise.all([listNoteFolders(), listAllNotes()]);
    setGodMode(false);
    setFolders(allFolders);
    setGroups([
      {
        workspaceId: getActiveWorkspaceId(),
        workspaceName: "Main",
        isMain: true,
        folders: allFolders,
        notes: allNotes,
      },
    ]);
    setView((prev) =>
      prev === ALL || prev === UNFILED || allFolders.some((f) => f.id === prev) ? prev : ALL
    );
  }, []);

  useEffect(() => {
    void reload();
    const onUpdate = () => void reload();
    window.addEventListener("panga-data-updated", onUpdate);
    window.addEventListener("panga-workspace-switched", onUpdate);
    window.addEventListener("panga-workspaces-updated", onUpdate);
    return () => {
      window.removeEventListener("panga-data-updated", onUpdate);
      window.removeEventListener("panga-workspace-switched", onUpdate);
      window.removeEventListener("panga-workspaces-updated", onUpdate);
    };
  }, [reload]);

  useEffect(() => {
    if (initialBrowse && !initialNoteId) {
      setDraft((cur) => {
        if (!cur) return null;
        const isCleanNew = !cur.id && !cur.title.trim() && !cur.body.trim();
        return isCleanNew ? null : cur;
      });
    }
  }, [initialBrowse, initialNoteId]);

  // Fallback hydration from IndexedDB draft record when localStorage had no draft (e.g. after JSON import/sync).
  useEffect(() => {
    if (hydratedFromDb.current || initialNoteId || initialBrowse) return;
    hydratedFromDb.current = true;
    if (initialSaved?.draft) return;
    void (async () => {
      try {
        if (!db.isOpen()) await db.open();
        const row = await db.drafts.get(NOTES_DB_DRAFT_ID);
        if (!row?.content) return;
        const parsed = JSON.parse(row.content) as Partial<PersistedNotesState>;
        if (parsed.view) setView(parsed.view);
        if (parsed.draft) setDraft(parsed.draft);
      } catch {
        /* ignore malformed db draft */
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist editor state + view debounced in localStorage and IndexedDB, flushing on hide/unmount.
  const latestNotesStateRef = useRef<PersistedNotesState>({ view, draft });
  latestNotesStateRef.current = { view, draft };

  useEffect(() => {
    const state: PersistedNotesState = { view, draft };
    const timer = window.setTimeout(() => {
      writeLocalNotesState(state);
      void (async () => {
        try {
          if (!db.isOpen()) await db.open();
          await db.drafts.put({
            id: NOTES_DB_DRAFT_ID,
            entityType: "note",
            entityId: draft?.id ?? null,
            title: draft?.title ?? null,
            content: JSON.stringify(state),
            updatedAt: Date.now(),
          });
        } catch {
          /* ignore background draft persistence error */
        }
      })();
    }, 220);
    return () => {
      window.clearTimeout(timer);
    };
  }, [view, draft]);

  useEffect(() => {
    const flush = () => writeLocalNotesState(latestNotesStateRef.current);
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);

  const scopedNotes: ScopedNote[] = useMemo(() => {
    const out: ScopedNote[] = [];
    for (const g of groups) {
      const folderMap = new Map(g.folders.map((f) => [f.id, f.title]));
      for (const note of g.notes) {
        out.push({
          workspaceId: g.workspaceId,
          workspaceName: g.workspaceName,
          isMain: g.isMain,
          folderName: note.folderId ? folderMap.get(note.folderId) ?? null : null,
          note,
        });
      }
    }
    return out;
  }, [groups]);

  // A search result or shortcut for a folder/note selects it directly.
  useEffect(() => {
    if (initialNoteId) {
      const item = scopedNotes.find((x) => x.note.id === initialNoteId);
      if (item) {
        openNote(item);
        return;
      }
    }
    if (initialFolderId && folders.some((f) => f.id === initialFolderId)) setView(initialFolderId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialFolderId, initialNoteId, folders, scopedNotes]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("panga-ui-layout", { detail: { noteFoldersOpen: folderMenuOpen } }));
    }
    if (!folderMenuOpen) return;
    function onPointerDown(e: MouseEvent | TouchEvent) {
      const target = e.target as Node | null;
      if (foldersRef.current && target && !foldersRef.current.contains(target)) {
        setFolderMenuOpen(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setFolderMenuOpen(false);
    }
    const onCloseOverlays = () => setFolderMenuOpen(false);
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("touchstart", onPointerDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("panga-close-overlays", onCloseOverlays);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("touchstart", onPointerDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("panga-close-overlays", onCloseOverlays);
    };
  }, [folderMenuOpen]);

  useEffect(() => {
    if (!exportOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !exportBusy) {
        setExportOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [exportOpen, exportBusy]);

  // Restore the caret after a toolbar edit.
  useEffect(() => {
    if (pendingSelection.current && bodyRef.current) {
      const { start, end } = pendingSelection.current;
      bodyRef.current.focus();
      bodyRef.current.setSelectionRange(start, end);
      pendingSelection.current = null;
    }
  }, [draft?.body]);

  const dirty = !!draft && (draft.title !== draft.baseTitle || draft.body !== draft.baseBody);
  const currentFolder = folders.find((f) => f.id === view) ?? null;
  const selectedWsGroup = view.startsWith(WS_PREFIX)
    ? groups.find((g) => `${WS_PREFIX}${g.workspaceId}` === view) ?? null
    : null;
  const viewLabel =
    view === ALL
      ? godMode
        ? "All workspaces"
        : "All notes"
      : view === UNFILED
        ? "Unfiled"
        : selectedWsGroup
          ? selectedWsGroup.workspaceName
          : currentFolder?.title ?? "All notes";

  const shown = useMemo(() => {
    const inView = scopedNotes.filter((entry) => {
      if (view === ALL) return true;
      if (view === UNFILED) return (!godMode || entry.isMain) && !entry.note.folderId;
      if (view.startsWith(WS_PREFIX)) {
        return `${WS_PREFIX}${entry.workspaceId}` === view;
      }
      return entry.isMain && entry.note.folderId === view;
    });
    const q = searchQuery.trim().toLowerCase();
    const list = q
      ? inView.filter(
          ({ note, workspaceName, folderName }) =>
            note.title.toLowerCase().includes(q) ||
            note.body.toLowerCase().includes(q) ||
            workspaceName.toLowerCase().includes(q) ||
            (folderName ?? "").toLowerCase().includes(q) ||
            note.tags.some((tag) => tag.toLowerCase().includes(q))
        )
      : inView;
    return list.slice().sort((a, b) => b.note.updatedAt - a.note.updatedAt);
  }, [scopedNotes, view, searchQuery, godMode]);

  const shownByWorkspace = useMemo(() => {
    if (!godMode) return [];
    const byWs = new Map<string, ScopedNote[]>();
    for (const item of shown) {
      const arr = byWs.get(item.workspaceId) ?? [];
      arr.push(item);
      byWs.set(item.workspaceId, arr);
    }
    return groups
      .map((g) => ({
        group: g,
        items: byWs.get(g.workspaceId) ?? [],
      }))
      .filter((x) => x.items.length > 0);
  }, [godMode, groups, shown]);

  function openNote(entry: ScopedNote) {
    setError(null);
    setDraft({
      id: entry.note.id,
      workspaceId: entry.workspaceId,
      workspaceName: entry.workspaceName,
      title: entry.note.title,
      body: entry.note.body ?? "",
      folderId: entry.note.folderId ?? null,
      baseTitle: entry.note.title,
      baseBody: entry.note.body ?? "",
    });
  }

  function startNew() {
    setError(null);
    setNoteMode("edit");
    const folderId =
      view === ALL || view === UNFILED || view.startsWith(WS_PREFIX) ? null : view;
    setDraft(emptyDraft(folderId));
  }

  async function closeEditor() {
    if (dirty) {
      const discard = await confirmAction({
        title: "Discard changes?",
        message: "This note has unsaved changes.",
        confirmLabel: "Discard",
        cancelLabel: "Keep editing",
        danger: true,
      });
      if (!discard) return;
    }
    setDraft(null);
    setError(null);
  }

  async function saveNote() {
    if (!draft) return;
    const body = draft.body.trim();
    if (!body && !draft.title.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const title = draft.title.trim() || clipTitle(body);
      if (draft.id) {
        const wsId = draft.workspaceId ?? getActiveWorkspaceId();
        await updateNoteInWorkspace(wsId, draft.id, { title, body, folderId: draft.folderId });
        setDraft({ ...draft, title, body, baseTitle: title, baseBody: body });
      } else {
        const created = await createNote({ folderId: draft.folderId, title, body });
        setDraft({
          ...draft,
          id: created.id,
          workspaceId: getActiveWorkspaceId(),
          title,
          body,
          baseTitle: title,
          baseBody: body,
        });
      }
      await reload();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not save the note.");
    } finally {
      setSaving(false);
    }
  }

  async function removeNote() {
    if (!draft?.id) {
      setDraft(emptyDraft(draft?.folderId ?? null));
      return;
    }
    if (!(await confirmDelete({ kind: "note", name: draft.title }))) return;
    const wsId = draft.workspaceId ?? getActiveWorkspaceId();
    await deleteNoteInWorkspace(wsId, draft.id);
    const folderId =
      view === ALL || view === UNFILED || view.startsWith(WS_PREFIX) ? null : view;
    setDraft(emptyDraft(folderId));
    await reload();
  }

  function openExportModal() {
    if (!draft || (!draft.title.trim() && !draft.body.trim())) {
      showToast("Write or open a note first to export it.", "info");
      return;
    }
    setExportFilename(draft.title.trim() || clipTitle(draft.body));
    setExportError(null);
    setExportDriveResult(null);
    setExportOpen(true);
  }

  async function handleConfirmExport(e?: React.FormEvent) {
    e?.preventDefault();
    if (!draft) return;
    setExportBusy(true);
    setExportError(null);
    setExportDriveResult(null);
    try {
      const exported = await exportNoteToBlob({
        title: draft.title,
        body: draft.body,
        format: exportFormat,
        fileNameBase: exportFilename,
      });

      if (exportDestination === "download") {
        downloadExportedNote(exported);
        showToast(`Downloaded ${exported.fileName}.`, "success");
        setExportOpen(false);
        return;
      }

      let token = await getDriveAccessToken();
      if (!token) {
        const res = await googleSignIn();
        token = res.accessToken;
      }
      const uploaded = await uploadExportedNoteToDrive(
        token,
        exported.blob,
        exported.fileName,
        exported.mimeType
      );
      setExportDriveResult(uploaded);
      showToast(`Saved ${uploaded.fileName} to ${uploaded.driveRoute}.`, "success");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Could not export this note.";
      setExportError(msg);
      showToast(msg, "error");
    } finally {
      setExportBusy(false);
    }
  }

  const saveNoteRef = useRef(saveNote);
  saveNoteRef.current = saveNote;
  const openNoteLinkPickerRef = useRef(() => {
    if (!draft) return;
    const el = bodyRef.current;
    const start = el?.selectionStart ?? draft.body.length;
    const end = el?.selectionEnd ?? start;
    setLinkSelection({
      start,
      end,
      selectedText: draft.body.slice(start, end),
    });
    setLinkPickerOpen(true);
  });
  openNoteLinkPickerRef.current = () => {
    if (!draft) return;
    const el = bodyRef.current;
    const start = el?.selectionStart ?? draft.body.length;
    const end = el?.selectionEnd ?? start;
    setLinkSelection({
      start,
      end,
      selectedText: draft.body.slice(start, end),
    });
    setLinkPickerOpen(true);
  };

  const contextActionRef = useRef<(action: string) => void>(() => {});
  contextActionRef.current = (action: string) => {
    if (action === "add_note" || action === "new_note") {
      setFolderMenuOpen(false);
      startNew();
      window.setTimeout(() => {
        focusComposerSync(bodyRef.current, { caretToEnd: true, label: "Note" });
      }, 0);
      return;
    }
    if (action === "add_folder") {
      setFolderMenuOpen(true);
      setAddingFolder(true);
      window.setTimeout(() => {
        folderInputRef.current?.scrollIntoView?.({ block: "center" });
        folderInputRef.current?.focus();
      }, 20);
      return;
    }
    if (action === "save_note") {
      if (!draft) {
        showToast("Open or write a note first.", "info");
        return;
      }
      if (!draft.body.trim() && !draft.title.trim()) {
        showToast("Write a title or note body first.", "info");
        focusComposerSync(bodyRef.current, { label: "Note" });
        return;
      }
      void saveNote().then(() => showToast("Note saved.", "success"));
      return;
    }
    if (action === "delete_note") {
      void removeNote();
      return;
    }
    if (action === "read_aloud") {
      const btn = document.querySelector<HTMLButtonElement>(
        '.notes-editor-actions button[title="Read aloud"], .notes-editor-actions button[title*="reading"]'
      );
      if (btn) {
        btn.click();
      } else {
        showToast("Open a note first to read it aloud.", "info");
      }
      return;
    }
    if (action === "proofread") {
      if (!draft?.body.trim()) {
        showToast("Write something in the note first to proofread.", "info");
        return;
      }
      const btn = document.querySelector<HTMLButtonElement>(
        '.notes-toolbar button[data-tip*="grammar"]'
      );
      btn?.click();
      return;
    }
    if (action === "export_note") {
      openExportModal();
    }
  };

  useEffect(() => {
    const onContextAction = (e: Event) => {
      const detail = (e as CustomEvent<{ domain?: string; action?: string }>).detail;
      if (detail?.domain !== "notes" || !detail.action) return;
      contextActionRef.current(detail.action);
    };
    window.addEventListener("panga-context-action", onContextAction);
    return () => window.removeEventListener("panga-context-action", onContextAction);
  }, []);

  function applyEdit(fn: (value: string, start: number, end: number) => EditResult) {
    if (!draft) return;
    const el = bodyRef.current;
    const start = el?.selectionStart ?? draft.body.length;
    const end = el?.selectionEnd ?? draft.body.length;
    const res = fn(draft.body, start, end);
    pendingSelection.current = { start: res.selStart, end: res.selEnd };
    setDraft({ ...draft, body: res.value });
  }

  const wrap = (marker: string) => applyEdit((v, s, e) => wrapSelection(v, s, e, marker));
  const line = (kind: LineFormat) => applyEdit((v, s, e) => toggleLinePrefix(v, s, e, kind));

  async function handleAddFolder(e: React.FormEvent) {
    e.preventDefault();
    const title = folderName.trim();
    if (!title) return;
    const parent = currentFolder?.id ?? null;
    const created = await createNoteFolder({ title, parentFolderId: parent });
    setFolderName("");
    setAddingFolder(false);
    await reload();
    if (created?.id) setView(created.id);
  }

  async function handleDeleteFolder() {
    if (!currentFolder) return;
    if (
      !(await confirmDelete({
        kind: "note folder",
        name: currentFolder.title,
        detail: "Its notes move up one level. This cannot be undone.",
      }))
    ) {
      return;
    }
    await deleteNoteFolder(currentFolder.id);
    setView(ALL);
    await reload();
  }

  function pickView(next: string) {
    setView(next);
    setFolderMenuOpen(false);
    setAddingFolder(false);
  }

  const toolbarBtn = "notes-tool clickable";
  const mainNotes = groups.find((g) => g.isMain)?.notes ?? [];

  function renderNoteCard(entry: ScopedNote) {
    const n = entry.note;
    return (
      <li key={`${entry.workspaceId}:${n.id}`}>
        <button
          type="button"
          className={`notes-card clickable${draft?.id === n.id ? " notes-card-active" : ""}`}
          onClick={() => openNote(entry)}
        >
          <span className="notes-card-head">
            <strong className="notes-card-title">{n.title}</strong>
            {entry.folderName && <span className="god-ws-badge">{entry.folderName}</span>}
          </span>
          {n.body && (
            <span className="notes-card-preview">{stripMarkdown(n.body).slice(0, 160)}</span>
          )}
        </button>
      </li>
    );
  }

  return (
    <div className="notes-shell" data-mode={draft ? "edit" : "browse"}>
      <aside className="notes-folders" ref={foldersRef} aria-label="Folders">
        <button
          type="button"
          className="notes-folders-trigger clickable"
          aria-expanded={folderMenuOpen}
          aria-haspopup="menu"
          onClick={() => setFolderMenuOpen((o) => !o)}
        >
          <span className="notes-folders-label">
            {godMode ? "Filter: " : "Folders: "}
            <strong>{viewLabel}</strong>
          </span>
          <span className={`workspace-caret${folderMenuOpen ? " workspace-caret-open" : ""}`} aria-hidden="true" />
        </button>
        <div className="notes-folders-panel dropdown-anim sweep-on-mount" data-open={folderMenuOpen} role="menu">
          <div className="panel-head-row notes-folders-panel-head">
            <strong className="panel-head-title">{godMode ? "Workspaces & folders" : "Note folders"}</strong>
            <button
              type="button"
              className="modal-close-x clickable"
              aria-label="Close folders"
              onClick={() => setFolderMenuOpen(false)}
            >
              ×
            </button>
          </div>
          <ul className="notes-folder-list">
            <li>
              <button
                type="button"
                role="menuitemradio"
                aria-checked={view === ALL}
                className={`notes-folder-item clickable${view === ALL ? " notes-folder-active" : ""}`}
                onClick={() => pickView(ALL)}
              >
                {godMode ? "All workspaces" : "All notes"} <span className="item-meta">{scopedNotes.length}</span>
              </button>
            </li>
            {godMode &&
              groups.map((g) => (
                <li key={g.workspaceId}>
                  <button
                    type="button"
                    role="menuitemradio"
                    aria-checked={view === `${WS_PREFIX}${g.workspaceId}`}
                    className={`notes-folder-item clickable${
                      view === `${WS_PREFIX}${g.workspaceId}` ? " notes-folder-active" : ""
                    }`}
                    onClick={() => pickView(`${WS_PREFIX}${g.workspaceId}`)}
                  >
                    {g.workspaceName} <span className="item-meta">{g.notes.length}</span>
                  </button>
                </li>
              ))}
            {folders.map((f) => (
              <li key={f.id} style={{ paddingLeft: Math.min(folderDepth(folders, f), 4) * 12 }}>
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={view === f.id}
                  className={`notes-folder-item clickable${view === f.id ? " notes-folder-active" : ""}`}
                  onClick={() => pickView(f.id)}
                >
                  {f.title} <span className="item-meta">{mainNotes.filter((n) => n.folderId === f.id).length}</span>
                </button>
              </li>
            ))}
            {mainNotes.some((n) => !n.folderId) && folders.length > 0 && (
              <li>
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={view === UNFILED}
                  className={`notes-folder-item clickable${view === UNFILED ? " notes-folder-active" : ""}`}
                  onClick={() => pickView(UNFILED)}
                >
                  Unfiled <span className="item-meta">{mainNotes.filter((n) => !n.folderId).length}</span>
                </button>
              </li>
            )}
          </ul>
          {addingFolder ? (
            <form className="notes-folder-add" onSubmit={handleAddFolder}>
              <input
                ref={folderInputRef}
                autoFocus
                value={folderName}
                onChange={(e) => setFolderName(e.target.value)}
                placeholder={currentFolder ? `New folder in ${currentFolder.title}` : "New folder name"}
                aria-label="New folder name"
              />
              <button type="submit" className="btn-primary btn-small clickable" disabled={!folderName.trim()}>Add</button>
            </form>
          ) : (
            <div className="notes-folder-actions">
              <button type="button" className="btn-secondary btn-small clickable" onClick={() => setAddingFolder(true)}>Add</button>
              <button type="button" className="btn-secondary btn-small clickable tl-danger" disabled={!currentFolder} onClick={() => void handleDeleteFolder()}>Delete</button>
            </div>
          )}
          <div className="panel-foot-row notes-folders-panel-foot">
            <button type="button" className="btn-secondary btn-small clickable" onClick={() => setFolderMenuOpen(false)}>
              Close
            </button>
          </div>
        </div>
      </aside>

      <section className="notes-list-pane" aria-label="Notes">
        <header className="tl-pane-head">
          <h2>{viewLabel}</h2>
          <button type="button" className="btn-primary btn-small clickable" onClick={startNew}>Add note</button>
        </header>
        <input
          type="search"
          className="notes-search"
          placeholder="Search notes"
          aria-label="Search notes"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          {...spellInput}
        />
        {shown.length === 0 ? (
          <div className="tl-empty">
            <p>{searchQuery.trim() ? "No notes match your search." : `No notes in ${viewLabel}.`}</p>
            {!searchQuery.trim() && (
              <button type="button" className="btn-primary btn-small clickable" onClick={startNew}>Add your first note</button>
            )}
          </div>
        ) : godMode ? (
          <div className="god-ws-sections">
            {shownByWorkspace.map(({ group, items }) => (
              <section
                key={group.workspaceId}
                className="god-ws-group"
                aria-label={`Notes in ${group.workspaceName}`}
              >
                <header className="god-ws-head">
                  <strong className="god-ws-title">{group.workspaceName}</strong>
                  <span className="god-ws-count">{items.length}</span>
                  {!group.isMain && (
                    <button
                      type="button"
                      className="btn-secondary btn-small clickable"
                      onClick={() => void switchWorkspace(group.workspaceId)}
                    >
                      Open workspace
                    </button>
                  )}
                </header>
                <ul className="notes-cards">{items.map((entry) => renderNoteCard(entry))}</ul>
              </section>
            ))}
          </div>
        ) : (
          <ul className="notes-cards">{shown.map((entry) => renderNoteCard(entry))}</ul>
        )}
      </section>

      <section className="notes-editor-pane sweep-on-mount" key={draft ? `edit-${draft.id ?? "new"}` : "idle"} aria-label="Note editor">
        {!draft ? (
          <div className="tl-empty tl-empty-pane">
            <p>Select a note, or start writing a new one.</p>
            <button type="button" className="btn-primary btn-small clickable" onClick={startNew}>Open note editor</button>
          </div>
        ) : (
          <form
            className="notes-editor"
            onSubmit={(e) => {
              e.preventDefault();
              void saveNote();
            }}
          >
            <header className="tl-pane-head">
              <button type="button" className="btn-secondary btn-small clickable tl-back" onClick={() => void closeEditor()}>Back</button>
              <input
                className="notes-title-input"
                placeholder="Title"
                aria-label="Note title"
                value={draft.title}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                {...spellInput}
              />
              {godMode && draft.workspaceName && (
                <span className="god-ws-badge">{draft.workspaceName}</span>
              )}
              {godMode && draft.workspaceId && draft.workspaceId !== DEFAULT_WORKSPACE_ID && (
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  onClick={() => void switchWorkspace(draft.workspaceId!)}
                >
                  Open workspace
                </button>
              )}
              <button type="button" className="btn-secondary btn-small clickable" onClick={startNew}>
                New note
              </button>
            </header>

            <div className="notes-toolbar" role="toolbar" aria-label="Text formatting">
              <button type="button" className={toolbarBtn} onClick={() => { setNoteMode("edit"); wrap("**"); }} aria-label="Bold"><b>B</b></button>
              <button type="button" className={toolbarBtn} onClick={() => { setNoteMode("edit"); wrap("*"); }} aria-label="Italic"><i>I</i></button>
              <button type="button" className={toolbarBtn} onClick={() => { setNoteMode("edit"); line("heading"); }}>Heading</button>
              <button type="button" className={toolbarBtn} onClick={() => { setNoteMode("edit"); line("bullet"); }}>Bullets</button>
              <button type="button" className={toolbarBtn} onClick={() => { setNoteMode("edit"); line("numbered"); }}>Numbered</button>
              <button type="button" className={toolbarBtn} onClick={() => { setNoteMode("edit"); line("checklist"); }}>Checklist</button>
              <button type="button" className={toolbarBtn} onClick={() => { setNoteMode("edit"); line("quote"); }}>Quote</button>
              <button
                type="button"
                className={toolbarBtn}
                aria-label="Insert link"
                onClick={() => {
                  const el = bodyRef.current;
                  const start = noteMode === "edit" && el ? (el.selectionStart ?? draft.body.length) : draft.body.length;
                  const end = noteMode === "edit" && el ? (el.selectionEnd ?? start) : start;
                  setLinkSelection({
                    start,
                    end,
                    selectedText: draft.body.slice(start, end),
                  });
                  setLinkPickerOpen(true);
                }}
              >
                Link
              </button>
              <div className="notes-mode-switch" role="tablist" aria-label="Note view mode">
                <button
                  type="button"
                  role="tab"
                  aria-selected={noteMode === "edit"}
                  className={`notes-tool clickable${noteMode === "edit" ? " chip-active" : ""}`}
                  onClick={() => setNoteMode("edit")}
                >
                  Edit
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={noteMode === "preview"}
                  className={`notes-tool clickable${noteMode === "preview" ? " chip-active" : ""}`}
                  onClick={() => setNoteMode("preview")}
                >
                  Preview
                </button>
              </div>
              <button
                type="button"
                className={`btn-secondary btn-small clickable${spellCheckEnabled ? " chip-active" : ""}`}
                aria-pressed={spellCheckEnabled}
                onClick={() => toggleSpellCheck()}
                data-tip="Toggle inline browser spellcheck across inputs"
              >
                Spellcheck: {spellCheckEnabled ? "On" : "Off"}
              </button>
              <ProofreadTrigger value={draft.body} onApply={(next) => setDraft((d) => (d ? { ...d, body: next } : d))} />
            </div>

            {noteMode === "preview" ? (
              <NoteMarkdownPreview
                body={draft.body}
                refIndex={refIndex}
                onOpenTarget={(target) => {
                  void resolveExplicitTargetOnDemand(target).then((resolved) => {
                    if (resolved.missingItemLabel) {
                      showToast("Opening parent section — the referenced item was moved or removed.", "info");
                    }
                    return navigateToReference(resolved, navigate);
                  });
                }}
              />
            ) : (
              <textarea
                ref={bodyRef}
                className="notes-body-input"
                placeholder="Write your note"
                aria-label="Note text"
                value={draft.body}
                onFocus={(e) =>
                  publishComposeTarget(e.currentTarget, "Note", {
                    onSave: () => saveNoteRef.current(),
                    onAddLink: () => openNoteLinkPickerRef.current(),
                  })
                }
                onChange={(e) => setDraft({ ...draft, body: e.target.value })}
                {...spellInput}
              />
            )}

            {error && <p className="form-error">{error}</p>}

            <div className="notes-editor-actions">
              <button type="button" className="btn-secondary btn-small clickable" onClick={() => void copyToClipboard(draft.body || draft.title)}>Copy</button>
              <ReadAloudButton text={() => `${draft.title}. ${stripMarkdown(draft.body)}`} label="Read" />
              {draft.id && (
                <MoveToWorkspaceButton
                  kind="note"
                  id={draft.id}
                  itemLabel={draft.title || clipTitle(draft.body)}
                  sourceWorkspaceId={draft.workspaceId ?? getActiveWorkspaceId()}
                  onMoved={async (targetWsId) => {
                    await reload();
                    if (godMode) {
                      setDraft((cur) =>
                        cur ? { ...cur, workspaceId: targetWsId, folderId: null } : null
                      );
                    } else {
                      startNew();
                    }
                  }}
                />
              )}
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                disabled={!draft.title.trim() && !draft.body.trim()}
                onClick={openExportModal}
              >
                Export
              </button>
              <button type="button" className="btn-secondary btn-small clickable tl-danger" onClick={() => void removeNote()}>
                {draft.id ? "Delete" : "Clear"}
              </button>
              <button type="submit" className="btn-primary clickable notes-save" disabled={saving || (!dirty && !!draft.id)}>
                {saving ? "Saving…" : !draft.id ? "Save note" : dirty ? "Save changes" : "Saved"}
              </button>
            </div>

            <ResourceLinkPickerModal
              open={linkPickerOpen}
              initialLabel={linkSelection.selectedText}
              onClose={() => setLinkPickerOpen(false)}
              onInsert={(tokenText) => {
                if (!draft) return;
                const { start, end } = linkSelection;
                const before = draft.body.slice(0, start);
                const after = draft.body.slice(end);
                const padBefore = before && !/[\s(\n]$/.test(before) ? " " : "";
                const padAfter = after && !/^[\s.,;:!?\n)]/.test(after) ? " " : "";
                const insertion = `${padBefore}${tokenText}${padAfter}`;
                const nextBody = `${before}${insertion}${after}`;
                const nextCaret = before.length + insertion.length;
                pendingSelection.current = { start: nextCaret, end: nextCaret };
                setNoteMode("edit");
                setDraft((cur) => (cur ? { ...cur, body: nextBody } : cur));
                setLinkPickerOpen(false);
              }}
            />
          </form>
        )}
      </section>

      {exportOpen && draft && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Export note"
          onClick={() => !exportBusy && setExportOpen(false)}
        >
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <header className="modal-header">
              <span>Export note</span>
              <button
                type="button"
                className="modal-close-x clickable"
                aria-label="Close export note"
                disabled={exportBusy}
                onClick={() => setExportOpen(false)}
              >
                ×
              </button>
            </header>
            <form className="modal-body" style={{ display: "flex", flexDirection: "column", gap: 14 }} onSubmit={(e) => void handleConfirmExport(e)}>
              <div>
                <label htmlFor="note-export-filename" style={{ display: "block", fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
                  File name
                </label>
                <input
                  id="note-export-filename"
                  type="text"
                  aria-label="Export filename"
                  value={exportFilename}
                  onChange={(e) => setExportFilename(e.target.value)}
                  placeholder="untitled-note"
                  style={{ width: "100%" }}
                  {...spellInput}
                />
                <p style={{ margin: "4px 0 0", fontSize: 12, color: "var(--color-text-muted)" }}>
                  Saves as <code>{sanitizeExportFilename(exportFilename || draft.title || clipTitle(draft.body), exportFormat)}</code>
                </p>
              </div>

              <div>
                <span style={{ display: "block", fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
                  File type
                </span>
                <div role="radiogroup" aria-label="Export file format" style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  {NOTE_EXPORT_FORMATS.map((fmt) => {
                    const active = exportFormat === fmt.id;
                    return (
                      <button
                        key={fmt.id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        className={`chip clickable${active ? " chip-active" : ""}`}
                        onClick={() => {
                          setExportFormat(fmt.id);
                          setExportDriveResult(null);
                          setExportError(null);
                        }}
                      >
                        {fmt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <span style={{ display: "block", fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
                  Destination
                </span>
                <div role="radiogroup" aria-label="Export destination" style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={exportDestination === "download"}
                    className={`chip clickable${exportDestination === "download" ? " chip-active" : ""}`}
                    onClick={() => {
                      setExportDestination("download");
                      setExportError(null);
                    }}
                  >
                    Download to device
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={exportDestination === "drive"}
                    className={`chip clickable${exportDestination === "drive" ? " chip-active" : ""}`}
                    onClick={() => {
                      setExportDestination("drive");
                      setExportError(null);
                    }}
                  >
                    Google Drive (panga/exports)
                  </button>
                </div>
                {exportDestination === "drive" && (
                  <p style={{ margin: "6px 0 0", fontSize: 12, color: "var(--color-text-muted)" }}>
                    {driveAuth?.hasAccessToken
                      ? `Connected${driveAuth.user?.email ? ` as ${driveAuth.user.email}` : ""}. File uploads straight to your Drive folder.`
                      : "You will be prompted to connect Google Drive when saving."}
                  </p>
                )}
              </div>

              {exportError && <p className="form-error" style={{ margin: 0 }}>{exportError}</p>}

              {exportDriveResult && (
                <div
                  style={{
                    padding: "10px 12px",
                    borderRadius: 10,
                    border: "1px solid var(--color-border)",
                    background: "var(--color-bg-subtle, rgba(127,127,127,0.08))",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    flexWrap: "wrap",
                  }}
                >
                  <span style={{ fontSize: 13 }}>
                    Uploaded to <code>{exportDriveResult.driveRoute}</code>
                  </span>
                  <button
                    type="button"
                    className="btn-secondary btn-small clickable"
                    onClick={() => {
                      void copyToClipboard(exportDriveResult.driveUrl).then((ok) => {
                        if (ok) showToast("Drive link copied.", "success");
                      });
                    }}
                  >
                    Copy Drive link
                  </button>
                </div>
              )}

              <div className="panel-foot-row">
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  disabled={exportBusy}
                  onClick={() => setExportOpen(false)}
                >
                  Close
                </button>
                <button
                  type="submit"
                  className="btn-primary btn-small clickable"
                  disabled={exportBusy}
                >
                  {exportBusy
                    ? exportDestination === "drive"
                      ? "Uploading…"
                      : "Preparing…"
                    : exportDestination === "drive"
                      ? driveAuth?.hasAccessToken
                        ? "Save to Google Drive"
                        : "Connect Drive & save"
                      : "Download file"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

function renderInlineFormatted(
  text: string,
  refIndex: ReferenceIndex | null,
  onOpenTarget: (target: import("../../data/referenceRoutes").ReferenceRouteTarget) => void
) {
  const segments = extractExplicitHypertextSegments(text, refIndex);
  return segments.map((seg, sIdx) => {
    if (seg.kind === "ref") {
      return (
        <button
          key={`r-${sIdx}`}
          type="button"
          className="ref-inline-link clickable"
          title={
            seg.target.workspaceName
              ? `Open in ${seg.target.workspaceName}`
              : `Open ${seg.target.targetTab ?? "resource"}`
          }
          onClick={() => onOpenTarget(seg.target)}
        >
          {seg.label}
        </button>
      );
    }
    if (seg.kind === "url") {
      return (
        <a
          key={`u-${sIdx}`}
          href={seg.url}
          target="_blank"
          rel="noreferrer noopener"
          className="ref-inline-link clickable"
        >
          {seg.label}
        </a>
      );
    }
    // Lightweight inline **bold**, *italic*, `code` inside plain text runs
    const inlineParts = seg.text.split(/(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g);
    return (
      <Fragment key={`t-${sIdx}`}>
        {inlineParts.map((part, pIdx) => {
          if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
            return <strong key={pIdx}>{part.slice(2, -2)}</strong>;
          }
          if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
            return <em key={pIdx}>{part.slice(1, -1)}</em>;
          }
          if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
            return <code key={pIdx}>{part.slice(1, -1)}</code>;
          }
          return <Fragment key={pIdx}>{part}</Fragment>;
        })}
      </Fragment>
    );
  });
}

function NoteMarkdownPreview({
  body,
  refIndex,
  onOpenTarget,
}: {
  body: string;
  refIndex: ReferenceIndex | null;
  onOpenTarget: (target: import("../../data/referenceRoutes").ReferenceRouteTarget) => void;
}) {
  if (!body.trim()) {
    return (
      <div className="notes-preview-pane" aria-label="Note preview">
        <p className="tl-empty">Nothing written yet.</p>
      </div>
    );
  }
  const lines = body.split("\n");
  return (
    <div className="notes-preview-pane" aria-label="Note preview">
      {lines.map((line, i) => {
        if (!line.trim()) {
          return <div key={i} className="notes-preview-spacer" />;
        }
        const hMatch = /^(#{1,3})\s+(.*)$/.exec(line);
        if (hMatch) {
          const level = hMatch[1].length;
          const Tag = level === 1 ? "h3" : level === 2 ? "h4" : "h5";
          return (
            <Tag key={i} className="notes-preview-heading">
              {renderInlineFormatted(hMatch[2], refIndex, onOpenTarget)}
            </Tag>
          );
        }
        if (line.startsWith("> ")) {
          return (
            <blockquote key={i} className="notes-preview-quote">
              {renderInlineFormatted(line.slice(2), refIndex, onOpenTarget)}
            </blockquote>
          );
        }
        const checkMatch = /^- \[([ xX])\]\s+(.*)$/.exec(line);
        if (checkMatch) {
          const checked = checkMatch[1].toLowerCase() === "x";
          return (
            <div key={i} className="notes-preview-list-line">
              <span aria-hidden="true">{checked ? "☑" : "☐"}</span>{" "}
              <span style={checked ? { textDecoration: "line-through", opacity: 0.7 } : undefined}>
                {renderInlineFormatted(checkMatch[2], refIndex, onOpenTarget)}
              </span>
            </div>
          );
        }
        const bulletMatch = /^[-*]\s+(.*)$/.exec(line);
        if (bulletMatch) {
          return (
            <div key={i} className="notes-preview-list-line">
              <span aria-hidden="true">•</span>{" "}
              {renderInlineFormatted(bulletMatch[1], refIndex, onOpenTarget)}
            </div>
          );
        }
        const numMatch = /^(\d+\.)\s+(.*)$/.exec(line);
        if (numMatch) {
          return (
            <div key={i} className="notes-preview-list-line">
              <span>{numMatch[1]}</span>{" "}
              {renderInlineFormatted(numMatch[2], refIndex, onOpenTarget)}
            </div>
          );
        }
        return (
          <p key={i} className="notes-preview-para">
            {renderInlineFormatted(line, refIndex, onOpenTarget)}
          </p>
        );
      })}
    </div>
  );
}
