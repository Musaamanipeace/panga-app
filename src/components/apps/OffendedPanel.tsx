import { useEffect, useMemo, useRef, useState } from "react";
import type { OffendedEntry, OffendedSeverity, OffendedStatus } from "../../data/db";
import {
  createOffendedEntry,
  deleteOffendedEntry,
  updateOffendedEntry,
} from "../../data/pangaApps";
import { spellCheckInputProps, useSpellCheckEnabled } from "../../data/useSpellCheck";
import { publishComposeTarget } from "../orb/orbCompose";
import { ProofreadTrigger } from "../ProofreadTrigger";
import { CopyButton, confirmAction, confirmDelete, showToast } from "../ui";
import { BulkActionBar, useMultiSelect } from "../skeleton";
import { descriptorForPangaApp, extractAttr } from "../../data/routeLinkExtractor";

interface Props {
  entries: OffendedEntry[];
  selectedId: string | null;
  onSelectEntry: (id: string | null) => void;
  composeSignal?: number;
  externalFilter?: "all" | OffendedStatus;
}

const SEVERITY_LABELS: Record<OffendedSeverity, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
};

const STATUS_LABELS: Record<OffendedStatus, string> = {
  unresolved: "Unresolved",
  addressed: "Addressed",
  let_go: "Let go",
};

