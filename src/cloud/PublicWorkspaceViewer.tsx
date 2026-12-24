// src/cloud/PublicWorkspaceViewer.tsx
// Lazy-loaded read-only viewer for a public or unlisted workspace bundle, with:
// - Save to a brand new local workspace (category checkboxes, reminders unticked by default, start date)
// - Comments below content (oldest first, cursor paging, <= 500 chars, delete own / post-owner delete)
// - Report button on both the post and individual comments
// - Safe text rendering and http/https/mailto link domain enforcement only.

import { useCallback, useEffect, useState } from "react";
import { getProfileInitials } from "../utils/profileUtils";
import { showErrorToast, useLoadingBorderSignal } from "../components/ui";
import { reportUserError } from "../utils/userMessages";
import {
  isPublicPostSaved,
  setPublicPostSaved,
} from "../data/accountSettings";
import {
  createComment,
  deleteComment,
  downloadPublicBundle,
  listComments,
  submitReport,
} from "./peopleApi";
import { savePublicBundleAsNewWorkspace } from "./publicBundle";
import {
  formatCountsSummary,
  formatShortRelativeDate,
  getAvatarPublicUrl,
  getPublicLinkDomain,
  isSafePublicUrl,
} from "./publicSafety";
import {
  ALL_BUNDLE_CATEGORIES,
  BUNDLE_CATEGORY_LABELS,
  MAX_COMMENT_LEN,
  MAX_REPORT_REASON_LEN,
  type BundleCategory,
  type PublicBundle,
  type PublicCommentRow,
  type PublicPostSummary,
} from "./publicTypes";
import { useCloudSyncSnapshot } from "./useCloudSync";
import ManageDialog from "../components/skeleton/ManageDialog";
import { showToast } from "../components/ui";

interface Props {
  open: boolean;
  post: PublicPostSummary;
  onClose: () => void;
  onSavedStateChange?: () => void;
}

function getRowLabel(row: Record<string, unknown>, fallbacks: string[]): string {
  for (const key of fallbacks) {
    const val = row[key];
    if (typeof val === "string" && val.trim()) return val.trim();
  }
  return "";
}

function renderAvatar(name: string, path: string | null | undefined, size = 28) {
  const url = getAvatarPublicUrl(path);
  if (url) {
    return (
      <img
        src={url}
        alt={name}
        width={size}
        height={size}
        style={{ width: size, height: size, borderRadius: "50%", objectFit: "cover", flexShrink: 0 }}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        borderRadius: "50%",
        background: "var(--color-surface-elevated, var(--color-border))",
        color: "var(--color-text)",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        fontSize: Math.max(11, Math.floor(size * 0.4)),
        fontWeight: 700,
        flexShrink: 0,
      }}
    >
      {getProfileInitials(name)}
    </span>
  );
}

