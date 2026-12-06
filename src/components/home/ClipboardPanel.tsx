import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { addClip, clearClips, listClips, removeClip } from "../../data/clips";
import {
  collectGlobalWorkspaceSnapshot,
  isGodWorkspaceMode,
  removeClipInWorkspace,
  saveClipAsNoteInWorkspace,
  saveClipAsTaskInWorkspace,
} from "../../data/globalWorkspace";
import { type Resource } from "../../data/resources";
import { switchWorkspace } from "../../data/workspaces";
import { getActiveWorkspaceId } from "../../data/workspaceState";
import { confirmAction, copyToClipboard, showToast } from "../ui";
import MoveToWorkspaceButton from "../MoveToWorkspaceButton";
import { ProofreadTrigger } from "../Proofread";
import { pasteWithFeedback } from "../quickPaste";
import { publishComposeTarget } from "../orb/orbCompose";
import { spellCheckInputProps, useSpellCheckEnabled } from "../../data/useSpellCheck";

interface WorkspaceClipGroup {
  workspaceId: string;
  workspaceName: string;
  isMain: boolean;
  clips: Resource[];
}

export default function ClipboardPanel({ initialView: _initialView }: { initialView?: string | null } = {}) {
  const { enabled: spellCheckEnabled } = useSpellCheckEnabled();
  const spellInput = spellCheckInputProps(spellCheckEnabled);
  const [godMode, setGodMode] = useState(false);
  const [groups, setGroups] = useState<WorkspaceClipGroup[]>([]);
  const [clips, setClips] = useState<Resource[]>([]);
  const [box, setBox] = useState("");
  const [open, setOpen] = useState<string | null>(null);

  const reload = useCallback(async () => {
    if (isGodWorkspaceMode()) {
      const snap = await collectGlobalWorkspaceSnapshot();
      const wsGroups: WorkspaceClipGroup[] = snap.groups.map((g) => ({
        workspaceId: g.workspace.id,
        workspaceName: g.label,
        isMain: g.isMain,
        clips: g.tables.clips.slice().sort((a, b) => b.createdAt - a.createdAt),
      }));
      setGodMode(true);
      setGroups(wsGroups);
      setClips(wsGroups.find((g) => g.isMain)?.clips ?? []);
      return;
    }

    const rows = await listClips();
    setGodMode(false);
    setClips(rows);
    setGroups([
      {
        workspaceId: getActiveWorkspaceId(),
        workspaceName: "Main",
        isMain: true,
        clips: rows,
      },
    ]);
  }, []);

  const allScopedClips = useMemo(
    () =>
      groups.flatMap((g) =>
        g.clips.map((clip) => ({ workspaceId: g.workspaceId, clip }))
      ),
    [groups]
  );

  const contextActionRef = useRef<(action: string) => void>(() => {});
  contextActionRef.current = (action: string) => {
    if (action === "paste_clipboard") {
      void pasteWithFeedback();
      return;
    }
    if (action === "clear") {
      if (clips.length === 0) {
        showToast("Clipboard is already empty.", "info");
        return;
      }
      void confirmAction({
        title: "Clear clipboard history?",
        message: "All saved clips will be removed.",
        confirmLabel: "Clear all",
        danger: true,
      }).then((ok) => {
        if (ok) void clearClips();
      });
      return;
    }
    const latestEntry = allScopedClips[0];
    if (!latestEntry) {
      showToast("No clips saved yet.", "info");
      return;
    }
    const { workspaceId, clip: latest } = latestEntry;
    if (action === "save_latest_note") {
      void saveClipAsNoteInWorkspace(workspaceId, latest).then(() =>
        showToast("Saved as a note", "success")
      );
      return;
    }
    if (action === "save_latest_task") {
      void saveClipAsTaskInWorkspace(workspaceId, latest).then(() =>
        showToast("Saved as a task", "success")
      );
    }
  };

  useEffect(() => {
    void reload();
    const h = () => void reload();
    const onContextAction = (e: Event) => {
      const detail = (e as CustomEvent<{ domain?: string; action?: string }>).detail;
      if (detail?.domain !== "clipboard" || !detail.action) return;
      contextActionRef.current(detail.action);
    };
    window.addEventListener("panga-clips-updated", h);
    window.addEventListener("panga-data-updated", h);
    window.addEventListener("panga-workspace-switched", h);
    window.addEventListener("panga-workspaces-updated", h);
    window.addEventListener("panga-context-action", onContextAction);
    return () => {
      window.removeEventListener("panga-clips-updated", h);
      window.removeEventListener("panga-data-updated", h);
      window.removeEventListener("panga-workspace-switched", h);
      window.removeEventListener("panga-workspaces-updated", h);
      window.removeEventListener("panga-context-action", onContextAction);
    };
  }, [reload]);

  // Ctrl/Cmd+V anywhere on this screen (outside text boxes) saves the clipboard. No permission prompt needed.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const t = e.target;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || (t instanceof HTMLElement && t.isContentEditable)) return;
      const text = e.clipboardData?.getData("text") ?? "";
      if (text.trim()) {
        e.preventDefault();
        void addClip(text).then((r) => r === "saved" && showToast("Saved to Clipboard", "success"));
      }
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, []);

  const totalClips = godMode ? allScopedClips.length : clips.length;

  function renderClipRow(c: Resource, workspaceId: string) {
    return (
      <li key={`${workspaceId}:${c.id}`} className="pg-note">
        <p className="pg-body pg-clip" onClick={() => setOpen(open === c.id ? null : c.id)}>
          {open === c.id ? c.body : (c.body ?? "").slice(0, 160) + ((c.body ?? "").length > 160 ? "…" : "")}
        </p>
        <div className="pg-actions">
          <time className="pg-muted">{new Date(c.createdAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</time>
          <button type="button" className="btn-secondary btn-small" onClick={() => void copyToClipboard(c.body ?? "")}>
            Copy
          </button>
          <button
            type="button"
            className="btn-secondary btn-small clickable"
            onClick={async () => {
              await saveClipAsNoteInWorkspace(workspaceId, c);
              showToast("Saved as a note", "success");
            }}
          >
            Save as note
          </button>
          <button
            type="button"
            className="btn-secondary btn-small clickable"
            onClick={async () => {
              await saveClipAsTaskInWorkspace(workspaceId, c);
              showToast("Saved as a task", "success");
            }}
          >
            Save as task
          </button>
          <MoveToWorkspaceButton
            kind="clip"
            id={c.id}
            itemLabel={(c.body ?? "").slice(0, 40) || "Clip"}
            sourceWorkspaceId={workspaceId}
            onMoved={() => reload()}
          />
          <button
            type="button"
            className="btn-secondary btn-small"
            onClick={async () => {
              if (godMode) {
                await removeClipInWorkspace(workspaceId, c.id);
              } else {
                await removeClip(c.id);
              }
              await reload();
            }}
          >
            Delete
          </button>
        </div>
      </li>
    );
  }

  return (
    <div>
      <div className="pg-capture-row">
        <button type="button" className="btn-primary" onClick={() => void pasteWithFeedback()}>
          📋 Paste from clipboard
        </button>
        <span className="pg-muted pg-grow">Or press Ctrl/Cmd+V here. Clips stay on this device.</span>
      </div>
      <textarea
        className="pg-wide"
        value={box}
        rows={2}
        onFocus={(e) => publishComposeTarget(e.currentTarget, "Clipboard")}
        onChange={(e) => setBox(e.target.value)}
        onPaste={(e) => {
          const text = e.clipboardData.getData("text");
          if (text.trim()) {
            e.preventDefault();
            void addClip(text);
            setBox("");
          }
        }}
        placeholder="Fallback: long-press here and choose Paste (or type something to keep)"
        {...spellInput}
      />
      {box.trim() && (
        <div className="pg-actions">
          <ProofreadTrigger value={box} onApply={setBox} />
          <button
            type="button"
            className="btn-secondary btn-small"
            onClick={() => {
              void addClip(box);
              setBox("");
            }}
          >
            Save as clip
          </button>
        </div>
      )}

      {totalClips === 0 ? (
        <p className="pg-muted">Nothing saved yet. Text you copy inside Panga also appears here.</p>
      ) : godMode ? (
        <div className="god-ws-sections" style={{ marginTop: 12 }}>
          {groups
            .filter((g) => g.clips.length > 0)
            .map((g) => (
              <section key={g.workspaceId} className="god-ws-group" aria-label={`Clipboard in ${g.workspaceName}`}>
                <header className="god-ws-head">
                  <strong className="god-ws-title">{g.workspaceName}</strong>
                  <span className="god-ws-count">{g.clips.length}</span>
                  {!g.isMain && (
                    <button
                      type="button"
                      className="btn-secondary btn-small clickable"
                      onClick={() => void switchWorkspace(g.workspaceId)}
                    >
                      Open workspace
                    </button>
                  )}
                </header>
                <ul className="pg-list">
                  {g.clips.map((c) => renderClipRow(c, g.workspaceId))}
                </ul>
              </section>
            ))}
        </div>
      ) : (
        <>
          <div className="pg-actions">
            <button
              type="button"
              className="btn-secondary btn-small"
              onClick={async () => {
                if (await confirmAction({ title: "Clear clipboard history?", message: "All saved clips will be removed.", confirmLabel: "Clear all", danger: true })) await clearClips();
              }}
            >
              Clear all
            </button>
          </div>
          <ul className="pg-list">
            {clips.map((c) => renderClipRow(c, getActiveWorkspaceId()))}
          </ul>
        </>
      )}
    </div>
  );
}
