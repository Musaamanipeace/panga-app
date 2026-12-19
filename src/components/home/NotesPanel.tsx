import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useInRouterContext, useNavigate } from "react-router-dom";
import {
  collectGlobalWorkspaceSnapshot,
  createNoteFolderInWorkspace,
  deleteNoteInWorkspace,
  isGodWorkspaceMode,
  updateNoteFolderInWorkspace,
  updateNoteInWorkspace,
} from "../../data/globalWorkspace";
import {
  extractExplicitHypertextSegments,
  loadReferenceIndex,
  navigateToReference,
  resolveExplicitTargetOnDemand,
  type ReferenceIndex,
} from "../../data/referenceRoutes";
import { createNote, listAllNotes, type Note } from "../../data/notes";
import {
  createNoteFolder,
  deleteNoteFolder,
  listNoteFolders,
  updateNoteFolder,
  type NoteFolder,
} from "../../data/noteFolders";
import { MoveNewFolderForm, collectDescendantFolderIds } from "./MoveNewFolderForm";
import { db } from "../../data/db";
import { switchWorkspace } from "../../data/workspaces";
import { DEFAULT_WORKSPACE_ID, getActiveWorkspaceId } from "../../data/workspaceState";
import { getSessionUserId } from "../../auth/sessionUserId";
import { confirmAction, copyToClipboard, showToast } from "../ui";
import { withHistory } from "../../data/history";
import {
  MoveMultipleWorkspacesModal,
  MoveWorkspaceModal,
  canMoveAcrossWorkspaces,
} from "../MoveToWorkspaceButton";
import ReadAloudButton from "../ReadAloudButton";
import ResourceLinkPickerModal from "../ResourceLinkPickerModal";
import { ProofreadTrigger } from "../ProofreadTrigger";
import { focusComposerSync, publishComposeTarget } from "../orb/orbCompose";
import { registerOpenEditor } from "../../sync/openEditorHold";
import { matchesRemoteApplied, PANGA_REMOTE_APPLIED_EVENT } from "../../sync/remoteEvents";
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
import { uploadExportedNoteToDrive, type UploadedDriveExport } from "../../sync/googleDriveExport";
import {
  BottomNavBar,
  AddChoicePanel,
  BottomPanel,
  BulkActionBar,
  IconFolder,
  IconNotes,
  SectionShell,
  SkeletonCard,
  useMultiSelect,
  type BulkActionItem,
  type SkeletonMenuItem,
} from "../skeleton";
import {
  buildRefToken,
  descriptorForHomeTabRoute,
  extractTargetToClipboard,
  useRouteReference,
} from "../../data/routeLinkExtractor";
import { compareByDateTimeDesc, formatDateTime, getResourceTimestamp } from "../../utils/formatDateTime";
import { openResourceQuickTask, suggestTaskTitleFromText } from "../../data/resourceQuickTask";

const UNFILED = "__unfiled__";
const NOTES_STATE_PREFIX = "panga_notes_editor_state";
const NOTES_DB_DRAFT_ID = "notes_active_draft";

