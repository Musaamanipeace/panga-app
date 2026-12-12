import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { addClip } from "../data/clips";
import {
  loadReferenceIndex,
  sanitizeExternalHttpUrl,
  type IndexedEntity,
  type ReferenceEntityType,
  type ReferenceIndex,
} from "../data/referenceRoutes";
import { spellCheckInputProps, useSpellCheckEnabled } from "../data/useSpellCheck";
import { isOrbUiTarget } from "./orb/orbUi";
import { isScreenLinkExtractActive } from "../data/routeLinkExtractor";
import { showToast } from "./ui";
import { formatDateTime } from "../utils/formatDateTime";

interface Props {
  open: boolean;
  initialLabel?: string;
  onClose: () => void;
  onInsert: (tokenText: string) => void;
}

type FilterId =
  | "all"
  | "apps"
  | "tabs"
  | "settings"
  | "workspace"
  | "folder"
  | "task_list"
  | "list"
  | "task"
  | "note"
  | "link"
  | "reminder"
  | "clip"
  | "media"
  | "thought";

const TYPE_FILTERS: Array<{ id: FilterId; label: string }> = [
  { id: "all", label: "All" },
  { id: "apps", label: "Apps" },
  { id: "tabs", label: "Tabs" },
  { id: "settings", label: "Settings" },
  { id: "workspace", label: "Workspaces" },
  { id: "folder", label: "Folders" },
  { id: "task_list", label: "Task lists" },
  { id: "list", label: "Lists" },
  { id: "task", label: "Tasks" },
  { id: "note", label: "Notes" },
  { id: "link", label: "Links" },
  { id: "reminder", label: "Reminders" },
  { id: "clip", label: "Clipboard" },
  { id: "media", label: "Media" },
  { id: "thought", label: "Thoughts" },
];

const TYPE_LABELS: Record<ReferenceEntityType, string> = {
  task_list: "Task list",
  list: "List",
  task: "Task",
  note: "Note",
  link: "Link",
  reminder: "Reminder",
  media: "Media",
  thought: "Thought",
  workspace: "Workspace",
  folder: "Folder",
  clip: "Clip",
  app: "Panga app",
  greengo: "Greengo",
  sus: "Sus-app",
  vocab: "Vocabulary",
  offended: "Offended",
  tab: "Tab",
  settings: "Settings",
  customize: "Orb",
};

function matchesFilter(type: ReferenceEntityType, filter: FilterId): boolean {
  if (filter === "all") return true;
  if (filter === "apps") {
    return (
      type === "app" ||
      type === "greengo" ||
      type === "sus" ||
      type === "vocab" ||
      type === "offended"
    );
  }
  if (filter === "tabs") return type === "tab";
  if (filter === "settings") return type === "settings" || type === "customize";
  return type === filter;
}

function sanitizeRefLabel(raw: string): string {
  return raw.replace(/[\]|]/g, " ").replace(/\s+/g, " ").trim();
}

