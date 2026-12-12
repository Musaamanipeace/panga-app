import { useEffect, useRef, useState } from "react";
import type { SusCase, SusScoreBand, SusSubjectType } from "../../data/db";
import {
  addSusArgument,
  analyzeSusCase,
  approveSusSuggestion,
  createSusCase,
  deleteSusCase,
  dismissSusSuggestion,
  removeSusArgument,
  susScoreBandLabel,
} from "../../data/pangaApps";
import { spellCheckInputProps, useSpellCheckEnabled } from "../../data/useSpellCheck";
import { publishComposeTarget } from "../orb/orbCompose";
import { descriptorForPangaApp, extractAttr } from "../../data/routeLinkExtractor";
import { showToast } from "../ui";

interface Props {
  cases: SusCase[];
  selectedId: string | null;
  onSelectCase: (id: string | null) => void;
  composeSignal?: number;
  analyzeSignal?: number;
}

const SUBJECT_TYPE_LABELS: Record<SusSubjectType, string> = {
  person: "Person",
  product: "Product",
  situation: "Situation",
};

function bandClass(band: SusScoreBand | null): string {
  if (band === "red_flag" || band === "caution") return "is-red";
  if (band === "clear") return "is-blue";
  return "";
}

export default function SusAppPanel({
  cases,
  selectedId,
  onSelectCase,
  composeSignal,
  analyzeSignal,
}: Props) {
  const { enabled: spellCheckEnabled } = useSpellCheckEnabled();
  const spellInput = spellCheckInputProps(spellCheckEnabled);
  const [creating, setCreating] = useState(cases.length === 0);
  const [subject, setSubject] = useState("");
  const [subjectType, setSubjectType] = useState<SusSubjectType>("situation");
  const [claim, setClaim] = useState("");
  const [busy, setBusy] = useState(false);

  const [susArgText, setSusArgText] = useState("");
  const [notSusArgText, setNotSusArgText] = useState("");
  const subjectInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (composeSignal && composeSignal > 0) {
      setCreating(true);
      window.setTimeout(() => {
        subjectInputRef.current?.scrollIntoView?.({ behavior: "smooth", block: "center" });
        subjectInputRef.current?.focus();
      }, 0);
    }
  }, [composeSignal]);

  const selected = cases.find((c) => c.id === selectedId) ?? cases[0] ?? null;

  async function handleCreateCase(e: React.FormEvent) {
    e.preventDefault();
    if (!subject.trim() || !claim.trim()) return;
    setBusy(true);
    try {
      const created = await createSusCase({ subject, subjectType, claim });
      setSubject("");
      setClaim("");
      setCreating(false);
      onSelectCase(created.id);
      showToast("Sus-app case created.", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not create case.", "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleAddArgument(side: "support" | "non_support") {
    if (!selected) return;
    const text = side === "support" ? susArgText : notSusArgText;
    if (!text.trim()) return;
    setBusy(true);
    try {
      await addSusArgument(selected.id, { side, text });
      if (side === "support") setSusArgText("");
      else setNotSusArgText("");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not add argument.", "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleAnalyze() {
    if (!selected) return;
    setBusy(true);
    try {
      await analyzeSusCase(selected.id);
      showToast("Sus-score and AI suggestions updated.", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not analyze Sus case.", "error");
    } finally {
      setBusy(false);
    }
  }

  const analyzeRef = useRef(handleAnalyze);
  analyzeRef.current = handleAnalyze;

  useEffect(() => {
    if (analyzeSignal && analyzeSignal > 0) {
      void analyzeRef.current();
    }
  }, [analyzeSignal]);

  async function handleDeleteCase(item: SusCase) {
    setBusy(true);
    try {
      await deleteSusCase(item.id);
      if (selectedId === item.id) onSelectCase(null);
      showToast("Deleted Sus-app case.", "info");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Sus-app skepticism checker" className="pa-form-stack">
      <div className="pa-layout-split">
        <aside className="pg-card pa-form-stack" aria-label="Sus-app cases list">
          <div className="pa-form-row" style={{ justifyContent: "space-between" }}>
            <strong>Cases ({cases.length})</strong>
            <button
              type="button"
              className="btn-primary btn-small clickable"
              onClick={() => setCreating((v) => !v)}
            >
              {creating ? "Cancel" : "+ New case"}
            </button>
          </div>

          {cases.length === 0 ? (
            <p className="pg-muted" style={{ margin: 0, fontSize: 13 }}>
              Present a case that a person, product, or situation feels sus to weigh arguments and get a Red–Blue score.
            </p>
          ) : (
            <div className="pa-sidebar-list">
              {cases.map((c) => {
                const isSelected = selected?.id === c.id;
                const d = descriptorForPangaApp("sus", { id: c.id, label: c.subject });
                return (
                  <button
                    key={c.id}
                    type="button"
                    className={`pa-list-btn clickable${isSelected ? " pa-list-btn-active" : ""}`}
                    {...extractAttr(d.token, d.label, d.route)}
                    onClick={() => {
                      onSelectCase(c.id);
                      setCreating(false);
                    }}
                  >
                    <span className="pa-list-btn-title">{c.subject}</span>
                    <span className="pa-meta-line">
                      {SUBJECT_TYPE_LABELS[c.subjectType]} ·{" "}
                      {c.susScore !== null ? `Score ${c.susScore}/100` : "Unscored"}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </aside>

        <div className="pa-form-stack">
          {creating && (
            <form className="pg-card pa-form-stack" onSubmit={(e) => void handleCreateCase(e)}>
              <h2 style={{ margin: 0, fontSize: 16 }}>Present a sus case</h2>
              <div className="pa-form-row">
                <input
                  ref={subjectInputRef}
                  type="text"
                  value={subject}
                  onFocus={(e) => publishComposeTarget(e.currentTarget, "Sus subject")}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="Who or what seems sus?"
                  aria-label="Subject name"
                  required
                  {...spellInput}
                />
                <select
                  aria-label="Subject type"
                  value={subjectType}
                  onChange={(e) => setSubjectType(e.target.value as SusSubjectType)}
                >
                  <option value="person">Person</option>
                  <option value="product">Product</option>
                  <option value="situation">Situation</option>
                </select>
              </div>
              <textarea
                rows={2}
                value={claim}
                onFocus={(e) => publishComposeTarget(e.currentTarget, "Sus claim")}
                onChange={(e) => setClaim(e.target.value)}
                placeholder="State the case: why might this be sus?"
                aria-label="Sus claim"
                required
                {...spellInput}
              />
              <div className="pa-form-row">
                <button
                  type="submit"
                  className="btn-primary btn-small clickable"
                  disabled={busy || !subject.trim() || !claim.trim()}
                >
                  Create case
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
                Select a Sus-app case or present a new one to evaluate red flags vs. normal signals.
              </p>
            </div>
          )}

          {selected && (
            <div className="pg-card pa-form-stack">
              <div className="pa-form-row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
                <div style={{ flex: 1, minWidth: 200 }}>
                  <div className="pa-meta-line" style={{ marginBottom: 4 }}>
                    {SUBJECT_TYPE_LABELS[selected.subjectType]}
                  </div>
                  <h2 style={{ margin: 0, fontSize: 18 }}>{selected.subject}</h2>
                  <p style={{ margin: "6px 0 0", fontSize: 14 }}>{selected.claim}</p>
                </div>
                <div className="pa-form-row">
                  <button
                    type="button"
                    className="btn-primary btn-small clickable"
                    disabled={busy}
                    onClick={() => void handleAnalyze()}
                  >
                    Score &amp; suggest with AI
                  </button>
                  <button
                    type="button"
                    className="btn-secondary btn-small clickable"
                    disabled={busy}
                    onClick={() => void handleDeleteCase(selected)}
                  >
                    Delete
                  </button>
                </div>
              </div>

              <div className="pa-verdict-box" aria-label="Sus-score meter">
                <div className="pa-form-row" style={{ justifyContent: "space-between" }}>
                  <div className="pa-form-row" style={{ gap: 10 }}>
                    <span className="pa-sus-score-num">
                      {selected.susScore !== null ? selected.susScore : "—"}
                    </span>
                    <span className={`pa-state-label ${bandClass(selected.scoreBand)}`}>
                      {susScoreBandLabel(selected.scoreBand, selected.susScore)}
                    </span>
                  </div>
                  <span className="pa-meta-line">0 Blue (Not sus) ↔ 100 Red (Red flag)</span>
                </div>
                <div className="pa-sus-meter" role="img" aria-label={`Sus score ${selected.susScore ?? 0} out of 100`}>
                  {selected.susScore !== null && (
                    <div
                      className="pa-sus-marker"
                      style={{ left: `${Math.max(0, Math.min(100, selected.susScore))}%` }}
                    />
                  )}
                </div>
                <p style={{ margin: "4px 0 0", fontSize: 13.5 }}>
                  {selected.reasoning ||
                    "Add supporting ('sus') and non-supporting ('not sus') arguments, then run AI to score and reason it out."}
                </p>
              </div>

              <div className="pa-cases-columns">
                <div className="pa-case-column">
                  <strong style={{ fontSize: 13.5 }}>Supporting arguments (why it is sus)</strong>
                  <ul className="pa-case-list">
                    {selected.arguments
                      .filter((a) => a.side === "support")
                      .map((a) => (
                        <li key={a.id} className="pa-case-item">
                          <span>{a.text}</span>
                          <button
                            type="button"
                            className="task-delete-btn"
                            aria-label="Delete supporting argument"
                            onClick={() => void removeSusArgument(selected.id, a.id)}
                          >
                            ×
                          </button>
                        </li>
                      ))}
                  </ul>
                  <div className="pa-form-row">
                    <input
                      type="text"
                      value={susArgText}
                      onFocus={(e) => publishComposeTarget(e.currentTarget, "Sus argument")}
                      onChange={(e) => setSusArgText(e.target.value)}
                      placeholder="Add red-flag evidence…"
                      aria-label="Supporting sus argument"
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void handleAddArgument("support");
                        }
                      }}
                      {...spellInput}
                    />
                    <button
                      type="button"
                      className="btn-secondary btn-small clickable"
                      disabled={busy || !susArgText.trim()}
                      onClick={() => void handleAddArgument("support")}
                    >
                      Add
                    </button>
                  </div>
                </div>

                <div className="pa-case-column">
                  <strong style={{ fontSize: 13.5 }}>Non-supporting arguments (not so sus)</strong>
                  <ul className="pa-case-list">
                    {selected.arguments
                      .filter((a) => a.side === "non_support")
                      .map((a) => (
                        <li key={a.id} className="pa-case-item">
                          <span>{a.text}</span>
                          <button
                            type="button"
                            className="task-delete-btn"
                            aria-label="Delete non-supporting argument"
                            onClick={() => void removeSusArgument(selected.id, a.id)}
                          >
                            ×
                          </button>
                        </li>
                      ))}
                  </ul>
                  <div className="pa-form-row">
                    <input
                      type="text"
                      value={notSusArgText}
                      onFocus={(e) => publishComposeTarget(e.currentTarget, "Not-sus argument")}
                      onChange={(e) => setNotSusArgText(e.target.value)}
                      placeholder="Add benign explanation…"
                      aria-label="Non-supporting argument"
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void handleAddArgument("non_support");
                        }
                      }}
                      {...spellInput}
                    />
                    <button
                      type="button"
                      className="btn-secondary btn-small clickable"
                      disabled={busy || !notSusArgText.trim()}
                      onClick={() => void handleAddArgument("non_support")}
                    >
                      Add
                    </button>
                  </div>
                </div>
              </div>

              {selected.pendingSuggestions.length > 0 && (
                <div className="pa-form-stack">
                  <strong style={{ fontSize: 13.5 }}>
                    AI suggested arguments awaiting approval ({selected.pendingSuggestions.length})
                  </strong>
                  {selected.pendingSuggestions.map((sug) => (
                    <div key={sug.id} className="pa-suggestion-item">
                      <div className="pa-meta-line">
                        {sug.side === "support" ? "Supporting (Sus)" : "Non-supporting (Not sus)"}
                      </div>
                      <div style={{ fontSize: 13.5 }}>{sug.text}</div>
                      {sug.rationale && <div className="pa-meta-line">{sug.rationale}</div>}
                      <div className="pa-form-row">
                        <button
                          type="button"
                          className="btn-primary btn-small clickable"
                          onClick={() => void approveSusSuggestion(selected.id, sug.id)}
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          className="btn-secondary btn-small clickable"
                          onClick={() => void dismissSusSuggestion(selected.id, sug.id)}
                        >
                          Dismiss
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
