import { useEffect, useRef, useState } from "react";
import type { GreengoColor, GreengoMode, GreengoProblem } from "../../data/db";
import {
  addGreengoCase,
  addGreengoOption,
  analyzeGreengoProblem,
  approveGreengoSuggestion,
  createGreengoProblem,
  deleteGreengoProblem,
  dismissGreengoSuggestion,
  removeGreengoCase,
  removeGreengoOption,
  updateGreengoOption,
} from "../../data/pangaApps";
import { spellCheckInputProps, useSpellCheckEnabled } from "../../data/useSpellCheck";
import { focusComposerSync, publishComposeTarget } from "../orb/orbCompose";
import { isOrbUiTarget } from "../orb/orbUi";
import { descriptorForPangaApp, extractAttr } from "../../data/routeLinkExtractor";
import { showToast } from "../ui";

interface Props {
  problems: GreengoProblem[];
  selectedId: string | null;
  onSelectProblem: (id: string | null) => void;
  composeSignal?: number;
  addOptionSignal?: number;
  analyzeSignal?: number;
  shareSignal?: number;
}

const MODE_LABELS: Record<GreengoMode, string> = {
  yes_no: "Yes / No",
  solutions: "Entire solutions",
  pick_one: "Pick one out of these",
};

function colorLabel(c: GreengoColor): string {
  if (c === "green") return "Green — Go";
  if (c === "red") return "Red — Cut it";
  return "Neutral — Pending";
}

function colorClass(c: GreengoColor): string {
  if (c === "green") return "is-green";
  if (c === "red") return "is-red";
  return "";
}

