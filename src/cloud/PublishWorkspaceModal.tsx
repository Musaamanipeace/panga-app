// src/cloud/PublishWorkspaceModal.tsx
// Lazy-loaded dialog for publishing a text-only snapshot of a workspace to People.
// Media is never offered or uploaded. Scans content for key-like text before publishing.

import { useEffect, useState } from "react";
import { publishWorkspaceToPeople } from "./peopleApi";
import { buildPublicWorkspaceBundle } from "./publicBundle";
import { formatCountsSummary } from "./publicSafety";
import {
  ALL_BUNDLE_CATEGORIES,
  BUNDLE_CATEGORY_LABELS,
  BUNDLE_DEFAULT_CATEGORIES,
  MAX_PUBLIC_BUNDLE_BYTES,
  MAX_PUBLIC_CAPTION_LEN,
  PUBLIC_VISIBILITIES,
  type BundleCategory,
  type PublicBundle,
  type PublicBundleCounts,
  type PublicVisibility,
  type SecretScanHit,
} from "./publicTypes";
import { useCloudSyncSnapshot } from "./useCloudSync";
import ManageDialog from "../components/skeleton/ManageDialog";
import { showToast } from "../components/ui";
import { reportUserError } from "../utils/userMessages";

interface Props {
  open: boolean;
  workspaceId: string;
  workspaceName: string;
  onClose: () => void;
}