interface Draft {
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

function draftHasMeaningfulContent(d: Draft | null | undefined): boolean {
  if (!d) return false;
  if (d.title !== d.baseTitle || d.body !== d.baseBody) return true;
  return Boolean(d.id && (d.title.trim() || d.body.trim()));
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
    const view = typeof parsed.view === "string" && parsed.view ? parsed.view : "notes";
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
  initialView,
  initialBrowse,
}: {
  initialFolderId?: string | null;
  initialNoteId?: string | null;
  initialView?: string | null;
  initialBrowse?: boolean;
}) {
  const navigate = useSafeNavigate();
  const initialSaved = useMemo(() => readLocalNotesState(), []);
  const [folders, setFolders] = useState<NoteFolder[]>([]);
  const [groups, setGroups] = useState<WorkspaceNoteGroup[]>([]);
  const [godMode, setGodMode] = useState(false);

  const [tab, setTab] = useState<"notes" | "folders">(() =>
    initialView === "folders" || initialFolderId ? "folders" : "notes"
  );
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(() =>
    initialFolderId || null
  );

  // Open straight into editor ONLY when an unsaved draft exists (or a specific note was requested).
  const [draft, setDraft] = useState<Draft | null>(() => {
    if (initialBrowse && !initialNoteId) {
      return draftHasMeaningfulContent(initialSaved?.draft) &&
        initialSaved!.draft!.title !== initialSaved!.draft!.baseTitle ||
        (initialSaved?.draft && initialSaved.draft.body !== initialSaved.draft.baseBody)
        ? initialSaved!.draft
        : null;
    }
    if (initialSaved?.draft && draftHasMeaningfulContent(initialSaved.draft)) {
      return initialSaved.draft;
    }
    return null;
  });

  const [noteMode, setNoteMode] = useState<"edit" | "preview">("edit");
  const [refIndex, setRefIndex] = useState<ReferenceIndex | null>(null);
  const [linkPickerOpen, setLinkPickerOpen] = useState(false);
  const [linkSelection, setLinkSelection] = useState<{
    start: number;
    end: number;
    selectedText: string;
  }>({ start: 0, end: 0, selectedText: "" });
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [addChoiceOpen, setAddChoiceOpen] = useState(false);
  const [folderName, setFolderName] = useState("");
  const [renameFolderTarget, setRenameFolderTarget] = useState<NoteFolder | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [moveTarget, setMoveTarget] = useState<{ note: Note; workspaceId: string } | null>(null);
  const [moveFolderTarget, setMoveFolderTarget] = useState<{
    folder: NoteFolder;
    workspaceId: string;
  } | null>(null);
  const [moveWsOpen, setMoveWsOpen] = useState(false);

  const [exportOpen, setExportOpen] = useState(false);
  const [exportSource, setExportSource] = useState<{ title: string; body: string } | null>(null);
  const [exportFormat, setExportFormat] = useState<NoteExportFormat>("md");
  const [exportDestination, setExportDestination] = useState<"download" | "drive">("download");
  const [exportFilename, setExportFilename] = useState("");
  const [exportBusy, setExportBusy] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportDriveResult, setExportDriveResult] = useState<UploadedDriveExport | null>(null);
  const [driveAuth, setDriveAuth] = useState<GoogleAuthState | null>(null);

  const {
    selectMode,
    selectedKeys,
    enterSelectMode,
    exitSelectMode,
    toggleKey,
    selectAllKeys,
    clearSelection,
    isSelected,
  } = useMultiSelect();
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkMoveOpen, setBulkMoveOpen] = useState(false);
  const [bulkMoveWsOpen, setBulkMoveWsOpen] = useState(false);

  useEffect(() => {
    exitSelectMode();
  }, [tab, selectedFolderId, draft, exitSelectMode]);

  const { enabled: spellCheckEnabled, toggle: toggleSpellCheck } = useSpellCheckEnabled();
  const spellInput = spellCheckInputProps(spellCheckEnabled);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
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
      setGodMode(true);
      setGroups(wsGroups);
      setFolders(mainGroup?.folders ?? []);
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
  }, []);

  useEffect(() => {
    if (!draft?.id) return;
    return registerOpenEditor({
      scope: "workspace",
      workspaceId: draft.workspaceId ?? getActiveWorkspaceId(),
      store: "notes",
      id: draft.id,
    });
  }, [draft?.id, draft?.workspaceId]);

  useEffect(() => {
    void reload();
    const onUpdate = () => void reload();
    const onRemoteApplied = (ev: Event) => {
      if (matchesRemoteApplied(ev, { stores: ["notes", "noteFolders"] })) {
        void reload();
      }
    };
    window.addEventListener("panga-data-updated", onUpdate);
    window.addEventListener(PANGA_REMOTE_APPLIED_EVENT, onRemoteApplied);
    window.addEventListener("panga-workspace-switched", onUpdate);
    window.addEventListener("panga-workspaces-updated", onUpdate);
    return () => {
      window.removeEventListener("panga-data-updated", onUpdate);
      window.removeEventListener(PANGA_REMOTE_APPLIED_EVENT, onRemoteApplied);
      window.removeEventListener("panga-workspace-switched", onUpdate);
      window.removeEventListener("panga-workspaces-updated", onUpdate);
    };
  }, [reload]);

  useEffect(() => {
    if (hydratedFromDb.current || initialNoteId || initialBrowse) return;
    hydratedFromDb.current = true;
    if (initialSaved?.draft && draftHasMeaningfulContent(initialSaved.draft)) return;
    void (async () => {
      try {
        if (!db.isOpen()) await db.open();
        const row = await db.drafts.get(NOTES_DB_DRAFT_ID);
        if (!row?.content) return;
        const parsed = JSON.parse(row.content) as Partial<PersistedNotesState>;
        if (parsed.draft && draftHasMeaningfulContent(parsed.draft)) {
          setDraft(parsed.draft);
        }
      } catch {
        /* ignore malformed db draft */
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const currentPersistedView = selectedFolderId ?? tab;
  const latestNotesStateRef = useRef<PersistedNotesState>({
    view: currentPersistedView,
    draft,
  });
  latestNotesStateRef.current = { view: currentPersistedView, draft };

  useEffect(() => {
    const state: PersistedNotesState = { view: currentPersistedView, draft };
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
    return () => window.clearTimeout(timer);
  }, [currentPersistedView, draft]);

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
    return out.sort((a, b) => compareByDateTimeDesc(a.note, b.note));
  }, [groups]);

  useEffect(() => {
    if (initialView === "folders") {
      setDraft(null);
      setTab("folders");
    }
  }, [initialView]);

  useEffect(() => {
    if (initialNoteId) {
      const item = scopedNotes.find((x) => x.note.id === initialNoteId);
      if (item) {
        openNote(item);
        return;
      }
    }
    if (initialFolderId && folders.some((f) => f.id === initialFolderId)) {
      setTab("folders");
      setSelectedFolderId(initialFolderId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialFolderId, initialNoteId, folders, scopedNotes]);

  useEffect(() => {
    if (pendingSelection.current && bodyRef.current) {
      const { start, end } = pendingSelection.current;
      bodyRef.current.focus();
      bodyRef.current.setSelectionRange(start, end);
      pendingSelection.current = null;
    }
  }, [draft?.body]);

  const dirty = !!draft && (draft.title !== draft.baseTitle || draft.body !== draft.baseBody);
  const currentFolder = folders.find((f) => f.id === selectedFolderId) ?? null;
  const q = searchQuery.trim().toLowerCase();

  function matchesNote(entry: ScopedNote): boolean {
    if (!q) return true;
    const { note, workspaceName, folderName } = entry;
    return (
      note.title.toLowerCase().includes(q) ||
      note.body.toLowerCase().includes(q) ||
      workspaceName.toLowerCase().includes(q) ||
      (folderName ?? "").toLowerCase().includes(q) ||
      note.tags.some((tag) => tag.toLowerCase().includes(q))
    );
  }

  const allTabNotes = useMemo(() => scopedNotes.filter(matchesNote), [scopedNotes, q]);
  const mainNotes = useMemo(() => groups.find((g) => g.isMain)?.notes ?? [], [groups]);
  const folderBranchNotes = useMemo(() => {
    if (!selectedFolderId) return [];
    if (selectedFolderId === UNFILED) {
      return scopedNotes.filter((e) => (!godMode || e.isMain) && !e.note.folderId).filter(matchesNote);
    }
    return scopedNotes.filter((e) => e.isMain && e.note.folderId === selectedFolderId).filter(matchesNote);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopedNotes, selectedFolderId, godMode, q]);

  const visibleFoldersInBranch = useMemo(() => {
    const parentId = currentFolder?.id ?? null;
    const list = folders
      .filter((f) => (f.parentFolderId ?? null) === parentId)
      .slice()
      .sort((a, b) => compareByDateTimeDesc(a, b) || a.title.localeCompare(b.title));
    if (!q) return list;
    return list.filter((f) => f.title.toLowerCase().includes(q));
  }, [folders, currentFolder, q]);

  const activeWsId = getActiveWorkspaceId();

  const { visibleSelectKeys, visibleNoteMap, visibleFolderMap } = useMemo(() => {
    const keys: string[] = [];
    const noteMap = new Map<string, ScopedNote>();
    const folderMap = new Map<string, { workspaceId: string; folder: NoteFolder }>();
    if (draft) {
      return { visibleSelectKeys: keys, visibleNoteMap: noteMap, visibleFolderMap: folderMap };
    }
    if (tab === "notes") {
      for (const entry of allTabNotes) {
        const key = `note::${entry.workspaceId}::${entry.note.id}`;
        keys.push(key);
        noteMap.set(key, entry);
      }
    } else if (selectedFolderId) {
      for (const f of visibleFoldersInBranch) {
        const key = `folder::${activeWsId}::${f.id}`;
        keys.push(key);
        folderMap.set(key, { workspaceId: activeWsId, folder: f });
      }
      for (const entry of folderBranchNotes) {
        const key = `note::${entry.workspaceId}::${entry.note.id}`;
        keys.push(key);
        noteMap.set(key, entry);
      }
    } else {
      for (const f of visibleFoldersInBranch) {
        const key = `folder::${activeWsId}::${f.id}`;
        keys.push(key);
        folderMap.set(key, { workspaceId: activeWsId, folder: f });
      }
    }
    return {
      visibleSelectKeys: keys,
      visibleNoteMap: noteMap,
      visibleFolderMap: folderMap,
    };
  }, [activeWsId, allTabNotes, draft, folderBranchNotes, selectedFolderId, tab, visibleFoldersInBranch]);

  const selectedNoteRows = useMemo(() => {
    const out: ScopedNote[] = [];
    for (const key of selectedKeys) {
      const hit = visibleNoteMap.get(key);
      if (hit) out.push(hit);
    }
    return out;
  }, [selectedKeys, visibleNoteMap]);

  const selectedFolderRows = useMemo(() => {
    const out: Array<{ workspaceId: string; folder: NoteFolder }> = [];
    for (const key of selectedKeys) {
      const hit = visibleFolderMap.get(key);
      if (hit) out.push(hit);
    }
    return out;
  }, [selectedKeys, visibleFolderMap]);

  const activeSelectedCount = selectedNoteRows.length + selectedFolderRows.length;
  const allVisibleSelected =
    visibleSelectKeys.length > 0 && visibleSelectKeys.every((k) => selectedKeys.has(k));

  const notesRouteDescriptor = draft?.id
    ? {
        token: buildRefToken("note", draft.id, draft.title || "Untitled note"),
        label: draft.title || "Untitled note",
        route: `/home?tab=Notes&note=${encodeURIComponent(draft.id)}`,
      }
    : tab === "folders" && currentFolder
      ? {
          token: buildRefToken("folder", currentFolder.id, currentFolder.title),
          label: currentFolder.title,
          route: `/home?tab=Notes&folder=${encodeURIComponent(currentFolder.id)}`,
        }
      : tab === "folders"
        ? descriptorForHomeTabRoute("NotesFolders")
        : descriptorForHomeTabRoute("Notes");
  useRouteReference("home:notes", notesRouteDescriptor, 2);

  function openNote(entry: ScopedNote) {
    setError(null);
    setNoteMode("edit");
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
      tab === "folders" && selectedFolderId && selectedFolderId !== UNFILED
        ? selectedFolderId
        : null;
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

  async function removeNoteFromDraft() {
    if (!draft?.id) {
      setDraft(emptyDraft(draft?.folderId ?? null));
      return;
    }
    const wsId = draft.workspaceId ?? getActiveWorkspaceId();
    const noteId = draft.id;
    const noteTitle = draft.title.trim();
    await withHistory(noteTitle ? `delete note "${noteTitle}"` : "delete note", async () => {
      await deleteNoteInWorkspace(wsId, noteId);
    });
    setDraft(null);
    await reload();
  }

  function openExportFor(source: { title: string; body: string }) {
    if (!source.title.trim() && !source.body.trim()) {
      showToast("Write or open a note first to export it.", "info");
      return;
    }
    setExportSource(source);
    setExportFilename(source.title.trim() || clipTitle(source.body));
    setExportError(null);
    setExportDriveResult(null);
    setExportOpen(true);
  }

  async function handleConfirmExport(e?: React.FormEvent) {
    e?.preventDefault();
    if (!exportSource) return;
    setExportBusy(true);
    setExportError(null);
    setExportDriveResult(null);
    try {
      const exported = await exportNoteToBlob({
        title: exportSource.title,
        body: exportSource.body,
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
    setLinkSelection({ start, end, selectedText: draft.body.slice(start, end) });
    setLinkPickerOpen(true);
  });
  openNoteLinkPickerRef.current = () => {
    if (!draft) return;
    const el = bodyRef.current;
    const start = el?.selectionStart ?? draft.body.length;
    const end = el?.selectionEnd ?? start;
    setLinkSelection({ start, end, selectedText: draft.body.slice(start, end) });
    setLinkPickerOpen(true);
  };

  const contextActionRef = useRef<(action: string) => void>(() => {});
  contextActionRef.current = (action: string) => {
    if (action === "add_note" || action === "new_note") {
      startNew();
      window.setTimeout(() => {
        focusComposerSync(bodyRef.current, { caretToEnd: true, label: "Note" });
      }, 10);
      return;
    }
    if (action === "add_folder") {
      setDraft(null);
      setTab("folders");
      setNewFolderOpen(true);
      window.setTimeout(() => {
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
      void removeNoteFromDraft();
      return;
    }
    if (action === "read_aloud") {
      const btn = document.querySelector<HTMLButtonElement>(
        '.notes-editor-actions button[title="Read aloud"], .notes-editor-actions button[title*="reading"]'
      );
      if (btn) btn.click();
      else showToast("Open a note first to read it aloud.", "info");
      return;
    }
    if (action === "proofread") {
      if (!draft?.body.trim()) {
        showToast("Write something in the note first to proofread.", "info");
        return;
      }
      document
        .querySelector<HTMLButtonElement>('.notes-toolbar button[data-tip*="grammar"]')
        ?.click();
      return;
    }
    if (action === "export_note") {
      if (draft) {
        openExportFor({ title: draft.title, body: draft.body });
      } else {
        showToast("Open a note first to export it.", "info");
      }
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

  function openNewFolderForm() {
    setRenameFolderTarget(null);
    setFolderName("");
    setNewFolderOpen(true);
  }

  function openRenameFolderForm(folder: NoteFolder) {
    setRenameFolderTarget(folder);
    setFolderName(folder.title);
    setNewFolderOpen(true);
  }

  async function handleSaveFolder(e: React.FormEvent) {
    e.preventDefault();
    const title = folderName.trim();
    if (!title) return;
    try {
      if (renameFolderTarget) {
        await updateNoteFolder(renameFolderTarget.id, { title });
        setFolderName("");
        setRenameFolderTarget(null);
        setNewFolderOpen(false);
        await reload();
        return;
      }
      const parent = currentFolder?.id ?? null;
      const created = await createNoteFolder({ title, parentFolderId: parent });
      setFolderName("");
      setRenameFolderTarget(null);
      setNewFolderOpen(false);
      await reload();
      if (created?.id) {
        setTab("folders");
        setSelectedFolderId(created.id);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not save folder.", "error");
    }
  }

  async function handleDeleteFolder(folder: NoteFolder) {
    await withHistory(`delete note folder "${folder.title}"`, async () => {
      await deleteNoteFolder(folder.id);
    });
    if (selectedFolderId === folder.id) {
      setSelectedFolderId(folder.parentFolderId ?? null);
    }
    await reload();
  }

  function noteFolderMenuItems(f: NoteFolder): SkeletonMenuItem[] {
    const folderKey = `folder::${activeWsId}::${f.id}`;
    return [
      { id: "open", label: "Open", onSelect: () => setSelectedFolderId(f.id) },
      {
        id: "extract-link",
        label: "Extract link to clipboard",
        onSelect: () =>
          void extractTargetToClipboard(buildRefToken("folder", f.id, f.title), f.title),
      },
      {
        id: "rename",
        label: "Rename",
        onSelect: () => openRenameFolderForm(f),
      },
      {
        id: "move",
        label: "Move",
        onSelect: () => setMoveFolderTarget({ folder: f, workspaceId: activeWsId }),
      },
      {
        id: "select",
        label: "Select multiple",
        onSelect: () => enterSelectMode(folderKey),
      },
      {
        id: "delete",
        label: "Delete",
        danger: true,
        onSelect: () => void handleDeleteFolder(f),
      },
      { id: "cancel", label: "Cancel", onSelect: () => {} },
    ];
  }

  async function handleBulkDelete() {
    if (activeSelectedCount === 0 || bulkBusy) return;
    const count = activeSelectedCount;

    setBulkBusy(true);
    try {
      await withHistory(`delete ${count} item${count === 1 ? "" : "s"}`, async () => {
        for (const entry of selectedNoteRows) {
          await deleteNoteInWorkspace(entry.workspaceId, entry.note.id);
        }
        for (const row of selectedFolderRows) {
          await deleteNoteFolder(row.folder.id);
          if (selectedFolderId === row.folder.id) {
            setSelectedFolderId(row.folder.parentFolderId ?? null);
          }
        }
      });
      exitSelectMode();
      await reload();
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleBulkMoveNotesToFolder(
    workspaceId: string,
    folderId: string | null,
    targetTitle?: string
  ) {
    const movableNotes = selectedNoteRows.filter(
      (r) => r.workspaceId === workspaceId && (r.note.folderId ?? null) !== folderId
    );
    const movableFolders = selectedFolderRows.filter(
      (r) =>
        r.workspaceId === workspaceId &&
        r.folder.id !== folderId &&
        (r.folder.parentFolderId ?? null) !== folderId
    );
    const totalMovable = movableNotes.length + movableFolders.length;
    if (totalMovable === 0 || bulkBusy) {
      setBulkMoveOpen(false);
      return;
    }
    setBulkBusy(true);
    try {
      for (const entry of movableNotes) {
        await updateNoteInWorkspace(entry.workspaceId, entry.note.id, { folderId });
      }
      for (const entry of movableFolders) {
        await updateNoteFolderInWorkspace(entry.workspaceId, entry.folder.id, {
          parentFolderId: folderId,
        });
      }
      setBulkMoveOpen(false);
      exitSelectMode();
      await reload();
      showToast(
        targetTitle
          ? `Moved ${totalMovable} item${totalMovable === 1 ? "" : "s"} to ${targetTitle}.`
          : `Moved ${totalMovable} item${totalMovable === 1 ? "" : "s"}.`,
        "success"
      );
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleBulkCopy() {
    if (activeSelectedCount === 0) return;
    const chunks = [
      ...selectedFolderRows.map((r) => r.folder.title),
      ...selectedNoteRows.map((entry) =>
        entry.note.body.trim()
          ? entry.note.title
            ? `# ${entry.note.title}\n\n${entry.note.body}`
            : entry.note.body
          : entry.note.title
      ),
    ];
    await copyToClipboard(chunks.join("\n\n---\n\n"));
  }

  function noteDotsMenu(entry: ScopedNote): SkeletonMenuItem[] {
    const n = entry.note;
    const noteKey = `note::${entry.workspaceId}::${n.id}`;
    return [
      {
        id: "quick-task",
        label: "Quick task",
        onSelect: () => {
          const cleanBody = stripMarkdown(n.body).trim();
          const suggestedTitle =
            n.title.trim() || suggestTaskTitleFromText(cleanBody, "Untitled note");
          const refToken = buildRefToken("note", n.id, n.title || "Untitled note");
          const excerpt = cleanBody.slice(0, 400);
          openResourceQuickTask({
            title: suggestedTitle,
            notes: excerpt ? `${excerpt}\n\n${refToken}` : refToken,
            workspaceId: entry.workspaceId,
            sourceKind: "note",
          });
        },
      },
      {
        id: "copy",
        label: "Copy",
        onSelect: () => void copyToClipboard(n.body || n.title),
      },
      {
        id: "extract-link",
        label: "Extract link to clipboard",
        onSelect: () =>
          void extractTargetToClipboard(
            buildRefToken("note", n.id, n.title || "Untitled note"),
            n.title || "Untitled note"
          ),
      },
      {
        id: "export",
        label: "Export",
        onSelect: () => openExportFor({ title: n.title, body: n.body }),
      },
      {
        id: "move",
        label: "Move",
        onSelect: () => setMoveTarget({ note: n, workspaceId: entry.workspaceId }),
      },
      {
        id: "select",
        label: "Select multiple",
        onSelect: () => enterSelectMode(noteKey),
      },
      {
        id: "delete",
        label: "Delete",
        danger: true,
        onSelect: async () => {
          await withHistory(n.title ? `delete note "${n.title}"` : "delete note", async () => {
            await deleteNoteInWorkspace(entry.workspaceId, n.id);
          });
          await reload();
        },
      },
      { id: "cancel", label: "Cancel", onSelect: () => {} },
    ];
  }

  function renderNoteCard(entry: ScopedNote) {
    const n = entry.note;
    const snippet = n.body ? stripMarkdown(n.body).trim().slice(0, 120) : "";
    const stamp = formatDateTime(getResourceTimestamp(n));
    const metaNodes: Array<{ key: string; node: ReactNode }> = [];
    if (entry.folderName) metaNodes.push({ key: "folder", node: <span>{entry.folderName}</span> });
    if (stamp) metaNodes.push({ key: "stamp", node: <span className="sk-meta-date">{stamp}</span> });
    if (snippet) metaNodes.push({ key: "snippet", node: <span>{snippet}</span> });
    const noteKey = `note::${entry.workspaceId}::${n.id}`;
    const noteTitle = n.title || "Untitled note";
    return (
      <SkeletonCard
        key={`${entry.workspaceId}:${n.id}`}
        selectable={selectMode}
        selected={isSelected(noteKey)}
        selectAriaLabel={`Select note ${noteTitle}`}
        onToggleSelect={() => toggleKey(noteKey)}
        title={noteTitle}
        subtitle={
          metaNodes.length > 0 ? (
            <>
              {metaNodes.map((m, idx) => (
                <span key={m.key} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  {idx > 0 && <span aria-hidden="true">·</span>}
                  {m.node}
                </span>
              ))}
            </>
          ) : undefined
        }
        onPress={() => openNote(entry)}
        onCopy={() => void copyToClipboard(n.body || n.title)}
        copyAriaLabel={`Copy ${noteTitle}`}
        extractToken={buildRefToken("note", n.id, noteTitle)}
        extractLabel={noteTitle}
        extractRoute={`/home?tab=Notes&note=${encodeURIComponent(n.id)}`}
        menuTriggerMode="dots"
        menuAriaLabel={`Actions for ${n.title || "note"}`}
        menuItems={noteDotsMenu(entry)}
      />
    );
  }

  const toolbarBtn = "notes-tool clickable";

  if (draft) {
    const editorActions: SkeletonMenuItem[] = [
      { id: "new", label: "New note", onSelect: startNew },
      {
        id: "copy",
        label: "Copy",
        onSelect: () => void copyToClipboard(draft.body || draft.title),
      },
      {
        id: "export",
        label: "Export",
        disabled: !draft.title.trim() && !draft.body.trim(),
        onSelect: () => openExportFor({ title: draft.title, body: draft.body }),
      },
      ...(draft.id
        ? [
            {
              id: "move",
              label: "Move",
              onSelect: () =>
                setMoveTarget({
                  note: {
                    id: draft.id!,
                    title: draft.title,
                    body: draft.body,
                    folderId: draft.folderId,
                    tags: [],
                    createdAt: Date.now(),
                    updatedAt: Date.now(),
                    syncStatus: "pending",
                  },
                  workspaceId: draft.workspaceId ?? getActiveWorkspaceId(),
                }),
            },
          ]
        : []),
      {
        id: "delete",
        label: draft.id ? "Delete" : "Clear",
        danger: true,
        onSelect: () => void removeNoteFromDraft(),
      },
      { id: "cancel", label: "Cancel", onSelect: () => {} },
    ];

    return (
      <>
        <SectionShell
          sectionName="Notes"
          onWorkspaceChanged={reload}
          pageTitle={draft.id ? draft.title || "Edit note" : "New note"}
          pageSubtitle={godMode && draft.workspaceName ? draft.workspaceName : undefined}
          onPageBack={() => void closeEditor()}
          pageBackLabel="Back to notes"
          pageActions={editorActions}
          pencilAriaLabel="Note actions"
          hasBottomBar={false}
        >
          <form
            className="notes-editor"
            onSubmit={(e) => {
              e.preventDefault();
              void saveNote();
            }}
          >
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <input
                className="notes-title-input"
                style={{ flex: "1 1 200px" }}
                placeholder="Title"
                aria-label="Note title"
                value={draft.title}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                {...spellInput}
              />
              {folders.length > 0 && (
                <select
                  aria-label="Note folder"
                  value={draft.folderId ?? ""}
                  onChange={(e) => setDraft({ ...draft, folderId: e.target.value || null })}
                >
                  <option value="">Unfiled</option>
                  {folders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.title}
                    </option>
                  ))}
                </select>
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
            </div>

            <div className="notes-toolbar" role="toolbar" aria-label="Text formatting">
              <button
                type="button"
                className={toolbarBtn}
                onClick={() => {
                  setNoteMode("edit");
                  wrap("**");
                }}
                aria-label="Bold"
              >
                <b>B</b>
              </button>
              <button
                type="button"
                className={toolbarBtn}
                onClick={() => {
                  setNoteMode("edit");
                  wrap("*");
                }}
                aria-label="Italic"
              >
                <i>I</i>
              </button>
              <button
                type="button"
                className={toolbarBtn}
                onClick={() => {
                  setNoteMode("edit");
                  line("heading");
                }}
              >
                Heading
              </button>
              <button
                type="button"
                className={toolbarBtn}
                onClick={() => {
                  setNoteMode("edit");
                  line("bullet");
                }}
              >
                Bullets
              </button>
              <button
                type="button"
                className={toolbarBtn}
                onClick={() => {
                  setNoteMode("edit");
                  line("numbered");
                }}
              >
                Numbered
              </button>
              <button
                type="button"
                className={toolbarBtn}
                onClick={() => {
                  setNoteMode("edit");
                  line("checklist");
                }}
              >
                Checklist
              </button>
              <button
                type="button"
                className={toolbarBtn}
                onClick={() => {
                  setNoteMode("edit");
                  line("quote");
                }}
              >
                Quote
              </button>
              <button
                type="button"
                className={toolbarBtn}
                aria-label="Insert link"
                onClick={() => {
                  const el = bodyRef.current;
                  const start =
                    noteMode === "edit" && el ? (el.selectionStart ?? draft.body.length) : draft.body.length;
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
              <ProofreadTrigger
                value={draft.body}
                onApply={(next) => setDraft((d) => (d ? { ...d, body: next } : d))}
              />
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
                style={{ minHeight: "42dvh" }}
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
              <ReadAloudButton
                text={() => `${draft.title}. ${stripMarkdown(draft.body)}`}
                label="Read"
              />
              <button
                type="button"
                className="btn-secondary clickable"
                disabled={!draft.title.trim() && !draft.body.trim()}
                title="Create a task from this note (or highlighted text)"
                onClick={() => {
                  const el = bodyRef.current;
                  const selected =
                    noteMode === "edit" &&
                    el &&
                    el.selectionStart !== null &&
                    el.selectionEnd !== null &&
                    el.selectionEnd > el.selectionStart
                      ? draft.body.slice(el.selectionStart, el.selectionEnd).trim()
                      : "";
                  const cleanBody = stripMarkdown(draft.body).trim();
                  const suggestedTitle = selected
                    ? suggestTaskTitleFromText(stripMarkdown(selected))
                    : draft.title.trim() || suggestTaskTitleFromText(cleanBody);
                  const refToken = draft.id
                    ? buildRefToken("note", draft.id, draft.title || "Untitled note")
                    : "";
                  const detailText = selected
                    ? selected.length > suggestedTitle.length
                      ? selected
                      : ""
                    : cleanBody.slice(0, 400);
                  const taskNotes = [detailText, refToken].filter(Boolean).join("\n\n");
                  openResourceQuickTask({
                    title: suggestedTitle,
                    notes: taskNotes,
                    workspaceId: draft.workspaceId ?? getActiveWorkspaceId(),
                    sourceKind: "note",
                  });
                }}
              >
                Quick task
              </button>
              <button
                type="submit"
                className="btn-primary clickable notes-save"
                disabled={saving || (!dirty && !!draft.id)}
              >
                {saving ? "Saving…" : !draft.id ? "Save note" : dirty ? "Save changes" : "Saved"}
              </button>
            </div>
          </form>
        </SectionShell>

        <ResourceLinkPickerModal
          open={linkPickerOpen}
          initialLabel={linkSelection.selectedText}
          onClose={() => setLinkPickerOpen(false)}
          onInsert={(tokenText) => {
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

        {renderSharedPanels()}
      </>
    );
  }

  function renderSharedPanels() {
    const moveFoldersForSource = moveTarget
      ? groups.find((g) => g.workspaceId === moveTarget.workspaceId)?.folders ?? []
      : [];

    return (
      <>
        <BottomPanel
          open={Boolean(moveTarget)}
          title="Move note"
          onClose={() => setMoveTarget(null)}
        >
          {moveTarget && (
            <div className="sk-cards-stack">
              <SkeletonCard
                title="Unfiled"
                highlighted={(moveTarget.note.folderId ?? null) === null}
                onPress={async () => {
                  await updateNoteInWorkspace(moveTarget.workspaceId, moveTarget.note.id, {
                    folderId: null,
                  });
                  if (draft?.id === moveTarget.note.id) {
                    setDraft({ ...draft, folderId: null });
                  }
                  setMoveTarget(null);
                  await reload();
                  showToast("Moved to Unfiled.", "success");
                }}
              />
              {moveFoldersForSource.map((f) => (
                <SkeletonCard
                  key={f.id}
                  leading={<IconFolder />}
                  title={f.title}
                  highlighted={moveTarget.note.folderId === f.id}
                  onPress={async () => {
                    await updateNoteInWorkspace(moveTarget.workspaceId, moveTarget.note.id, {
                      folderId: f.id,
                    });
                    if (draft?.id === moveTarget.note.id) {
                      setDraft({ ...draft, folderId: f.id });
                    }
                    setMoveTarget(null);
                    await reload();
                    showToast(`Moved to ${f.title}.`, "success");
                  }}
                />
              ))}
              <MoveNewFolderForm
                placeholder="New folder name…"
                onCreateAndMove={async (title) => {
                  const parentId =
                    moveTarget.workspaceId === activeWsId ? (currentFolder?.id ?? null) : null;
                  const created = await createNoteFolderInWorkspace(moveTarget.workspaceId, {
                    title,
                    parentFolderId: parentId,
                  });
                  if (!created) return;
                  await updateNoteInWorkspace(moveTarget.workspaceId, moveTarget.note.id, {
                    folderId: created.id,
                  });
                  if (draft?.id === moveTarget.note.id) {
                    setDraft({ ...draft, folderId: created.id });
                  }
                  setMoveTarget(null);
                  await reload();
                  showToast(`Moved to ${created.title}.`, "success");
                }}
              />
              {canMoveAcrossWorkspaces() && (
                <button
                  type="button"
                  className="btn-secondary clickable"
                  onClick={() => setMoveWsOpen(true)}
                >
                  Move to another workspace…
                </button>
              )}
            </div>
          )}
        </BottomPanel>

        <BottomPanel
          open={Boolean(moveFolderTarget)}
          title={moveFolderTarget ? `Move folder "${moveFolderTarget.folder.title}"` : "Move folder"}
          onClose={() => setMoveFolderTarget(null)}
        >
          {moveFolderTarget && (() => {
            const wsFolders =
              groups.find((g) => g.workspaceId === moveFolderTarget.workspaceId)?.folders ?? folders;
            const blocked = collectDescendantFolderIds(wsFolders, [moveFolderTarget.folder.id]);
            const validTargets = wsFolders.filter((f) => !blocked.has(f.id));
            return (
              <div className="sk-cards-stack">
                <SkeletonCard
                  title="Root (no parent)"
                  highlighted={(moveFolderTarget.folder.parentFolderId ?? null) === null}
                  onPress={async () => {
                    await updateNoteFolderInWorkspace(
                      moveFolderTarget.workspaceId,
                      moveFolderTarget.folder.id,
                      { parentFolderId: null }
                    );
                    setMoveFolderTarget(null);
                    await reload();
                    showToast("Moved to Root.", "success");
                  }}
                />
                {validTargets.map((f) => (
                  <SkeletonCard
                    key={f.id}
                    leading={<IconFolder />}
                    title={f.title}
                    highlighted={moveFolderTarget.folder.parentFolderId === f.id}
                    onPress={async () => {
                      await updateNoteFolderInWorkspace(
                        moveFolderTarget.workspaceId,
                        moveFolderTarget.folder.id,
                        { parentFolderId: f.id }
                      );
                      setMoveFolderTarget(null);
                      await reload();
                      showToast(`Moved to ${f.title}.`, "success");
                    }}
                  />
                ))}
                <MoveNewFolderForm
                  placeholder="New folder name…"
                  onCreateAndMove={async (title) => {
                    const fallbackParent =
                      moveFolderTarget.workspaceId === activeWsId &&
                      currentFolder &&
                      !blocked.has(currentFolder.id)
                        ? currentFolder.id
                        : (moveFolderTarget.folder.parentFolderId ?? null);
                    const created = await createNoteFolderInWorkspace(
                      moveFolderTarget.workspaceId,
                      { title, parentFolderId: fallbackParent }
                    );
                    if (!created) return;
                    await updateNoteFolderInWorkspace(
                      moveFolderTarget.workspaceId,
                      moveFolderTarget.folder.id,
                      { parentFolderId: created.id }
                    );
                    setMoveFolderTarget(null);
                    await reload();
                    showToast(`Moved to ${created.title}.`, "success");
                  }}
                />
              </div>
            );
          })()}
        </BottomPanel>

        {moveTarget && moveWsOpen && (
          <MoveWorkspaceModal
            open
            kind="note"
            id={moveTarget.note.id}
            itemLabel={moveTarget.note.title || clipTitle(moveTarget.note.body)}
            sourceWorkspaceId={moveTarget.workspaceId}
            onMoved={async (targetWsId) => {
              const movedId = moveTarget.note.id;
              setMoveWsOpen(false);
              setMoveTarget(null);
              await reload();
              if (draft?.id === movedId) {
                if (godMode) {
                  setDraft((cur) => (cur ? { ...cur, workspaceId: targetWsId, folderId: null } : null));
                } else {
                  setDraft(null);
                }
              }
            }}
            onClose={() => setMoveWsOpen(false)}
          />
        )}

        <BottomPanel
          open={exportOpen && Boolean(exportSource)}
          title="Export note"
          onClose={() => !exportBusy && setExportOpen(false)}
        >
          {exportSource && (
            <form
              className="sk-cards-stack"
              onSubmit={(e) => void handleConfirmExport(e)}
            >
              <div>
                <label htmlFor="note-export-filename" className="sk-field-label">
                  File name
                </label>
                <input
                  id="note-export-filename"
                  type="text"
                  aria-label="Export filename"
                  value={exportFilename}
                  onChange={(e) => setExportFilename(e.target.value)}
                  placeholder="untitled-note"
                  {...spellInput}
                />
                <p style={{ margin: "4px 0 0", fontSize: 12, color: "var(--color-text-muted)" }}>
                  Saves as{" "}
                  <code>
                    {sanitizeExportFilename(
                      exportFilename || exportSource.title || clipTitle(exportSource.body),
                      exportFormat
                    )}
                  </code>
                </p>
              </div>

              <div>
                <span className="sk-field-label">File type</span>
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
                <span className="sk-field-label">Destination</span>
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

              {exportError && <p className="form-error">{exportError}</p>}

              {exportDriveResult && (
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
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
                <button type="submit" className="btn-primary btn-small clickable" disabled={exportBusy}>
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
          )}
        </BottomPanel>

        <BottomPanel
          open={newFolderOpen}
          title={renameFolderTarget ? "Rename folder" : "New folder"}
          onClose={() => {
            setNewFolderOpen(false);
            setRenameFolderTarget(null);
          }}
        >
          <form className="sk-cards-stack" onSubmit={(e) => void handleSaveFolder(e)}>
            <input
              ref={folderInputRef}
              autoFocus
              value={folderName}
              onChange={(e) => setFolderName(e.target.value)}
              placeholder={
                renameFolderTarget
                  ? "Folder name"
                  : currentFolder
                    ? `New folder in ${currentFolder.title}`
                    : "New folder name"
              }
              aria-label={renameFolderTarget ? "Rename folder" : "New folder name"}
              {...spellInput}
            />
            <div className="panel-foot-row">
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                onClick={() => {
                  setNewFolderOpen(false);
                  setRenameFolderTarget(null);
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn-primary btn-small clickable"
                disabled={!folderName.trim()}
              >
                {renameFolderTarget ? "Save" : "Create folder"}
              </button>
            </div>
          </form>
        </BottomPanel>

        <BottomPanel
          open={bulkMoveOpen}
          title={
            selectedFolderRows.length === 0
              ? `Move ${selectedNoteRows.length} note${selectedNoteRows.length === 1 ? "" : "s"}`
              : selectedNoteRows.length === 0
                ? `Move ${selectedFolderRows.length} folder${selectedFolderRows.length === 1 ? "" : "s"}`
                : `Move ${activeSelectedCount} item${activeSelectedCount === 1 ? "" : "s"}`
          }
          onClose={() => setBulkMoveOpen(false)}
        >
          {(() => {
            const distinctWs = Array.from(
              new Set([
                ...selectedNoteRows.map((r) => r.workspaceId),
                ...selectedFolderRows.map((r) => r.workspaceId),
              ])
            );
            const singleWsId = distinctWs.length === 1 ? distinctWs[0] : null;
            const singleWsFolders = singleWsId
              ? groups.find((g) => g.workspaceId === singleWsId)?.folders ?? []
              : [];
            const blockedIds = collectDescendantFolderIds(
              singleWsFolders,
              selectedFolderRows.map((r) => r.folder.id)
            );
            const validTargets = singleWsFolders.filter((f) => !blockedIds.has(f.id));
            return (
              <div className="sk-cards-stack">
                {singleWsId && (
                  <>
                    <SkeletonCard
                      title={selectedFolderRows.length > 0 ? "Root / Unfiled" : "Unfiled"}
                      onPress={() => void handleBulkMoveNotesToFolder(singleWsId, null)}
                    />
                    {validTargets.map((f) => (
                      <SkeletonCard
                        key={f.id}
                        leading={<IconFolder />}
                        title={f.title}
                        onPress={() => void handleBulkMoveNotesToFolder(singleWsId, f.id, f.title)}
                      />
                    ))}
                    <MoveNewFolderForm
                      placeholder="New folder name…"
                      disabled={bulkBusy}
                      onCreateAndMove={async (title) => {
                        const parentId =
                          singleWsId === activeWsId &&
                          currentFolder &&
                          !blockedIds.has(currentFolder.id)
                            ? currentFolder.id
                            : null;
                        const created = await createNoteFolderInWorkspace(singleWsId, {
                          title,
                          parentFolderId: parentId,
                        });
                        if (!created) return;
                        await handleBulkMoveNotesToFolder(singleWsId, created.id, created.title);
                      }}
                    />
                  </>
                )}
                {selectedNoteRows.length > 0 &&
                  selectedFolderRows.length === 0 &&
                  canMoveAcrossWorkspaces() && (
                    <button
                      type="button"
                      className="btn-secondary clickable"
                      onClick={() => {
                        setBulkMoveOpen(false);
                        setBulkMoveWsOpen(true);
                      }}
                    >
                      Move to another workspace…
                    </button>
                  )}
              </div>
            );
          })()}
        </BottomPanel>

        {bulkMoveWsOpen && (
          <MoveMultipleWorkspacesModal
            open
            kind="note"
            items={selectedNoteRows.map((r) => ({ id: r.note.id, sourceWorkspaceId: r.workspaceId }))}
            itemTypeLabel="notes"
            onMoved={async () => {
              setBulkMoveWsOpen(false);
              exitSelectMode();
              await reload();
            }}
            onClose={() => setBulkMoveWsOpen(false)}
          />
        )}
      </>
    );
  }

  const pageTitle =
    tab === "folders"
      ? selectedFolderId === UNFILED
        ? "Unfiled"
        : currentFolder
          ? currentFolder.title
          : "Notes"
      : "Notes";
  const pageSubtitle =
    tab === "folders" && (selectedFolderId === UNFILED || currentFolder) ? "Notes" : undefined;

  const selectMenuItem: SkeletonMenuItem | null =
    visibleSelectKeys.length > 0 || selectMode
      ? {
          id: "select",
          label: selectMode ? "Done selecting" : "Select",
          onSelect: () => {
            if (selectMode) exitSelectMode();
            else enterSelectMode();
          },
        }
      : null;

  const browsePageActions: SkeletonMenuItem[] =
    tab === "folders" && currentFolder
      ? [
          ...(selectMenuItem ? [selectMenuItem] : []),
          { id: "new-note", label: "New note", onSelect: startNew },
          { id: "new-folder", label: "New subfolder", onSelect: openNewFolderForm },
          {
            id: "rename-folder",
            label: "Rename folder",
            onSelect: () => openRenameFolderForm(currentFolder),
          },
          {
            id: "move-folder",
            label: "Move folder",
            onSelect: () => setMoveFolderTarget({ folder: currentFolder, workspaceId: activeWsId }),
          },
          {
            id: "delete-folder",
            label: "Delete folder",
            danger: true,
            onSelect: () => void handleDeleteFolder(currentFolder),
          },
          { id: "cancel", label: "Cancel", onSelect: () => {} },
        ]
      : [
          ...(selectMenuItem ? [selectMenuItem] : []),
          { id: "new-note", label: "New note", onSelect: startNew },
          {
            id: "new-folder",
            label: "New folder",
            onSelect: () => {
              setTab("folders");
              openNewFolderForm();
            },
          },
          { id: "cancel", label: "Cancel", onSelect: () => {} },
        ];

  const distinctMoveWs = Array.from(
    new Set([
      ...selectedNoteRows.map((r) => r.workspaceId),
      ...selectedFolderRows.map((r) => r.workspaceId),
    ])
  );
  const singleMoveWsId = distinctMoveWs.length === 1 ? distinctMoveWs[0] : null;
  const canMoveSelectedNotes =
    activeSelectedCount > 0 &&
    (Boolean(singleMoveWsId) ||
      (selectedFolderRows.length === 0 && canMoveAcrossWorkspaces()));

  const bulkPrimaryActions: BulkActionItem[] = [
    ...(canMoveSelectedNotes
      ? [
          {
            id: "bulk-move",
            label: "Move",
            onSelect: () => {
              if (singleMoveWsId) {
                setBulkMoveOpen(true);
              } else {
                setBulkMoveWsOpen(true);
              }
            },
          },
        ]
      : [
          {
            id: "bulk-copy",
            label: "Copy",
            onSelect: () => void handleBulkCopy(),
          },
        ]),
    {
      id: "bulk-delete",
      label: "Delete",
      danger: true,
      onSelect: () => void handleBulkDelete(),
    },
  ];
  const bulkMoreActions: BulkActionItem[] = canMoveSelectedNotes
    ? [{ id: "bulk-copy", label: "Copy", onSelect: () => void handleBulkCopy() }]
    : [];

  const groupedNotesByWs = groups
    .map((g) => ({
      group: g,
      items: allTabNotes.filter((e) => e.workspaceId === g.workspaceId),
    }))
    .filter((x) => x.items.length > 0);

  const activeFabHidden = selectMode;

  return (
    <div data-notes-tab={tab}>
      <SectionShell
        sectionName="Notes"
        onWorkspaceChanged={() => {
          exitSelectMode();
          setSelectedFolderId(null);
          void reload();
        }}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        searchPlaceholder="Filter notes…"
        pageTitle={pageTitle}
        pageSubtitle={pageSubtitle}
        onPageBack={
          tab === "folders" && selectedFolderId
            ? () => setSelectedFolderId(currentFolder?.parentFolderId ?? null)
            : undefined
        }
        pageBackLabel="Back"
        pageActions={browsePageActions}
        pencilAriaLabel="Notes actions"
        addAction={
          !activeFabHidden
            ? {
                ariaLabel: "Add note",
                onClick: () => setAddChoiceOpen(true),
              }
            : null
        }
        hasBottomBar
        viewBar={
          <BottomNavBar
            ariaLabel="Notes views"
            items={[
              (() => {
                const d = descriptorForHomeTabRoute("Notes");
                return {
                  id: "notes",
                  label: "Notes",
                  icon: <IconNotes />,
                  active: tab === "notes",
                  onClick: () => {
                    setTab("notes");
                    setSelectedFolderId(null);
                  },
                  extractToken: d.token,
                  extractLabel: d.label,
                  extractRoute: d.route,
                };
              })(),
              (() => {
                const d = descriptorForHomeTabRoute("NotesFolders");
                return {
                  id: "folders",
                  label: "Folders",
                  icon: <IconFolder />,
                  active: tab === "folders",
                  onClick: () => {
                    // Always return to the folder list, even from inside a folder.
                    setSelectedFolderId(null);
                    setTab("folders");
                  },
                  extractToken: d.token,
                  extractLabel: d.label,
                  extractRoute: d.route,
                };
              })(),
            ]}
          />
        }
      >
        {tab === "notes" ? (
          <div className="sk-cards-stack">
            {allTabNotes.length === 0 ? (
              <p className="empty-state">
                {q ? "No notes match your search." : "No notes yet. Tap + to add a note."}
              </p>
            ) : godMode ? (
              <div className="sk-cards-stack">
                {groupedNotesByWs.map(({ group, items }) => (
                  <div key={group.workspaceId} className="sk-cards-stack">
                    <div className="sk-group-header">
                      <span>{group.workspaceName}</span>
                      {!group.isMain && (
                        <button
                          type="button"
                          className="btn-secondary btn-small clickable"
                          onClick={() => void switchWorkspace(group.workspaceId)}
                        >
                          Open workspace
                        </button>
                      )}
                    </div>
                    {items.map((entry) => renderNoteCard(entry))}
                  </div>
                ))}
              </div>
            ) : (
              <div className="sk-cards-stack">{allTabNotes.map((entry) => renderNoteCard(entry))}</div>
            )}
          </div>
        ) : selectedFolderId ? (
          <div className="sk-cards-stack">
            {visibleFoldersInBranch.map((f) => {
              const count = mainNotes.filter((n) => n.folderId === f.id).length;
              const folderKey = `folder::${activeWsId}::${f.id}`;
              const folderCountLabel = count > 0 ? `${count} ${count === 1 ? "note" : "notes"}` : null;
              const folderStamp = formatDateTime(getResourceTimestamp(f));
              const folderSubtitle =
                folderCountLabel || folderStamp ? (
                  <>
                    {folderCountLabel && <span>{folderCountLabel}</span>}
                    {folderCountLabel && folderStamp && <span aria-hidden="true">·</span>}
                    {folderStamp && <span className="sk-meta-date">{folderStamp}</span>}
                  </>
                ) : undefined;
              return (
                <SkeletonCard
                  key={f.id}
                  selectable={selectMode}
                  selected={isSelected(folderKey)}
                  selectAriaLabel={`Select folder ${f.title}`}
                  onToggleSelect={() => toggleKey(folderKey)}
                  leading={<IconFolder />}
                  title={f.title}
                  subtitle={folderSubtitle}
                  onPress={() => setSelectedFolderId(f.id)}
                  extractToken={buildRefToken("folder", f.id, f.title)}
                  extractLabel={f.title}
                  extractRoute={`/home?tab=Notes&view=folders&folder=${encodeURIComponent(f.id)}`}
                  menuTriggerMode="dots"
                  menuAriaLabel={`Folder ${f.title} actions`}
                  menuItems={noteFolderMenuItems(f)}
                />
              );
            })}
            {folderBranchNotes.length === 0 && visibleFoldersInBranch.length === 0 ? (
              <p className="empty-state">
                {q ? "No matching notes." : "No notes in this folder."}
              </p>
            ) : (
              folderBranchNotes.map((entry) => renderNoteCard(entry))
            )}
          </div>
        ) : (
          <div className="sk-cards-stack">
            {visibleFoldersInBranch.map((f) => {
              const count = mainNotes.filter((n) => n.folderId === f.id).length;
              const folderKey = `folder::${activeWsId}::${f.id}`;
              const folderCountLabel = count > 0 ? `${count} ${count === 1 ? "note" : "notes"}` : null;
              const folderStamp = formatDateTime(getResourceTimestamp(f));
              const folderSubtitle =
                folderCountLabel || folderStamp ? (
                  <>
                    {folderCountLabel && <span>{folderCountLabel}</span>}
                    {folderCountLabel && folderStamp && <span aria-hidden="true">·</span>}
                    {folderStamp && <span className="sk-meta-date">{folderStamp}</span>}
                  </>
                ) : undefined;
              return (
                <SkeletonCard
                  key={f.id}
                  selectable={selectMode}
                  selected={isSelected(folderKey)}
                  selectAriaLabel={`Select folder ${f.title}`}
                  onToggleSelect={() => toggleKey(folderKey)}
                  leading={<IconFolder />}
                  title={f.title}
                  subtitle={folderSubtitle}
                  onPress={() => setSelectedFolderId(f.id)}
                  extractToken={buildRefToken("folder", f.id, f.title)}
                  extractLabel={f.title}
                  extractRoute={`/home?tab=Notes&view=folders&folder=${encodeURIComponent(f.id)}`}
                  menuTriggerMode="dots"
                  menuAriaLabel={`Folder ${f.title} actions`}
                  menuItems={noteFolderMenuItems(f)}
                />
              );
            })}
            {mainNotes.some((n) => !n.folderId) && (
              <SkeletonCard
                leading={<IconFolder />}
                title="Unfiled"
                subtitle={`${mainNotes.filter((n) => !n.folderId).length} notes`}
                onPress={selectMode ? undefined : () => setSelectedFolderId(UNFILED)}
              />
            )}
            {visibleFoldersInBranch.length === 0 && !mainNotes.some((n) => !n.folderId) && (
              <p className="empty-state">No note folders yet.</p>
            )}
          </div>
        )}
      </SectionShell>

      <AddChoicePanel
        open={addChoiceOpen}
        title="Add to Notes"
        onClose={() => setAddChoiceOpen(false)}
        choices={[
          { id: "note", label: "New note", icon: <IconNotes />, onChoose: startNew },
          {
            id: "folder",
            label: "New folder",
            icon: <IconFolder />,
            onChoose: () => {
              setTab("folders");
              openNewFolderForm();
            },
          },
        ]}
      />

      <BulkActionBar
        open={selectMode}
        selectedCount={activeSelectedCount}
        totalVisibleCount={visibleSelectKeys.length}
        allSelected={allVisibleSelected}
        hasBottomBar
        busy={bulkBusy}
        onToggleSelectAll={() => {
          if (allVisibleSelected) clearSelection();
          else selectAllKeys(visibleSelectKeys);
        }}
        onDone={exitSelectMode}
        primaryActions={bulkPrimaryActions}
        moreActions={bulkMoreActions}
      />

      {renderSharedPanels()}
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