export default function GreengoPanel({
  problems,
  selectedId,
  onSelectProblem,
  composeSignal,
  addOptionSignal,
  analyzeSignal,
  shareSignal,
}: Props) {
  const { enabled: spellCheckEnabled } = useSpellCheckEnabled();
  const spellInput = spellCheckInputProps(spellCheckEnabled);
  const [creating, setCreating] = useState(problems.length === 0);
  const [statement, setStatement] = useState("");
  const [context, setContext] = useState("");
  const [mode, setMode] = useState<GreengoMode>("solutions");
  const [initialOptionsText, setInitialOptionsText] = useState("");
  const [busy, setBusy] = useState(false);

  const [openOptionId, setOpenOptionId] = useState<string | null>(null);
  const [newOptionTitle, setNewOptionTitle] = useState("");
  const [newOptionSummary, setNewOptionSummary] = useState("");
  const [supportText, setSupportText] = useState("");
  const [denounceText, setDenounceText] = useState("");
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const optionTitleRef = useRef<HTMLInputElement>(null);
  const statementRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (composeSignal && composeSignal > 0) {
      setCreating(true);
      window.setTimeout(() => {
        statementRef.current?.scrollIntoView?.({ behavior: "smooth", block: "center" });
        statementRef.current?.focus();
      }, 0);
    }
  }, [composeSignal]);

  useEffect(() => {
    if (addOptionSignal && addOptionSignal > 0) {
      setCreating(false);
      window.setTimeout(() => {
        focusComposerSync(optionTitleRef.current, { label: "Option title" });
      }, 0);
    }
  }, [addOptionSignal]);

  useEffect(() => {
    if (shareSignal && shareSignal > 0) {
      setShareModalOpen(true);
    }
  }, [shareSignal]);

  const selected = problems.find((p) => p.id === selectedId) ?? problems[0] ?? null;
  const activeOption =
    selected?.options.find((o) => o.id === openOptionId) ?? selected?.options[0] ?? null;

  async function handleCreateProblem(e: React.FormEvent) {
    e.preventDefault();
    if (!statement.trim()) return;
    setBusy(true);
    try {
      const parsedOptions =
        mode === "yes_no"
          ? undefined
          : initialOptionsText
              .split(/\r?\n|,/)
              .map((s) => s.trim())
              .filter(Boolean)
              .map((title) => ({ title }));

      const created = await createGreengoProblem({
        statement,
        context,
        mode,
        options: parsedOptions,
      });
      setStatement("");
      setContext("");
      setInitialOptionsText("");
      setCreating(false);
      onSelectProblem(created.id);
      setOpenOptionId(created.options[0]?.id ?? null);
      showToast("Greengo problem created.", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not create Greengo problem.", "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleAddOption(e: React.FormEvent) {
    e.preventDefault();
    if (!selected || !newOptionTitle.trim()) return;
    setBusy(true);
    try {
      const { option } = await addGreengoOption(selected.id, {
        title: newOptionTitle,
        summary: newOptionSummary,
      });
      setNewOptionTitle("");
      setNewOptionSummary("");
      setOpenOptionId(option.id);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not add option card.", "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleAddCase(side: "support" | "denounce") {
    if (!selected || !activeOption) return;
    const text = side === "support" ? supportText : denounceText;
    if (!text.trim()) return;
    setBusy(true);
    try {
      await addGreengoCase(selected.id, activeOption.id, { side, text });
      if (side === "support") setSupportText("");
      else setDenounceText("");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not add case.", "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleAnalyze(focusOptionId?: string) {
    if (!selected) return;
    setBusy(true);
    try {
      await analyzeGreengoProblem(selected.id, focusOptionId);
      showToast("Greengo AI evaluation updated.", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not run Greengo AI.", "error");
    } finally {
      setBusy(false);
    }
  }

  const analyzeRef = useRef(handleAnalyze);
  analyzeRef.current = handleAnalyze;

  useEffect(() => {
    if (analyzeSignal && analyzeSignal > 0) {
      void analyzeRef.current(activeOption?.id);
    }
  }, [analyzeSignal, activeOption?.id]);

  async function handleDeleteProblem(problem: GreengoProblem) {
    setBusy(true);
    try {
      await deleteGreengoProblem(problem.id);
      if (selectedId === problem.id) onSelectProblem(null);
      showToast("Deleted Greengo problem.", "info");
    } finally {
      setBusy(false);
    }
  }

  async function handleCopySummary(problem: GreengoProblem) {
    const lines = [
      `Greengo Problem: ${problem.statement}`,
      `Mode: ${MODE_LABELS[problem.mode]}`,
      ...problem.options.map((o) => `- ${o.title} [${colorLabel(o.color)}] (${o.cases.length} cases)`),
      problem.verdictExplanation ? `Verdict (${colorLabel(problem.verdictColor)}): ${problem.verdictExplanation}` : "",
    ].filter(Boolean);
    try {
      await navigator.clipboard?.writeText(lines.join("\n"));
      showToast("Copied problem summary to clipboard.", "success");
    } catch {
      showToast("Could not access clipboard.", "error");
    }
  }

  return (
    <section aria-label="Greengo decision studio" className="pa-form-stack">
      <div className="pa-layout-split">
        <aside className="pg-card pa-form-stack" aria-label="Greengo problems list">
          <div className="pa-form-row" style={{ justifyContent: "space-between" }}>
            <strong>Problems ({problems.length})</strong>
            <button
              type="button"
              className="btn-primary btn-small clickable"
              onClick={() => setCreating((v) => !v)}
            >
              {creating ? "Cancel" : "+ New problem"}
            </button>
          </div>

          {problems.length === 0 ? (
            <p className="pg-muted" style={{ margin: 0, fontSize: 13 }}>
              No problem statements yet. Create one to paint options Green (Go) or Red (Cut it).
            </p>
          ) : (
            <div className="pa-sidebar-list">
              {problems.map((p) => {
                const isSelected = selected?.id === p.id;
                const d = descriptorForPangaApp("greengo", { id: p.id, label: p.statement });
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={`pa-list-btn clickable${isSelected ? " pa-list-btn-active" : ""}`}
                    {...extractAttr(d.token, d.label, d.route)}
                    onClick={() => {
                      onSelectProblem(p.id);
                      setOpenOptionId(p.options[0]?.id ?? null);
                      setCreating(false);
                    }}
                  >
                    <span className="pa-list-btn-title">{p.statement}</span>
                    <span className="pa-meta-line">
                      {MODE_LABELS[p.mode]} · {p.options.length} option{p.options.length === 1 ? "" : "s"} ·{" "}
                      {colorLabel(p.verdictColor)}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </aside>

        <div className="pa-form-stack">
          {creating && (
            <form className="pg-card pa-form-stack" onSubmit={(e) => void handleCreateProblem(e)}>
              <h2 style={{ margin: 0, fontSize: 16 }}>New problem statement</h2>
              <input
                ref={statementRef}
                type="text"
                value={statement}
                onFocus={(e) => publishComposeTarget(e.currentTarget, "Problem statement")}
                onChange={(e) => setStatement(e.target.value)}
                placeholder="What problem or choice are you evaluating?"
                aria-label="Problem statement"
                required
                {...spellInput}
              />
              <textarea
                rows={2}
                value={context}
                onFocus={(e) => publishComposeTarget(e.currentTarget, "Problem context")}
                onChange={(e) => setContext(e.target.value)}
                placeholder="Optional constraints, budget, or context…"
                aria-label="Problem context"
                {...spellInput}
              />
              <div className="pa-form-row">
                <label htmlFor="greengo-mode" style={{ fontSize: 13, fontWeight: 600 }}>
                  Option style:
                </label>
                <select
                  id="greengo-mode"
                  value={mode}
                  onChange={(e) => setMode(e.target.value as GreengoMode)}
                >
                  <option value="solutions">Entire solutions</option>
                  <option value="yes_no">Yes / No</option>
                  <option value="pick_one">Pick one out of these</option>
                </select>
              </div>
              {mode !== "yes_no" && (
                <textarea
                  rows={2}
                  value={initialOptionsText}
                  onFocus={(e) => publishComposeTarget(e.currentTarget, "Initial options")}
                  onChange={(e) => setInitialOptionsText(e.target.value)}
                  placeholder="Optional initial option cards (comma or line separated)…"
                  aria-label="Initial options"
                  {...spellInput}
                />
              )}
              <div className="pa-form-row">
                <button type="submit" className="btn-primary btn-small clickable" disabled={busy || !statement.trim()}>
                  Create problem
                </button>
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  onClick={() => setCreating(false)}
                >
                  Close
                </button>
              </div>
            </form>
          )}

          {!selected && !creating && (
            <div className="pg-card">
              <p className="pg-muted" style={{ margin: 0 }}>
                Select a Greengo problem or create a new problem statement to start weighing options.
              </p>
            </div>
          )}

          {selected && (
            <>
              <div className="pg-card pa-form-stack">
                <div className="pa-form-row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
                  <div style={{ flex: 1, minWidth: 200 }}>
                    <div className="pa-meta-line" style={{ marginBottom: 4 }}>
                      {MODE_LABELS[selected.mode]} · Sharing &amp; voting pending user accounts
                    </div>
                    <h2 style={{ margin: 0, fontSize: 18 }}>{selected.statement}</h2>
                    {selected.context && (
                      <p style={{ margin: "6px 0 0", fontSize: 13.5, color: "var(--color-text-muted)" }}>
                        {selected.context}
                      </p>
                    )}
                  </div>
                  <div className="pa-form-row">
                    <button
                      type="button"
                      className="btn-secondary btn-small clickable"
                      onClick={() => setShareModalOpen(true)}
                    >
                      Share &amp; vote
                    </button>
                    <button
                      type="button"
                      className="btn-primary btn-small clickable"
                      disabled={busy || selected.options.length === 0}
                      onClick={() => void handleAnalyze(activeOption?.id)}
                    >
                      Ask AI: Green or Red
                    </button>
                    <button
                      type="button"
                      className="btn-secondary btn-small clickable"
                      disabled={busy}
                      onClick={() => void handleDeleteProblem(selected)}
                    >
                      Delete
                    </button>
                  </div>
                </div>

                <div className={`pa-verdict-box ${colorClass(selected.verdictColor)}`}>
                  <div className="pa-form-row" style={{ justifyContent: "space-between" }}>
                    <span className={`pa-state-label ${colorClass(selected.verdictColor)}`}>
                      Overall: {colorLabel(selected.verdictColor)}
                    </span>
                    {selected.verdictOptionId && (
                      <span className="pa-meta-line">
                        Pick:{" "}
                        <strong>
                          {selected.options.find((o) => o.id === selected.verdictOptionId)?.title ?? ""}
                        </strong>
                      </span>
                    )}
                  </div>
                  <p style={{ margin: 0, fontSize: 13.5 }}>
                    {selected.verdictExplanation ||
                      "Open an option card below to add supporting or denouncing cases, then ask AI for suggestions and an overall Green or Red verdict."}
                  </p>
                </div>
              </div>

              <div className="pg-card pa-form-stack">
                <div className="pa-form-row" style={{ justifyContent: "space-between" }}>
                  <strong>Option cards ({selected.options.length})</strong>
                </div>

                {selected.options.length > 0 && (
                  <div className="pa-options-grid">
                    {selected.options.map((opt) => {
                      const supportCount = opt.cases.filter((c) => c.side === "support").length;
                      const denounceCount = opt.cases.filter((c) => c.side === "denounce").length;
                      const isActive = activeOption?.id === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          className={`pa-option-card clickable ${colorClass(opt.color)}${isActive ? " is-selected" : ""}`}
                          onClick={() => setOpenOptionId(opt.id)}
                        >
                          <div className="pa-form-row" style={{ justifyContent: "space-between", width: "100%" }}>
                            <span className={`pa-state-label ${colorClass(opt.color)}`}>
                              {colorLabel(opt.color)}
                            </span>
                            <span className="pa-meta-line">
                              +{supportCount} / -{denounceCount}
                            </span>
                          </div>
                          <strong style={{ fontSize: 15 }}>{opt.title}</strong>
                          {(opt.aiSummary || opt.summary) && (
                            <span style={{ fontSize: 12.5, color: "var(--color-text-muted)" }}>
                              {opt.aiSummary || opt.summary}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}

                <form className="pa-form-row" onSubmit={(e) => void handleAddOption(e)}>
                  <input
                    ref={optionTitleRef}
                    type="text"
                    value={newOptionTitle}
                    onFocus={(e) => publishComposeTarget(e.currentTarget, "Option title")}
                    onChange={(e) => setNewOptionTitle(e.target.value)}
                    placeholder="Add option card title…"
                    aria-label="New option title"
                    {...spellInput}
                  />
                  <input
                    type="text"
                    value={newOptionSummary}
                    onFocus={(e) => publishComposeTarget(e.currentTarget, "Option summary")}
                    onChange={(e) => setNewOptionSummary(e.target.value)}
                    placeholder="Short summary (optional)"
                    aria-label="New option summary"
                    {...spellInput}
                  />
                  <button
                    type="submit"
                    className="btn-secondary btn-small clickable"
                    disabled={busy || !newOptionTitle.trim()}
                  >
                    + Add option
                  </button>
                </form>
              </div>

              {activeOption && (
                <div className="pg-card pa-form-stack" aria-label={`Option detail: ${activeOption.title}`}>
                  <div className="pa-form-row" style={{ justifyContent: "space-between" }}>
                    <div>
                      <span className="pa-meta-line">Open option card</span>
                      <h3 style={{ margin: "2px 0 0", fontSize: 16 }}>{activeOption.title}</h3>
                    </div>
                    <div className="pa-form-row">
                      <select
                        aria-label="Paint option card color"
                        value={activeOption.color}
                        onChange={(e) =>
                          void updateGreengoOption(selected.id, activeOption.id, {
                            color: e.target.value as GreengoColor,
                          })
                        }
                      >
                        <option value="neutral">Neutral — Pending</option>
                        <option value="green">Green — Go</option>
                        <option value="red">Red — Cut it</option>
                      </select>
                      <button
                        type="button"
                        className="btn-secondary btn-small clickable"
                        disabled={busy}
                        onClick={() => void handleAnalyze(activeOption.id)}
                      >
                        Suggest cases with AI
                      </button>
                      <button
                        type="button"
                        className="btn-secondary btn-small clickable"
                        disabled={busy}
                        onClick={() => void removeGreengoOption(selected.id, activeOption.id)}
                      >
                        Remove option
                      </button>
                    </div>
                  </div>

                  <div className="pa-cases-columns">
                    <div className="pa-case-column">
                      <strong style={{ fontSize: 13.5 }}>Supporting cases (for Go)</strong>
                      <ul className="pa-case-list">
                        {activeOption.cases
                          .filter((c) => c.side === "support")
                          .map((c) => (
                            <li key={c.id} className="pa-case-item">
                              <span>{c.text}</span>
                              <button
                                type="button"
                                className="task-delete-btn"
                                aria-label="Delete supporting case"
                                onClick={() => void removeGreengoCase(selected.id, activeOption.id, c.id)}
                              >
                                ×
                              </button>
                            </li>
                          ))}
                      </ul>
                      <div className="pa-form-row">
                        <input
                          type="text"
                          value={supportText}
                          onFocus={(e) => publishComposeTarget(e.currentTarget, "Supporting case")}
                          onChange={(e) => setSupportText(e.target.value)}
                          placeholder="Add case supporting this option…"
                          aria-label="Supporting case text"
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              void handleAddCase("support");
                            }
                          }}
                          {...spellInput}
                        />
                        <button
                          type="button"
                          className="btn-secondary btn-small clickable"
                          disabled={busy || !supportText.trim()}
                          onClick={() => void handleAddCase("support")}
                        >
                          Add
                        </button>
                      </div>
                    </div>

                    <div className="pa-case-column">
                      <strong style={{ fontSize: 13.5 }}>Denouncing cases (for Cut it)</strong>
                      <ul className="pa-case-list">
                        {activeOption.cases
                          .filter((c) => c.side === "denounce")
                          .map((c) => (
                            <li key={c.id} className="pa-case-item">
                              <span>{c.text}</span>
                              <button
                                type="button"
                                className="task-delete-btn"
                                aria-label="Delete denouncing case"
                                onClick={() => void removeGreengoCase(selected.id, activeOption.id, c.id)}
                              >
                                ×
                              </button>
                            </li>
                          ))}
                      </ul>
                      <div className="pa-form-row">
                        <input
                          type="text"
                          value={denounceText}
                          onFocus={(e) => publishComposeTarget(e.currentTarget, "Denouncing case")}
                          onChange={(e) => setDenounceText(e.target.value)}
                          placeholder="Add case denouncing this option…"
                          aria-label="Denouncing case text"
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              void handleAddCase("denounce");
                            }
                          }}
                          {...spellInput}
                        />
                        <button
                          type="button"
                          className="btn-secondary btn-small clickable"
                          disabled={busy || !denounceText.trim()}
                          onClick={() => void handleAddCase("denounce")}
                        >
                          Add
                        </button>
                      </div>
                    </div>
                  </div>

                  {selected.pendingSuggestions.length > 0 && (
                    <div className="pa-form-stack">
                      <strong style={{ fontSize: 13.5 }}>
                        AI suggested cases awaiting your approval ({selected.pendingSuggestions.length})
                      </strong>
                      {selected.pendingSuggestions.map((sug) => {
                        const targetOpt = selected.options.find((o) => o.id === sug.optionId);
                        return (
                          <div key={sug.id} className="pa-suggestion-item">
                            <div className="pa-meta-line">
                              {targetOpt?.title ?? "Option"} ·{" "}
                              {sug.side === "support" ? "Supporting" : "Denouncing"}
                            </div>
                            <div style={{ fontSize: 13.5 }}>{sug.text}</div>
                            {sug.rationale && (
                              <div className="pa-meta-line">{sug.rationale}</div>
                            )}
                            <div className="pa-form-row">
                              <button
                                type="button"
                                className="btn-primary btn-small clickable"
                                onClick={() => void approveGreengoSuggestion(selected.id, sug.id)}
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                className="btn-secondary btn-small clickable"
                                onClick={() => void dismissGreengoSuggestion(selected.id, sug.id)}
                              >
                                Dismiss
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {shareModalOpen && selected && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Share and vote status"
          onClick={(e) => {
            if (isOrbUiTarget(e.target)) return;
            setShareModalOpen(false);
          }}
        >
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <span>Share &amp; crowd voting</span>
              <button
                type="button"
                className="modal-close-x clickable"
                aria-label="Close share dialog"
                onClick={() => setShareModalOpen(false)}
              >
                ×
              </button>
            </div>
            <div className="modal-body">
              <p style={{ margin: 0, fontSize: 14 }}>
                Live external voting links are currently <strong>pending user profile accounts</strong> in Panga.
                Your problem statement and option cards are safely stored in your local account database.
              </p>
              <p style={{ margin: 0, fontSize: 13, color: "var(--color-text-muted)" }}>
                In the meantime, you can copy a clean text summary of this Greengo problem to share manually or
                use AI analysis on your own cases.
              </p>
              <div className="pa-form-row" style={{ justifyContent: "flex-end" }}>
                <button
                  type="button"
                  className="btn-primary btn-small clickable"
                  onClick={() => {
                    void handleCopySummary(selected);
                    setShareModalOpen(false);
                  }}
                >
                  Copy problem summary
                </button>
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  onClick={() => setShareModalOpen(false)}
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