function severityClass(s: OffendedSeverity): string {
  if (s === "high") return "is-red";
  if (s === "low") return "is-blue";
  return "";
}

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export default function OffendedPanel({
  entries,
  selectedId,
  onSelectEntry,
  composeSignal,
  externalFilter,
}: Props) {
  const { enabled: spellCheckEnabled } = useSpellCheckEnabled();
  const spellInput = spellCheckInputProps(spellCheckEnabled);

  const [creating, setCreating] = useState(entries.length === 0);
  const [statusFilter, setStatusFilter] = useState<"all" | OffendedStatus>("all");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);

  // Composer state
  const [person, setPerson] = useState("");
  const [relationship, setRelationship] = useState("");
  const [whatHappened, setWhatHappened] = useState("");
  const [impact, setImpact] = useState("");
  const [occurredOn, setOccurredOn] = useState(todayIsoDate);
  const [severity, setSeverity] = useState<OffendedSeverity>("medium");
  const [status, setStatus] = useState<OffendedStatus>("unresolved");
  const personInputRef = useRef<HTMLInputElement>(null);

  // Detail editing state
  const [editing, setEditing] = useState(false);
  const [editPerson, setEditPerson] = useState("");
  const [editRelationship, setEditRelationship] = useState("");
  const [editWhatHappened, setEditWhatHappened] = useState("");
  const [editImpact, setEditImpact] = useState("");
  const [editOccurredOn, setEditOccurredOn] = useState("");
  const [editSeverity, setEditSeverity] = useState<OffendedSeverity>("medium");
  const [editStatus, setEditStatus] = useState<OffendedStatus>("unresolved");
  const [editResolutionNotes, setEditResolutionNotes] = useState("");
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

  useEffect(() => {
    if (composeSignal && composeSignal > 0) {
      setCreating(true);
      setEditing(false);
      window.setTimeout(() => {
        personInputRef.current?.scrollIntoView?.({ behavior: "smooth", block: "center" });
        personInputRef.current?.focus();
      }, 0);
    }
  }, [composeSignal]);

  useEffect(() => {
    if (externalFilter) {
      setStatusFilter(externalFilter);
    }
  }, [externalFilter]);

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter((e) => {
      if (statusFilter !== "all" && e.status !== statusFilter) return false;
      if (!q) return true;
      return (
        e.person.toLowerCase().includes(q) ||
        e.whatHappened.toLowerCase().includes(q) ||
        (e.relationship ?? "").toLowerCase().includes(q) ||
        (e.impact ?? "").toLowerCase().includes(q) ||
        (e.resolutionNotes ?? "").toLowerCase().includes(q)
      );
    });
  }, [entries, statusFilter, search]);

  const visibleSelectKeys = useMemo(() => filteredEntries.map((e) => e.id), [filteredEntries]);
  const selectedBulkEntries = useMemo(
    () => filteredEntries.filter((e) => selectedKeys.has(e.id)),
    [filteredEntries, selectedKeys]
  );
  const allVisibleSelected =
    visibleSelectKeys.length > 0 && visibleSelectKeys.every((k) => selectedKeys.has(k));

  async function handleBulkStatus(nextStatus: OffendedStatus) {
    if (selectedBulkEntries.length === 0 || bulkBusy) return;
    setBulkBusy(true);
    try {
      for (const entry of selectedBulkEntries) {
        await updateOffendedEntry(entry.id, { status: nextStatus });
      }
      const count = selectedBulkEntries.length;
      exitSelectMode();
      showToast(`Marked ${count} ${count === 1 ? "entry" : "entries"} as ${STATUS_LABELS[nextStatus]}.`, "success");
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleBulkDelete() {
    if (selectedBulkEntries.length === 0 || bulkBusy) return;
    const count = selectedBulkEntries.length;
    if (
      !(await confirmAction({
        title: `Delete ${count} selected offended ${count === 1 ? "entry" : "entries"}?`,
        message: "Selected entries will be removed from your log.",
        confirmLabel: "Delete all",
        danger: true,
      }))
    ) {
      return;
    }
    setBulkBusy(true);
    try {
      for (const entry of selectedBulkEntries) {
        await deleteOffendedEntry(entry.id);
        if (selectedId === entry.id) onSelectEntry(null);
      }
      exitSelectMode();
      showToast(`Deleted ${count} offended ${count === 1 ? "entry" : "entries"}.`, "info");
    } finally {
      setBulkBusy(false);
    }
  }

  const selected =
    filteredEntries.find((e) => e.id === selectedId) ??
    entries.find((e) => e.id === selectedId) ??
    filteredEntries[0] ??
    null;

  useEffect(() => {
    setEditing(false);
  }, [selected?.id]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!person.trim() || !whatHappened.trim()) return;
    setBusy(true);
    try {
      const created = await createOffendedEntry({
        person,
        relationship,
        whatHappened,
        impact,
        occurredOn,
        severity,
        status,
      });
      setPerson("");
      setRelationship("");
      setWhatHappened("");
      setImpact("");
      setOccurredOn(todayIsoDate());
      setSeverity("medium");
      setStatus("unresolved");
      setCreating(false);
      onSelectEntry(created.id);
      showToast(`Recorded entry for ${created.person}.`, "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not save entry.", "error");
    } finally {
      setBusy(false);
    }
  }

  function startEdit(entry: OffendedEntry) {
    setEditPerson(entry.person);
    setEditRelationship(entry.relationship ?? "");
    setEditWhatHappened(entry.whatHappened);
    setEditImpact(entry.impact ?? "");
    setEditOccurredOn(entry.occurredOn);
    setEditSeverity(entry.severity);
    setEditStatus(entry.status);
    setEditResolutionNotes(entry.resolutionNotes ?? "");
    setEditing(true);
  }

  async function saveEdit(entry: OffendedEntry) {
    if (!editPerson.trim() || !editWhatHappened.trim()) {
      showToast("Person and what happened cannot be empty.", "error");
      return;
    }
    setBusy(true);
    try {
      await updateOffendedEntry(entry.id, {
        person: editPerson,
        relationship: editRelationship,
        whatHappened: editWhatHappened,
        impact: editImpact,
        occurredOn: editOccurredOn,
        severity: editSeverity,
        status: editStatus,
        resolutionNotes: editResolutionNotes,
      });
      setEditing(false);
      showToast("Entry updated.", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not update entry.", "error");
    } finally {
      setBusy(false);
    }
  }

  async function setEntryStatus(entry: OffendedEntry, nextStatus: OffendedStatus) {
    setBusy(true);
    try {
      await updateOffendedEntry(entry.id, { status: nextStatus });
      showToast(`Marked as ${STATUS_LABELS[nextStatus]}.`, "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not update status.", "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(entry: OffendedEntry) {
    if (!(await confirmDelete({ kind: "offended entry", name: entry.person }))) return;
    setBusy(true);
    try {
      await deleteOffendedEntry(entry.id);
      if (selectedId === entry.id) onSelectEntry(null);
      showToast(`Deleted entry for ${entry.person}.`, "info");
    } finally {
      setBusy(false);
    }
  }

  const counts = useMemo(() => {
    let unresolved = 0;
    let addressed = 0;
    let letGo = 0;
    for (const item of entries) {
      if (item.status === "unresolved") unresolved++;
      else if (item.status === "addressed") addressed++;
      else letGo++;
    }
    return { all: entries.length, unresolved, addressed, let_go: letGo };
  }, [entries]);

  return (
    <section aria-label="Offended log" className="pa-form-stack">
      <div className="pa-layout-split">
        <aside className="pg-card pa-form-stack" aria-label="People who offended you">
          <div className="pa-form-row" style={{ justifyContent: "space-between" }}>
            <strong>Offended ({entries.length})</strong>
            <div className="pa-form-row" style={{ gap: 6 }}>
              {filteredEntries.length > 0 && (
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  onClick={() => (selectMode ? exitSelectMode() : enterSelectMode())}
                >
                  {selectMode ? "Done selecting" : "Select"}
                </button>
              )}
              <button
                type="button"
                className="btn-primary btn-small clickable"
                aria-expanded={creating}
                onClick={() => setCreating((v) => !v)}
              >
                {creating ? "Close" : "+ Log person"}
              </button>
            </div>
          </div>

          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onFocus={(e) => publishComposeTarget(e.currentTarget, "Search offended log")}
            placeholder="Filter by person or what happened…"
            aria-label="Filter offended entries"
            {...spellInput}
          />

          <div className="pa-form-row" role="group" aria-label="Filter offended status" style={{ gap: 6 }}>
            {(["all", "unresolved", "addressed", "let_go"] as const).map((f) => {
              const active = statusFilter === f;
              const label =
                f === "all"
                  ? `All (${counts.all})`
                  : `${STATUS_LABELS[f]} (${counts[f]})`;
              return (
                <button
                  key={f}
                  type="button"
                  aria-pressed={active}
                  className={`chip-small clickable${active ? " chip-active" : ""}`}
                  onClick={() => setStatusFilter(f)}
                >
                  {label}
                </button>
              );
            })}
          </div>

          {filteredEntries.length === 0 ? (
            <p className="pg-muted" style={{ margin: 0, fontSize: 13 }}>
              {entries.length === 0
                ? "Keep track of who offended you and what they did so patterns are never forgotten."
                : "No entries match your current filter."}
            </p>
          ) : (
            <div className="pa-sidebar-list">
              {filteredEntries.map((item) => {
                const isActiveRow = selected?.id === item.id;
                const d = descriptorForPangaApp("offended", { id: item.id, label: item.person });
                return (
                  <div
                    key={item.id}
                    style={{ display: "flex", alignItems: "center", gap: 8 }}
                  >
                    {selectMode && (
                      <input
                        type="checkbox"
                        className="sk-select-checkbox"
                        checked={isSelected(item.id)}
                        aria-label={`Select ${item.person}`}
                        onChange={() => toggleKey(item.id)}
                      />
                    )}
                    <button
                      type="button"
                      className={`pa-list-btn clickable${isActiveRow ? " pa-list-btn-active" : ""}`}
                      style={{ flex: 1 }}
                      {...extractAttr(d.token, d.label, d.route)}
                      onClick={() => {
                        if (selectMode) {
                          toggleKey(item.id);
                          return;
                        }
                        onSelectEntry(item.id);
                        setCreating(false);
                      }}
                    >
                      <span className="pa-list-btn-title">{item.person}</span>
                      <span className="pa-meta-line">
                        {STATUS_LABELS[item.status]} · {SEVERITY_LABELS[item.severity]} · {item.occurredOn}
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </aside>

        <div className="pa-form-stack">
          {creating && (
            <form className="pg-card pa-form-stack" onSubmit={(e) => void handleCreate(e)}>
              <div className="panel-head-row">
                <h2 style={{ margin: 0, fontSize: 16 }}>Log an offense</h2>
                <button
                  type="button"
                  className="modal-close-x clickable"
                  aria-label="Close new offended form"
                  onClick={() => setCreating(false)}
                >
                  ×
                </button>
              </div>
              <div className="pa-form-row">
                <input
                  ref={personInputRef}
                  type="text"
                  value={person}
                  onFocus={(e) => publishComposeTarget(e.currentTarget, "Person")}
                  onChange={(e) => setPerson(e.target.value)}
                  placeholder="Who offended you?"
                  aria-label="Person who offended you"
                  required
                  {...spellInput}
                />
                <input
                  type="text"
                  value={relationship}
                  onFocus={(e) => publishComposeTarget(e.currentTarget, "Relationship")}
                  onChange={(e) => setRelationship(e.target.value)}
                  placeholder="Relationship / role (e.g. coworker, friend)"
                  aria-label="Relationship"
                  {...spellInput}
                />
              </div>
              <textarea
                rows={3}
                value={whatHappened}
                onFocus={(e) => publishComposeTarget(e.currentTarget, "What happened")}
                onChange={(e) => setWhatHappened(e.target.value)}
                placeholder="What did they do or how did they offend you?"
                aria-label="What they did"
                required
                {...spellInput}
              />
              <textarea
                rows={2}
                value={impact}
                onFocus={(e) => publishComposeTarget(e.currentTarget, "Impact or boundary")}
                onChange={(e) => setImpact(e.target.value)}
                placeholder="Optional: how it affected you or boundary moving forward…"
                aria-label="Impact or boundary"
                {...spellInput}
              />
              <div className="pa-form-row">
                <label style={{ fontSize: 13 }}>
                  Date:{" "}
                  <input
                    type="date"
                    value={occurredOn}
                    onChange={(e) => setOccurredOn(e.target.value)}
                    aria-label="Date occurred"
                  />
                </label>
                <label style={{ fontSize: 13 }}>
                  Severity:{" "}
                  <select
                    value={severity}
                    onChange={(e) => setSeverity(e.target.value as OffendedSeverity)}
                    aria-label="Severity"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                  </select>
                </label>
                <label style={{ fontSize: 13 }}>
                  Status:{" "}
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as OffendedStatus)}
                    aria-label="Initial status"
                  >
                    <option value="unresolved">Unresolved</option>
                    <option value="addressed">Addressed</option>
                    <option value="let_go">Let go</option>
                  </select>
                </label>
              </div>
              <div className="panel-foot-row" style={{ justifyContent: "space-between" }}>
                <div>
                  {whatHappened.trim() && (
                    <ProofreadTrigger value={whatHappened} onApply={setWhatHappened} />
                  )}
                </div>
                <div className="pa-form-row">
                  <button
                    type="button"
                    className="btn-secondary btn-small clickable"
                    onClick={() => setCreating(false)}
                  >
                    Close
                  </button>
                  <button
                    type="submit"
                    className="btn-primary btn-small clickable"
                    disabled={busy || !person.trim() || !whatHappened.trim()}
                  >
                    Save entry
                  </button>
                </div>
              </div>
            </form>
          )}

          {!selected && !creating && (
            <div className="pg-card">
              <p className="pg-muted" style={{ margin: 0 }}>
                Select a person on the left or log someone who offended you to keep a clear record.
              </p>
            </div>
          )}

          {selected && (
            <div className="pg-card pa-form-stack">
              {editing ? (
                <form
                  className="pa-form-stack"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void saveEdit(selected);
                  }}
                >
                  <div className="panel-head-row">
                    <h2 style={{ margin: 0, fontSize: 17 }}>Edit offended entry</h2>
                    <button
                      type="button"
                      className="modal-close-x clickable"
                      aria-label="Close edit"
                      onClick={() => setEditing(false)}
                    >
                      ×
                    </button>
                  </div>
                  <div className="pa-form-row">
                    <input
                      type="text"
                      value={editPerson}
                      onFocus={(e) =>
                        publishComposeTarget(e.currentTarget, "Person", {
                          onSave: () => void saveEdit(selected),
                        })
                      }
                      onChange={(e) => setEditPerson(e.target.value)}
                      placeholder="Person"
                      aria-label="Edit person"
                      required
                      {...spellInput}
                    />
                    <input
                      type="text"
                      value={editRelationship}
                      onFocus={(e) =>
                        publishComposeTarget(e.currentTarget, "Relationship", {
                          onSave: () => void saveEdit(selected),
                        })
                      }
                      onChange={(e) => setEditRelationship(e.target.value)}
                      placeholder="Relationship"
                      aria-label="Edit relationship"
                      {...spellInput}
                    />
                  </div>
                  <textarea
                    rows={3}
                    value={editWhatHappened}
                    onFocus={(e) =>
                      publishComposeTarget(e.currentTarget, "What happened", {
                        onSave: () => void saveEdit(selected),
                      })
                    }
                    onChange={(e) => setEditWhatHappened(e.target.value)}
                    placeholder="What happened"
                    aria-label="Edit what happened"
                    required
                    {...spellInput}
                  />
                  <textarea
                    rows={2}
                    value={editImpact}
                    onFocus={(e) =>
                      publishComposeTarget(e.currentTarget, "Impact or boundary", {
                        onSave: () => void saveEdit(selected),
                      })
                    }
                    onChange={(e) => setEditImpact(e.target.value)}
                    placeholder="Impact or boundary"
                    aria-label="Edit impact"
                    {...spellInput}
                  />
                  <textarea
                    rows={2}
                    value={editResolutionNotes}
                    onFocus={(e) =>
                      publishComposeTarget(e.currentTarget, "Resolution notes", {
                        onSave: () => void saveEdit(selected),
                      })
                    }
                    onChange={(e) => setEditResolutionNotes(e.target.value)}
                    placeholder="Resolution / apology / follow-up notes…"
                    aria-label="Resolution notes"
                    {...spellInput}
                  />
                  <div className="pa-form-row">
                    <input
                      type="date"
                      value={editOccurredOn}
                      onChange={(e) => setEditOccurredOn(e.target.value)}
                      aria-label="Edit date"
                    />
                    <select
                      value={editSeverity}
                      onChange={(e) => setEditSeverity(e.target.value as OffendedSeverity)}
                      aria-label="Edit severity"
                    >
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                    </select>
                    <select
                      value={editStatus}
                      onChange={(e) => setEditStatus(e.target.value as OffendedStatus)}
                      aria-label="Edit status"
                    >
                      <option value="unresolved">Unresolved</option>
                      <option value="addressed">Addressed</option>
                      <option value="let_go">Let go</option>
                    </select>
                  </div>
                  <div className="panel-foot-row">
                    <button
                      type="button"
                      className="btn-secondary btn-small clickable"
                      onClick={() => setEditing(false)}
                    >
                      Close
                    </button>
                    <button
                      type="submit"
                      className="btn-primary btn-small clickable"
                      disabled={busy}
                    >
                      Save changes
                    </button>
                  </div>
                </form>
              ) : (
                <>
                  <div className="pa-form-row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
                    <div style={{ flex: 1, minWidth: 200 }}>
                      <div className="pa-meta-line" style={{ marginBottom: 4 }}>
                        {[selected.relationship, selected.occurredOn].filter(Boolean).join(" · ")}
                      </div>
                      <h2 style={{ margin: 0, fontSize: 19 }}>{selected.person}</h2>
                      <div className="pa-form-row" style={{ marginTop: 8, gap: 8 }}>
                        <span className={`pa-state-label ${severityClass(selected.severity)}`}>
                          Severity: {SEVERITY_LABELS[selected.severity]}
                        </span>
                        <span className="pa-state-label">
                          {STATUS_LABELS[selected.status]}
                        </span>
                      </div>
                    </div>
                    <div className="pa-form-row">
                      <CopyButton
                        text={`${selected.person} (${selected.occurredOn}): ${selected.whatHappened}${selected.impact ? `\nImpact: ${selected.impact}` : ""}`}
                        tooltip="Copy entry"
                      />
                      <button
                        type="button"
                        className="btn-secondary btn-small clickable"
                        onClick={() => startEdit(selected)}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="btn-secondary btn-small clickable tl-danger"
                        disabled={busy}
                        onClick={() => void handleDelete(selected)}
                      >
                        Delete
                      </button>
                    </div>
                  </div>

                  <div className="pa-verdict-box">
                    <strong style={{ fontSize: 13 }}>What happened</strong>
                    <p style={{ margin: "4px 0 0", fontSize: 14, whiteSpace: "pre-wrap" }}>
                      {selected.whatHappened}
                    </p>
                    {selected.impact && (
                      <>
                        <strong style={{ fontSize: 13, marginTop: 10, display: "block" }}>
                          Impact &amp; boundary
                        </strong>
                        <p style={{ margin: "4px 0 0", fontSize: 13.5, color: "var(--color-text-muted)", whiteSpace: "pre-wrap" }}>
                          {selected.impact}
                        </p>
                      </>
                    )}
                    {selected.resolutionNotes && (
                      <>
                        <strong style={{ fontSize: 13, marginTop: 10, display: "block" }}>
                          Resolution notes
                        </strong>
                        <p style={{ margin: "4px 0 0", fontSize: 13.5, color: "var(--color-text-muted)", whiteSpace: "pre-wrap" }}>
                          {selected.resolutionNotes}
                        </p>
                      </>
                    )}
                  </div>

                  <div className="pa-form-row" style={{ gap: 8 }}>
                    {selected.status !== "addressed" && (
                      <button
                        type="button"
                        className="btn-secondary btn-small clickable"
                        disabled={busy}
                        onClick={() => void setEntryStatus(selected, "addressed")}
                      >
                        Mark addressed
                      </button>
                    )}
                    {selected.status !== "let_go" && (
                      <button
                        type="button"
                        className="btn-secondary btn-small clickable"
                        disabled={busy}
                        onClick={() => void setEntryStatus(selected, "let_go")}
                      >
                        Let go
                      </button>
                    )}
                    {selected.status !== "unresolved" && (
                      <button
                        type="button"
                        className="btn-secondary btn-small clickable"
                        disabled={busy}
                        onClick={() => void setEntryStatus(selected, "unresolved")}
                      >
                        Reopen unresolved
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      <BulkActionBar
        open={selectMode}
        selectedCount={selectedBulkEntries.length}
        totalVisibleCount={visibleSelectKeys.length}
        allSelected={allVisibleSelected}
        hasBottomBar={false}
        busy={bulkBusy}
        onToggleSelectAll={() =>
          allVisibleSelected ? clearSelection() : selectAllKeys(visibleSelectKeys)
        }
        onDone={exitSelectMode}
        primaryActions={[
          {
            id: "addressed",
            label: "Addressed",
            onSelect: () => handleBulkStatus("addressed"),
          },
          {
            id: "delete",
            label: "Delete",
            danger: true,
            onSelect: handleBulkDelete,
          },
        ]}
        moreActions={[
          {
            id: "let-go",
            label: "Let go",
            onSelect: () => handleBulkStatus("let_go"),
          },
          {
            id: "unresolved",
            label: "Reopen unresolved",
            onSelect: () => handleBulkStatus("unresolved"),
          },
        ]}
      />
    </section>
  );
}