export default function ResourceLinkPickerModal({
  open,
  initialLabel = "",
  onClose,
  onInsert,
}: Props) {
  const { enabled: spellCheckEnabled } = useSpellCheckEnabled();
  const spellInput = spellCheckInputProps(spellCheckEnabled);
  const [mode, setMode] = useState<"resource" | "url">("resource");
  const [index, setIndex] = useState<ReferenceIndex | null>(null);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<FilterId>("all");
  const [labelDraft, setLabelDraft] = useState(initialLabel);
  const [urlDraft, setUrlDraft] = useState("");
  const [selectedEntity, setSelectedEntity] = useState<IndexedEntity | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setMode("resource");
    setQuery("");
    setTypeFilter("all");
    setLabelDraft(initialLabel.trim());
    setUrlDraft("");
    setSelectedEntity(null);
    setError(null);
    setLoading(true);
    let cancelled = false;
    void loadReferenceIndex()
      .then((res) => {
        if (!cancelled) setIndex(res);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, initialLabel]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (isScreenLinkExtractActive()) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, onClose]);

  const filteredEntities = useMemo(() => {
    if (!index) return [];
    const q = query.trim().toLowerCase();
    const seenKeys = new Set<string>();
    const results: IndexedEntity[] = [];
    for (const e of index.entities) {
      if (!matchesFilter(e.type, typeFilter)) continue;
      const dedupeKey = `${e.type}:${e.id}:${e.workspaceId ?? ""}`;
      if (seenKeys.has(dedupeKey)) continue;
      if (q) {
        const hay = [
          e.label,
          e.workspaceName,
          TYPE_LABELS[e.type],
          e.secondaryText ?? "",
          e.route ?? "",
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) continue;
      }
      seenKeys.add(dedupeKey);
      results.push(e);
    }
    results.sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0));
    return results.slice(0, 100);
  }, [index, query, typeFilter]);

  if (!open) return null;

  function buildEntityToken(entity: IndexedEntity, overrideLabel?: string): { token: string; label: string } {
    const cleanLabel = sanitizeRefLabel(overrideLabel ?? (labelDraft.trim() || entity.label));
    if (entity.type === "clip" && entity.secondaryText) {
      const bodyTrimmed = entity.secondaryText.trim();
      const refMatch = /^\[\[ref:([a-z_]+):([^|\]]+)(?:\|([^\]]+))?\]\]$/i.exec(bodyTrimmed);
      if (refMatch) {
        const innerType = refMatch[1].toLowerCase();
        const innerId = refMatch[2].trim();
        const innerLabel = sanitizeRefLabel(refMatch[3] ?? "");
        const chosenLabel = cleanLabel || innerLabel || entity.label;
        return {
          token: chosenLabel ? `[[ref:${innerType}:${innerId}|${chosenLabel}]]` : `[[ref:${innerType}:${innerId}]]`,
          label: chosenLabel || innerId,
        };
      }
      const mdMatch = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/i.exec(bodyTrimmed);
      if (mdMatch) {
        const safeUrl = sanitizeExternalHttpUrl(mdMatch[2]);
        if (safeUrl) {
          const urlLabel = (overrideLabel ?? (labelDraft.trim() || mdMatch[1] || entity.label)).replace(/[[\]]/g, "").trim() || safeUrl;
          return { token: `[${urlLabel}](${safeUrl})`, label: urlLabel };
        }
      }
      const rawUrl = sanitizeExternalHttpUrl(bodyTrimmed);
      if (rawUrl) {
        const urlLabel = (overrideLabel ?? (labelDraft.trim() || entity.label)).replace(/[[\]]/g, "").trim() || rawUrl;
        return { token: `[${urlLabel}](${rawUrl})`, label: urlLabel };
      }
    }
    const token = cleanLabel
      ? `[[ref:${entity.type}:${entity.id}|${cleanLabel}]]`
      : `[[ref:${entity.type}:${entity.id}]]`;
    return { token, label: cleanLabel || entity.label };
  }

  function insertEntity(entity: IndexedEntity, overrideLabel?: string) {
    const { token } = buildEntityToken(entity, overrideLabel);
    onInsert(token);
  }

  async function extractEntityToClipboard(entity: IndexedEntity, overrideLabel?: string) {
    const { token, label } = buildEntityToken(entity, overrideLabel ?? entity.label);
    const res = await addClip(token, { title: label });
    if (res === "duplicate") {
      showToast(`"${label}" link is already at the top of Clipboard`, "info");
    } else if (res === "saved") {
      showToast(`Saved "${label}" link to Clipboard`, "success");
    }
  }

  function handleConfirmResource() {
    if (!selectedEntity) {
      setError("Pick a resource from the list above.");
      return;
    }
    insertEntity(selectedEntity);
  }

  function resolveUrlToken(): { token: string; label: string } | null {
    const trimmed = urlDraft.trim();
    const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : trimmed ? `https://${trimmed}` : "";
    const safeUrl = sanitizeExternalHttpUrl(withProtocol);
    if (!safeUrl) {
      setError("Enter a valid http:// or https:// URL.");
      return null;
    }
    const cleanLabel = (labelDraft.trim() || safeUrl).replace(/[[\]]/g, "");
    return { token: `[${cleanLabel}](${safeUrl})`, label: cleanLabel };
  }

  function handleConfirmUrl(e: React.FormEvent) {
    e.preventDefault();
    const resolved = resolveUrlToken();
    if (!resolved) return;
    onInsert(resolved.token);
  }

  async function handleExtractUrlToClipboard() {
    const resolved = resolveUrlToken();
    if (!resolved) return;
    const res = await addClip(resolved.token, { title: resolved.label });
    if (res === "duplicate") {
      showToast(`"${resolved.label}" link is already at the top of Clipboard`, "info");
    } else if (res === "saved") {
      showToast(`Saved "${resolved.label}" link to Clipboard`, "success");
    }
  }

  const modalNode = (
    <div
      className="modal-backdrop ref-picker-backdrop"
      role="presentation"
      onClick={(e) => {
        if (isScreenLinkExtractActive()) return;
        if (isOrbUiTarget(e.target)) return;
        e.stopPropagation();
        onClose();
      }}
    >
      <div
        className="modal ref-picker-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Insert hypertext link"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="modal-header">
          <span>Insert link</span>
          <button
            type="button"
            className="modal-close-x clickable"
            aria-label="Close insert link"
            onClick={onClose}
          >
            ×
          </button>
        </header>

        <div className="modal-body ref-picker-body">
          <div className="ref-picker-mode-row" role="tablist" aria-label="Link type">
            <button
              type="button"
              role="tab"
              aria-selected={mode === "resource"}
              className={`rem-view-tab clickable${mode === "resource" ? " rem-view-tab-active" : ""}`}
              onClick={() => {
                setMode("resource");
                setError(null);
              }}
            >
              Panga route or item
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "url"}
              className={`rem-view-tab clickable${mode === "url" ? " rem-view-tab-active" : ""}`}
              onClick={() => {
                setMode("url");
                setError(null);
              }}
            >
              Web URL
            </button>
          </div>

          <div className="ref-picker-field">
            <label htmlFor="ref-picker-label">Display text</label>
            <input
              id="ref-picker-label"
              type="text"
              value={labelDraft}
              onChange={(e) => setLabelDraft(e.target.value)}
              placeholder="Word or phrase to link (defaults to item name)"
              {...spellInput}
            />
          </div>

          {mode === "resource" ? (
            <>
              <div className="ref-picker-field">
                <label htmlFor="ref-picker-search">Find apps, tabs, settings, or items</label>
                <input
                  id="ref-picker-search"
                  autoFocus
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search apps, tabs, settings, tasks, notes, folders…"
                  {...spellInput}
                />
              </div>

              <div className="ref-picker-chips" role="group" aria-label="Filter resource type">
                {TYPE_FILTERS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    aria-pressed={typeFilter === f.id}
                    className={`chip-small clickable${typeFilter === f.id ? " chip-active" : ""}`}
                    onClick={() => setTypeFilter(f.id)}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <div className="ref-picker-results" role="listbox" aria-label="Panga resources">
                {loading && <p className="tl-empty">Loading apps, routes, and resources…</p>}
                {!loading && filteredEntities.length === 0 && (
                  <p className="tl-empty">No matching resources found.</p>
                )}
                {!loading &&
                  filteredEntities.map((ent) => {
                    const isSelected =
                      selectedEntity?.id === ent.id &&
                      selectedEntity.type === ent.type &&
                      (selectedEntity.workspaceId ?? "") === (ent.workspaceId ?? "");
                    return (
                      <div
                        key={`${ent.type}:${ent.id}:${ent.workspaceId ?? ""}`}
                        className="ref-picker-row"
                      >
                        <button
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          className={`ref-picker-item clickable${isSelected ? " ref-picker-item-active" : ""}`}
                          onClick={() => {
                            const prevAuto = selectedEntity?.label ?? "";
                            setSelectedEntity(ent);
                            setError(null);
                            if (!initialLabel.trim() && (!labelDraft.trim() || labelDraft.trim() === prevAuto)) {
                              setLabelDraft(ent.label);
                            }
                          }}
                          onDoubleClick={() => insertEntity(ent)}
                        >
                          <span className="ref-picker-item-title">{ent.label}</span>
                          <span className="ref-picker-item-meta">
                            {[ent.workspaceName, TYPE_LABELS[ent.type]].filter(Boolean).join(" · ")}
                            {ent.timestamp ? (
                              <>
                                {" · "}
                                <span className="sk-meta-date">{formatDateTime(ent.timestamp)}</span>
                              </>
                            ) : null}
                          </span>
                        </button>
                        <button
                          type="button"
                          className="btn-secondary btn-small ref-picker-extract-btn clickable"
                          aria-label={`Extract link for ${ent.label} to clipboard`}
                          title="Extract link to clipboard"
                          onClick={() => void extractEntityToClipboard(ent, labelDraft.trim() && isSelected ? labelDraft : ent.label)}
                        >
                          To clip
                        </button>
                      </div>
                    );
                  })}
              </div>

              {error && <p className="form-error" role="alert">{error}</p>}

              <div className="panel-foot-row">
                <button type="button" className="btn-secondary btn-small clickable" onClick={onClose}>
                  Close
                </button>
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  disabled={!selectedEntity}
                  onClick={() => selectedEntity && void extractEntityToClipboard(selectedEntity, labelDraft.trim() || selectedEntity.label)}
                >
                  Extract link to clipboard
                </button>
                <button
                  type="button"
                  className="btn-primary btn-small clickable"
                  disabled={!selectedEntity}
                  onClick={handleConfirmResource}
                >
                  Insert link
                </button>
              </div>
            </>
          ) : (
            <form className="ref-picker-url-form" onSubmit={handleConfirmUrl}>
              <div className="ref-picker-field">
                <label htmlFor="ref-picker-url">URL</label>
                <input
                  id="ref-picker-url"
                  autoFocus
                  type="text"
                  value={urlDraft}
                  onChange={(e) => {
                    setUrlDraft(e.target.value);
                    setError(null);
                  }}
                  placeholder="https://example.com"
                />
              </div>

              {error && <p className="form-error" role="alert">{error}</p>}

              <div className="panel-foot-row">
                <button type="button" className="btn-secondary btn-small clickable" onClick={onClose}>
                  Close
                </button>
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  disabled={!urlDraft.trim()}
                  onClick={() => void handleExtractUrlToClipboard()}
                >
                  Extract link to clipboard
                </button>
                <button
                  type="submit"
                  className="btn-primary btn-small clickable"
                  disabled={!urlDraft.trim()}
                >
                  Insert URL
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modalNode, document.body) : modalNode;
}