export default function PublishWorkspaceModal({
  open,
  workspaceId,
  workspaceName,
  onClose,
}: Props) {
  const cloud = useCloudSyncSnapshot();
  const [selected, setSelected] = useState<Set<BundleCategory>>(
    () => new Set<BundleCategory>(BUNDLE_DEFAULT_CATEGORIES),
  );
  const [caption, setCaption] = useState("");
  const [visibility, setVisibility] = useState<PublicVisibility>("public");
  const [previewBundle, setPreviewBundle] = useState<PublicBundle | null>(null);
  const [previewCounts, setPreviewCounts] = useState<PublicBundleCounts>({});
  const [sizeBytes, setSizeBytes] = useState(0);
  const [tooLarge, setTooLarge] = useState(false);
  const [secretHits, setSecretHits] = useState<SecretScanHit[]>([]);
  const [building, setBuilding] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setBuilding(true);
    setError(null);
    void buildPublicWorkspaceBundle(workspaceId, workspaceName, Array.from(selected))
      .then((res) => {
        if (cancelled) return;
        setPreviewBundle(res.bundle);
        setPreviewCounts(res.counts);
        setSizeBytes(res.sizeBytes);
        setTooLarge(res.tooLarge);
        setSecretHits(res.secretHits);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(reportUserError(err, { action: "build this preview", area: "cloud", scope: "PublishWorkspaceModal.preview" }));
        }
      })
      .finally(() => {
        if (!cancelled) setBuilding(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, workspaceId, workspaceName, selected]);

  async function handlePublish(e: React.FormEvent) {
    e.preventDefault();
    if (!cloud.user) {
      setError("Sign in under Settings → Account to publish workspaces.");
      return;
    }
    if (!previewBundle) return;
    if (tooLarge) {
      setError("Bundle is over the 5 MB limit. Uncheck a category to reduce its size.");
      return;
    }
    setPublishing(true);
    setError(null);
    try {
      await publishWorkspaceToPeople({
        title: workspaceName,
        caption,
        visibility,
        bundle: previewBundle,
        counts: previewCounts,
      });
      showToast(`Published "${workspaceName}"`, "success");
      onClose();
    } catch (err) {
      setError(reportUserError(err, { action: "publish this workspace", area: "cloud", scope: "PublishWorkspaceModal.publish" }));
    } finally {
      setPublishing(false);
    }
  }

  const sizeKb = (sizeBytes / 1024).toFixed(1);
  const maxMb = (MAX_PUBLIC_BUNDLE_BYTES / (1024 * 1024)).toFixed(0);
  const countsText = formatCountsSummary(previewCounts);

  return (
    <ManageDialog
      open={open}
      title={`Publish "${workspaceName}"`}
      testId="publish-workspace-modal"
      closeAriaLabel="Close publish dialog"
      onClose={onClose}
    >
      <form onSubmit={(e) => void handlePublish(e)} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {!cloud.user && (
          <p style={{ margin: 0, fontSize: 13, color: "var(--color-accent-issue)" }}>
            Sign in under Settings → Account to publish this workspace to People.
          </p>
        )}

        <p style={{ margin: 0, fontSize: 12, color: "var(--color-text-muted)" }}>
          Media stays private and is never published. API keys, tokens, Drive links, chat history, drafts, and user IDs are always stripped.
        </p>

        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <strong style={{ fontSize: 13 }}>Include categories</strong>
          {ALL_BUNDLE_CATEGORIES.map((cat) => (
            <label key={cat} className="rem-checkbox-label" style={{ fontSize: 13 }}>
              <input
                type="checkbox"
                checked={selected.has(cat)}
                onChange={(e) => {
                  setSelected((prev) => {
                    const next = new Set(prev);
                    if (e.target.checked) next.add(cat);
                    else next.delete(cat);
                    return next;
                  });
                }}
              />
              <span>{BUNDLE_CATEGORY_LABELS[cat]}</span>
            </label>
          ))}
        </div>

        <label style={{ fontSize: 13, display: "flex", flexDirection: "column", gap: 4 }}>
          <span>Caption (up to {MAX_PUBLIC_CAPTION_LEN} characters)</span>
          <textarea
            rows={3}
            maxLength={MAX_PUBLIC_CAPTION_LEN}
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            placeholder="Describe what's inside this workspace"
          />
          <span style={{ fontSize: 11, color: "var(--color-text-muted)", alignSelf: "flex-end" }}>
            {caption.length} / {MAX_PUBLIC_CAPTION_LEN}
          </span>
        </label>

        <label style={{ fontSize: 13, display: "flex", flexDirection: "column", gap: 4 }}>
          <span>Visibility</span>
          <select value={visibility} onChange={(e) => setVisibility(e.target.value as PublicVisibility)}>
            {PUBLIC_VISIBILITIES.map((v) => (
              <option key={v} value={v}>
                {v === "public" ? "Public (listed in People)" : v === "unlisted" ? "Unlisted (link only)" : "Private (only you)"}
              </option>
            ))}
          </select>
        </label>

        <div style={{ fontSize: 12, color: tooLarge ? "var(--color-accent-issue)" : "var(--color-text-muted)" }}>
          {building ? "Scanning bundle…" : `Bundle size: ${sizeKb} KB / ${maxMb} MB`}
          {countsText ? ` · ${countsText}` : ""}
        </div>

        {secretHits.length > 0 && (
          <div
            role="alert"
            style={{
              border: "1px solid var(--color-accent-issue)",
              borderRadius: 8,
              padding: 10,
              fontSize: 12,
              display: "flex",
              flexDirection: "column",
              gap: 4,
            }}
          >
            <strong>Possible key or token text found ({secretHits.length}):</strong>
            {secretHits.slice(0, 5).map((hit, i) => (
              <span key={i}>
                {hit.category} in {hit.location} ({hit.preview})
              </span>
            ))}
            <span style={{ color: "var(--color-text-muted)" }}>
              Remove sensitive text before publishing publicly.
            </span>
          </div>
        )}

        {error && (
          <p style={{ margin: 0, fontSize: 13, color: "var(--color-accent-issue)" }} role="alert">
            {error}
          </p>
        )}

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button type="button" className="btn-secondary btn-small clickable" onClick={onClose}>
            Cancel
          </button>
          <button
            type="submit"
            className="btn-primary btn-small clickable"
            disabled={!cloud.user || building || publishing || tooLarge || selected.size === 0}
          >
            {publishing ? "Publishing…" : "Publish"}
          </button>
        </div>
      </form>
    </ManageDialog>
  );
}