export default function PublicWorkspaceViewer({
  open,
  post,
  onClose,
  onSavedStateChange,
}: Props) {
  const cloud = useCloudSyncSnapshot();
  const [bundle, setBundle] = useState<PublicBundle | null>(null);
  const [loadingBundle, setLoadingBundle] = useState(true);
  const [bundleError, setBundleError] = useState<string | null>(null);
  const [saved, setSaved] = useState(() => isPublicPostSaved(post.id));

  // Save-to-workspace dialog state
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [saveTitle, setSaveTitle] = useState(post.title);
  const [saveCats, setSaveCats] = useState<Set<BundleCategory>>(new Set());
  const [reminderStartDate, setReminderStartDate] = useState("");
  const [savingWs, setSavingWs] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Comments state
  const [comments, setComments] = useState<PublicCommentRow[]>([]);
  const [loadingComments, setLoadingComments] = useState(false);
  useLoadingBorderSignal(open && (loadingBundle || loadingComments));
  const [hasMoreComments, setHasMoreComments] = useState(false);
  const [commentDraft, setCommentDraft] = useState("");
  const [postingComment, setPostingComment] = useState(false);
  const [commentError, setCommentError] = useState<string | null>(null);

  // Report state
  const [reportTarget, setReportTarget] = useState<{ kind: "post" | "comment"; id: string } | null>(null);
  const [reportReason, setReportReason] = useState("");
  const [submittingReport, setSubmittingReport] = useState(false);

  const isPublicPost = (post.visibility ?? "public") === "public";
  const currentUid = cloud.user?.id ?? null;
  const isPostOwner = Boolean(currentUid && currentUid === post.owner_id);

  useEffect(() => {
    setSaved(isPublicPostSaved(post.id));
    setSaveTitle(post.title);
  }, [post.id, post.title]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoadingBundle(true);
    setBundleError(null);
    void downloadPublicBundle(post.bundle_path)
      .then((b) => {
        if (cancelled) return;
        setBundle(b);
        const available = new Set<BundleCategory>();
        for (const cat of ALL_BUNDLE_CATEGORIES) {
          // Reminders are unticked by default per Stage G plan.
          if (cat === "reminders") continue;
          const arr = b[cat] as unknown[] | undefined;
          if (Array.isArray(arr) && arr.length > 0) available.add(cat);
        }
        setSaveCats(available);
      })
      .catch((err) => {
        if (!cancelled) setBundleError(err instanceof Error ? err.message : "Could not load workspace.");
      })
      .finally(() => {
        if (!cancelled) setLoadingBundle(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, post.bundle_path]);

  const loadCommentsPage = useCallback(
    async (afterCreatedAt?: string | null) => {
      if (!isPublicPost) return;
      setLoadingComments(true);
      setCommentError(null);
      try {
        const rows = await listComments(post.id, { afterCreatedAt, limit: 20 });
        setComments((prev) => (afterCreatedAt ? [...prev, ...rows] : rows));
        setHasMoreComments(rows.length === 20);
      } catch (err) {
        setCommentError(reportUserError(err, { action: "load comments", area: "cloud", scope: "PublicWorkspaceViewer.loadComments" }));
      } finally {
        setLoadingComments(false);
      }
    },
    [isPublicPost, post.id],
  );

  useEffect(() => {
    if (open && isPublicPost) {
      void loadCommentsPage(null);
    }
  }, [open, isPublicPost, loadCommentsPage]);

  async function handleConfirmSaveWorkspace(e: React.FormEvent) {
    e.preventDefault();
    if (!bundle) return;
    if (saveCats.size === 0) {
      setSaveError("Select at least one category to save.");
      return;
    }
    setSavingWs(true);
    setSaveError(null);
    try {
      const res = await savePublicBundleAsNewWorkspace(
        bundle,
        saveTitle,
        Array.from(saveCats),
        saveCats.has("reminders") && reminderStartDate ? reminderStartDate : null,
      );
      setPublicPostSaved(post.id, true);
      setSaved(true);
      setSaveDialogOpen(false);
      onSavedStateChange?.();
      showToast(`Saved as "${res.name}"`, "success");
    } catch (err) {
      setSaveError(reportUserError(err, { action: "save this workspace", area: "storage", scope: "PublicWorkspaceViewer.save" }));
    } finally {
      setSavingWs(false);
    }
  }

  async function handlePostComment(e: React.FormEvent) {
    e.preventDefault();
    if (!cloud.user) {
      setCommentError("Sign in under Settings → Account to comment.");
      return;
    }
    const clean = commentDraft.trim();
    if (!clean) return;
    setPostingComment(true);
    setCommentError(null);
    try {
      const row = await createComment(post.id, clean);
      setComments((prev) => [...prev, row]);
      setCommentDraft("");
    } catch (err) {
      setCommentError(reportUserError(err, { action: "post your comment", area: "cloud", scope: "PublicWorkspaceViewer.comment" }));
    } finally {
      setPostingComment(false);
    }
  }

  async function handleDeleteComment(commentId: string) {
    setCommentError(null);
    try {
      await deleteComment(commentId);
      setComments((prev) => prev.filter((c) => c.id !== commentId));
    } catch (err) {
      setCommentError(reportUserError(err, { action: "delete that comment", area: "cloud", scope: "PublicWorkspaceViewer.deleteComment" }));
    }
  }

  async function handleSubmitReport(e: React.FormEvent) {
    e.preventDefault();
    if (!reportTarget) return;
    if (!cloud.user) {
      showToast("Sign in to submit a report.", "info");
      setReportTarget(null);
      return;
    }
    setSubmittingReport(true);
    try {
      await submitReport({
        workspaceId: reportTarget.kind === "post" ? reportTarget.id : undefined,
        commentId: reportTarget.kind === "comment" ? reportTarget.id : undefined,
        reason: reportReason,
      });
      setReportTarget(null);
      setReportReason("");
      showToast("Report submitted.", "success");
    } catch (err) {
      showErrorToast(err, { action: "submit that report", area: "cloud", scope: "PublicWorkspaceViewer.report" });
    } finally {
      setSubmittingReport(false);
    }
  }

  const countsLine = formatCountsSummary(post.counts);

  function renderCategoryPreview(cat: BundleCategory) {
    const items = bundle?.[cat];
    if (!Array.isArray(items) || items.length === 0) return null;
    return (
      <section key={cat} style={{ marginTop: 14 }}>
        <h4 style={{ margin: "0 0 6px", fontSize: 14 }}>
          {BUNDLE_CATEGORY_LABELS[cat]} ({items.length})
        </h4>
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {items.slice(0, 50).map((row, idx) => {
            if (cat === "links") {
              const title = getRowLabel(row, ["title", "name", "url"]);
              const safeHref = isSafePublicUrl(row.url);
              const domain = safeHref ? getPublicLinkDomain(safeHref) : "";
              return (
                <div
                  key={idx}
                  style={{
                    padding: "8px 10px",
                    border: "1px solid var(--color-border)",
                    borderRadius: 8,
                    fontSize: 13,
                  }}
                >
                  {safeHref ? (
                    <a
                      href={safeHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ color: "var(--color-accent-primary, inherit)", fontWeight: 600, textDecoration: "underline" }}
                    >
                      {title || domain}
                    </a>
                  ) : (
                    <strong>{title || "Link"}</strong>
                  )}
                  {domain && (
                    <div style={{ fontSize: 12, color: "var(--color-text-muted)" }}>{domain}</div>
                  )}
                </div>
              );
            }
            if (cat === "vocabulary") {
              const word = getRowLabel(row, ["word", "term"]);
              const meaning = getRowLabel(row, ["meaning", "definition", "customMeaning"]);
              return (
                <div
                  key={idx}
                  style={{
                    padding: "8px 10px",
                    border: "1px solid var(--color-border)",
                    borderRadius: 8,
                    fontSize: 13,
                  }}
                >
                  <strong>{word || "Word"}</strong>
                  {meaning && <div style={{ color: "var(--color-text-muted)" }}>{meaning}</div>}
                </div>
              );
            }
            const title = getRowLabel(row, ["title", "name", "word", "subject", "summary", "text", "content"]);
            const detail = getRowLabel(row, ["body", "content", "text", "description", "notes", "summary"]);
            const showDetail = detail && detail !== title;
            return (
              <div
                key={idx}
                style={{
                  padding: "8px 10px",
                  border: "1px solid var(--color-border)",
                  borderRadius: 8,
                  fontSize: 13,
                }}
              >
                <div style={{ fontWeight: 600 }}>{title || "Untitled item"}</div>
                {showDetail && (
                  <div style={{ fontSize: 12, color: "var(--color-text-muted)", whiteSpace: "pre-wrap", marginTop: 2 }}>
                    {detail.slice(0, 400)}
                  </div>
                )}
              </div>
            );
          })}
          {items.length > 50 && (
            <div style={{ fontSize: 12, color: "var(--color-text-muted)" }}>
              Showing first 50 of {items.length} items. Save to your workspaces to browse everything.
            </div>
          )}
        </div>
      </section>
    );
  }

  return (
    <ManageDialog
      open={open}
      title={post.title}
      testId="public-workspace-viewer"
      closeAriaLabel="Close workspace viewer"
      onClose={onClose}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            {renderAvatar(post.display_name, post.avatar_path, 32)}
            <div>
              <div style={{ fontSize: 13, fontWeight: 600 }}>{post.display_name}</div>
              <div style={{ fontSize: 12, color: "var(--color-text-muted)" }}>
                {formatShortRelativeDate(post.created_at)}
                {countsLine ? ` · ${countsLine}` : ""}
              </div>
            </div>
          </div>

          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <button
              type="button"
              className={saved ? "btn-secondary btn-small clickable" : "btn-primary btn-small clickable"}
              disabled={loadingBundle || !bundle}
              onClick={() => setSaveDialogOpen(true)}
            >
              {saved ? "Saved · Save copy" : "Save"}
            </button>
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              onClick={() => {
                if (!cloud.user) {
                  showToast("Sign in under Settings → Account to report.", "info");
                  return;
                }
                setReportTarget({ kind: "post", id: post.id });
                setReportReason("");
              }}
            >
              Report
            </button>
          </div>
        </div>

        {post.caption && (
          <p style={{ margin: 0, fontSize: 14, whiteSpace: "pre-wrap" }}>{post.caption}</p>
        )}

        <p style={{ margin: 0, fontSize: 12, color: "var(--color-text-muted)" }}>
          Text only — media stays private on the author&apos;s device.
        </p>

        {loadingBundle ? (
          <p style={{ margin: 0, fontSize: 13, color: "var(--color-text-muted)" }}>Loading workspace…</p>
        ) : bundleError ? (
          <p style={{ margin: 0, fontSize: 13, color: "var(--color-accent-issue)" }} role="alert">
            {bundleError}
          </p>
        ) : bundle ? (
          <div>
            {ALL_BUNDLE_CATEGORIES.map((cat) => renderCategoryPreview(cat))}
          </div>
        ) : null}

        {saveDialogOpen && bundle && (
          <form
            onSubmit={(e) => void handleConfirmSaveWorkspace(e)}
            style={{
              border: "1px solid var(--color-border)",
              borderRadius: 10,
              padding: 12,
              display: "flex",
              flexDirection: "column",
              gap: 8,
            }}
          >
            <strong style={{ fontSize: 14 }}>Save as a new workspace</strong>
            <label style={{ fontSize: 13, display: "flex", flexDirection: "column", gap: 4 }}>
              <span>Workspace name</span>
              <input
                type="text"
                value={saveTitle}
                maxLength={40}
                onChange={(e) => setSaveTitle(e.target.value)}
                required
              />
            </label>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {ALL_BUNDLE_CATEGORIES.map((cat) => {
                const arr = bundle[cat] as unknown[] | undefined;
                const count = Array.isArray(arr) ? arr.length : 0;
                if (count === 0) return null;
                return (
                  <label key={cat} className="rem-checkbox-label" style={{ fontSize: 13 }}>
                    <input
                      type="checkbox"
                      checked={saveCats.has(cat)}
                      onChange={(e) => {
                        setSaveCats((prev) => {
                          const next = new Set(prev);
                          if (e.target.checked) next.add(cat);
                          else next.delete(cat);
                          return next;
                        });
                      }}
                    />
                    <span>
                      {BUNDLE_CATEGORY_LABELS[cat]} ({count})
                    </span>
                  </label>
                );
              })}
            </div>
            {saveCats.has("reminders") && (
              <label style={{ fontSize: 13, display: "flex", flexDirection: "column", gap: 4 }}>
                <span>Reminder start date (optional)</span>
                <input
                  type="date"
                  value={reminderStartDate}
                  onChange={(e) => setReminderStartDate(e.target.value)}
                />
              </label>
            )}
            {saveError && (
              <p style={{ margin: 0, fontSize: 12, color: "var(--color-accent-issue)" }}>{saveError}</p>
            )}
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button type="button" className="btn-secondary btn-small clickable" onClick={() => setSaveDialogOpen(false)}>
                Cancel
              </button>
              <button type="submit" className="btn-primary btn-small clickable" disabled={savingWs}>
                {savingWs ? "Saving…" : "Save workspace"}
              </button>
            </div>
          </form>
        )}

        {reportTarget && (
          <form
            onSubmit={(e) => void handleSubmitReport(e)}
            style={{
              border: "1px solid var(--color-accent-issue)",
              borderRadius: 10,
              padding: 12,
              display: "flex",
              flexDirection: "column",
              gap: 8,
            }}
          >
            <strong style={{ fontSize: 13 }}>
              Report this {reportTarget.kind === "post" ? "workspace" : "comment"}
            </strong>
            <textarea
              rows={2}
              maxLength={MAX_REPORT_REASON_LEN}
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value)}
              placeholder="Optional reason"
            />
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button type="button" className="btn-secondary btn-small clickable" onClick={() => setReportTarget(null)}>
                Cancel
              </button>
              <button type="submit" className="btn-primary btn-small clickable" disabled={submittingReport}>
                {submittingReport ? "Sending…" : "Send report"}
              </button>
            </div>
          </form>
        )}

        {isPublicPost && (
          <section style={{ borderTop: "1px solid var(--color-border)", paddingTop: 12 }}>
            <h4 style={{ margin: "0 0 8px", fontSize: 14 }}>Comments ({comments.length})</h4>

            {loadingComments && comments.length === 0 ? (
              <p style={{ margin: 0, fontSize: 13, color: "var(--color-text-muted)" }}>Loading comments…</p>
            ) : comments.length === 0 ? (
              <p style={{ margin: 0, fontSize: 13, color: "var(--color-text-muted)" }}>No comments yet.</p>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {comments.map((c) => {
                  const canDelete = Boolean(currentUid && (currentUid === c.author_id || isPostOwner));
                  return (
                    <div
                      key={c.id}
                      style={{
                        border: "1px solid var(--color-border)",
                        borderRadius: 8,
                        padding: 10,
                        display: "flex",
                        flexDirection: "column",
                        gap: 4,
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                          {renderAvatar(c.author_name || "Panga user", c.author_avatar_path, 22)}
                          <strong style={{ fontSize: 12 }}>{c.author_name || "Panga user"}</strong>
                          <span style={{ fontSize: 11, color: "var(--color-text-muted)" }}>
                            {formatShortRelativeDate(c.created_at)}
                          </span>
                        </div>
                        <div style={{ display: "flex", gap: 6 }}>
                          {canDelete && (
                            <button
                              type="button"
                              className="btn-secondary btn-small clickable"
                              style={{ fontSize: 11, padding: "2px 6px" }}
                              onClick={() => void handleDeleteComment(c.id)}
                            >
                              Delete
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn-secondary btn-small clickable"
                            style={{ fontSize: 11, padding: "2px 6px" }}
                            onClick={() => {
                              if (!cloud.user) {
                                showToast("Sign in under Settings → Account to report.", "info");
                                return;
                              }
                              setReportTarget({ kind: "comment", id: c.id });
                              setReportReason("");
                            }}
                          >
                            Report
                          </button>
                        </div>
                      </div>
                      <p style={{ margin: 0, fontSize: 13, whiteSpace: "pre-wrap" }}>{c.body}</p>
                    </div>
                  );
                })}
                {hasMoreComments && (
                  <button
                    type="button"
                    className="btn-secondary btn-small clickable"
                    disabled={loadingComments}
                    onClick={() => {
                      const last = comments[comments.length - 1];
                      if (last) void loadCommentsPage(last.created_at);
                    }}
                  >
                    {loadingComments ? "Loading…" : "Load more comments"}
                  </button>
                )}
              </div>
            )}

            {cloud.user ? (
              <form onSubmit={(e) => void handlePostComment(e)} style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 6 }}>
                <textarea
                  rows={2}
                  maxLength={MAX_COMMENT_LEN}
                  value={commentDraft}
                  onChange={(e) => setCommentDraft(e.target.value)}
                  placeholder="Write a comment (plain text, up to 500 characters)"
                />
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span style={{ fontSize: 12, color: "var(--color-text-muted)" }}>
                    {commentDraft.length} / {MAX_COMMENT_LEN}
                  </span>
                  <button
                    type="submit"
                    className="btn-primary btn-small clickable"
                    disabled={postingComment || !commentDraft.trim()}
                  >
                    {postingComment ? "Posting…" : "Post comment"}
                  </button>
                </div>
              </form>
            ) : (
              <p style={{ margin: "10px 0 0", fontSize: 12, color: "var(--color-text-muted)" }}>
                Sign in under Settings → Account to add a comment.
              </p>
            )}

            {commentError && (
              <p style={{ margin: "6px 0 0", fontSize: 12, color: "var(--color-accent-issue)" }} role="alert">
                {commentError}
              </p>
            )}
          </section>
        )}
      </div>
    </ManageDialog>
  );
}
