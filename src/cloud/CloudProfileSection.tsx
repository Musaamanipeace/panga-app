// src/cloud/CloudProfileSection.tsx
// Stage F: Public profile sync (display name 1..40, bio <= 400, avatar upload),
// Public workspaces management (caption edit, visibility, unpublish), and Delete account.
// Mounted inside AccountPanel when signed into Supabase.

import { useCallback, useEffect, useState } from "react";
import { getUserProfile } from "../data/accountSettings";
import { useLoadingBorderSignal } from "../components/ui";
import {
  deleteMyCloudAccountAndStorage,
  fetchMyCloudProfile,
  listMyPublishedWorkspaces,
  unpublishWorkspace,
  updatePublishedWorkspace,
  upsertMyCloudProfile,
} from "./peopleApi";
import { formatCountsSummary, formatShortRelativeDate, getAvatarPublicUrl } from "./publicSafety";
import {
  MAX_PROFILE_BIO_LEN,
  MAX_PROFILE_NAME_LEN,
  MAX_PUBLIC_CAPTION_LEN,
  PUBLIC_VISIBILITIES,
  type MyPublishedWorkspace,
  type PublicProfileRow,
  type PublicVisibility,
} from "./publicTypes";
import { useCloudSyncSnapshot } from "./useCloudSync";
import { confirmAction } from "../components/ui";

export default function CloudProfileSection() {
  const cloud = useCloudSyncSnapshot();
  const [profile, setProfile] = useState<PublicProfileRow | null>(null);
  const [posts, setPosts] = useState<MyPublishedWorkspace[]>([]);
  const [loading, setLoading] = useState(false);
  useLoadingBorderSignal(loading);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [captionDraft, setCaptionDraft] = useState("");
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [syncingProfile, setSyncingProfile] = useState(false);

  const load = useCallback(async () => {
    if (!cloud.user) {
      setProfile(null);
      setPosts([]);
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const [p, list] = await Promise.all([
        fetchMyCloudProfile(),
        listMyPublishedWorkspaces(),
      ]);
      setProfile(p);
      setPosts(list);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not load your public profile.");
    } finally {
      setLoading(false);
    }
  }, [cloud.user]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!cloud.user) return null;

  const localProfile = getUserProfile();
  const effectiveCloudAvatar = getAvatarPublicUrl(profile?.avatar_path);

  async function handlePublishLocalProfile() {
    setSyncingProfile(true);
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      const nameCandidate = (
        localProfile.displayName.trim() ||
        profile?.display_name ||
        cloud.user?.displayName ||
        cloud.user?.email?.split("@")[0] ||
        "Panga user"
      ).slice(0, MAX_PROFILE_NAME_LEN);
      const bioCandidate = (localProfile.bio || "").slice(0, MAX_PROFILE_BIO_LEN);
      const updated = await upsertMyCloudProfile({
        displayName: nameCandidate,
        bio: bioCandidate,
        avatarDataUrl: localProfile.avatarDataUrl,
        removeAvatar: !localProfile.avatarDataUrl && Boolean(profile?.avatar_path),
      });
      setProfile(updated);
      setStatusMsg("Public profile updated.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not update public profile.");
    } finally {
      setSyncingProfile(false);
    }
  }

  async function handleSaveCaption(postId: string) {
    setBusyId(postId);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const updated = await updatePublishedWorkspace(postId, { caption: captionDraft });
      setPosts((prev) => prev.map((p) => (p.id === postId ? updated : p)));
      setEditingId(null);
      setStatusMsg("Caption saved.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not update caption.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleVisibilityChange(postId: string, visibility: PublicVisibility) {
    setBusyId(postId);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const updated = await updatePublishedWorkspace(postId, { visibility });
      setPosts((prev) => prev.map((p) => (p.id === postId ? updated : p)));
      setStatusMsg(`Visibility set to ${visibility}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not change visibility.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleUnpublish(post: MyPublishedWorkspace) {
    const ok = await confirmAction({
      title: `Unpublish "${post.title}"?`,
      message: "This removes the public workspace and its comments. Your local workspace stays on your device.",
      confirmLabel: "Unpublish",
      cancelLabel: "Cancel",
      danger: true,
    });
    if (!ok) return;
    setBusyId(post.id);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await unpublishWorkspace(post.id, post.bundle_path);
      setPosts((prev) => prev.filter((p) => p.id !== post.id));
      setStatusMsg(`Unpublished "${post.title}".`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not unpublish workspace.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteAccount() {
    const ok = await confirmAction({
      title: "Delete your Panga cloud account?",
      message:
        "This permanently deletes your cloud profile, synced data, published workspaces, comments, avatar files, and clears this device's local copy. This cannot be undone.",
      confirmLabel: "Delete account",
      cancelLabel: "Keep account",
      danger: true,
    });
    if (!ok) return;
    setDeletingAccount(true);
    setErrorMsg(null);
    try {
      await deleteMyCloudAccountAndStorage();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not delete account.");
      setDeletingAccount(false);
    }
  }

  return (
    <div className="drive-sync-section" data-testid="cloud-profile-section">
      <h3 style={{ margin: 0, fontSize: 16 }}>Public profile &amp; published workspaces</h3>
      <p style={{ margin: 0, fontSize: 13, color: "var(--color-text-muted)" }}>
        Your public People card shows only your display name (up to {MAX_PROFILE_NAME_LEN} chars), bio (up to {MAX_PROFILE_BIO_LEN} chars), and photo — never your email.
      </p>

      <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        {effectiveCloudAvatar && (
          <img
            src={effectiveCloudAvatar}
            alt="Public avatar"
            width={40}
            height={40}
            style={{ width: 40, height: 40, borderRadius: "50%", objectFit: "cover", border: "1px solid var(--color-border)" }}
          />
        )}
        <div style={{ fontSize: 13, flex: 1, minWidth: 160 }}>
          {profile ? (
            <>
              <strong>{profile.display_name}</strong>
              {profile.bio && (
                <div style={{ fontSize: 12, color: "var(--color-text-muted)" }}>{profile.bio}</div>
              )}
            </>
          ) : (
            <span style={{ color: "var(--color-text-muted)" }}>No public profile published yet.</span>
          )}
        </div>
        <button
          type="button"
          className="btn-secondary btn-small clickable"
          disabled={syncingProfile}
          onClick={() => void handlePublishLocalProfile()}
        >
          {syncingProfile ? "Updating…" : profile ? "Sync profile above" : "Create public profile"}
        </button>
      </div>

      <div style={{ marginTop: 8 }}>
        <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
          Your published workspaces ({posts.length})
        </div>
        {loading ? (
          <p style={{ margin: 0, fontSize: 13, color: "var(--color-text-muted)" }}>Loading…</p>
        ) : posts.length === 0 ? (
          <p style={{ margin: 0, fontSize: 13, color: "var(--color-text-muted)" }}>
            Nothing published yet. Open the Workspaces dialog and tap Publish to share a text-only snapshot.
          </p>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {posts.map((post) => {
              const busy = busyId === post.id;
              const isEditing = editingId === post.id;
              const summary = formatCountsSummary(post.counts);
              return (
                <div
                  key={post.id}
                  style={{
                    border: "1px solid var(--color-border)",
                    borderRadius: 10,
                    padding: 12,
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8, flexWrap: "wrap" }}>
                    <div>
                      <strong style={{ fontSize: 14 }}>{post.title}</strong>
                      <div style={{ fontSize: 12, color: "var(--color-text-muted)" }}>
                        {formatShortRelativeDate(post.created_at)}
                        {summary ? ` · ${summary}` : ""}
                      </div>
                    </div>
                    <select
                      aria-label={`Visibility for ${post.title}`}
                      value={post.visibility}
                      disabled={busy}
                      onChange={(e) => void handleVisibilityChange(post.id, e.target.value as PublicVisibility)}
                      style={{ fontSize: 12, padding: "4px 8px" }}
                    >
                      {PUBLIC_VISIBILITIES.map((v) => (
                        <option key={v} value={v}>
                          {v === "public" ? "Public" : v === "unlisted" ? "Unlisted" : "Private"}
                        </option>
                      ))}
                    </select>
                  </div>

                  {post.blocked && (
                    <div style={{ fontSize: 12, color: "var(--color-accent-issue)" }}>
                      Hidden by moderation.
                    </div>
                  )}

                  {isEditing ? (
                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                      <textarea
                        rows={2}
                        maxLength={MAX_PUBLIC_CAPTION_LEN}
                        value={captionDraft}
                        onChange={(e) => setCaptionDraft(e.target.value)}
                        placeholder="Short caption"
                        style={{ width: "100%", fontSize: 13 }}
                      />
                      <div style={{ display: "flex", gap: 8, alignItems: "center", justifyContent: "space-between" }}>
                        <span style={{ fontSize: 12, color: "var(--color-text-muted)" }}>
                          {captionDraft.length} / {MAX_PUBLIC_CAPTION_LEN}
                        </span>
                        <div style={{ display: "flex", gap: 8 }}>
                          <button
                            type="button"
                            className="btn-secondary btn-small clickable"
                            onClick={() => setEditingId(null)}
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            className="btn-primary btn-small clickable"
                            disabled={busy}
                            onClick={() => void handleSaveCaption(post.id)}
                          >
                            Save caption
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <p style={{ margin: 0, fontSize: 13, color: "var(--color-text)" }}>
                      {post.caption || <span style={{ color: "var(--color-text-muted)" }}>No caption</span>}
                    </p>
                  )}

                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    {!isEditing && (
                      <button
                        type="button"
                        className="btn-secondary btn-small clickable"
                        disabled={busy}
                        onClick={() => {
                          setEditingId(post.id);
                          setCaptionDraft(post.caption);
                        }}
                      >
                        Edit caption
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-secondary btn-small clickable"
                      disabled={busy}
                      style={{ color: "var(--color-accent-issue)" }}
                      onClick={() => void handleUnpublish(post)}
                    >
                      Unpublish
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {statusMsg && (
        <p style={{ margin: 0, fontSize: 13, color: "var(--color-text-muted)" }} role="status">
          {statusMsg}
        </p>
      )}
      {errorMsg && (
        <p style={{ margin: 0, fontSize: 13, color: "var(--color-accent-issue)" }} role="alert">
          {errorMsg}
        </p>
      )}

      <div style={{ paddingTop: 10, borderTop: "1px solid var(--color-border)", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <span style={{ fontSize: 12, color: "var(--color-text-muted)" }}>
          Permanently remove your cloud account, posts, comments, and local copy.
        </span>
        <button
          type="button"
          className="btn-secondary btn-small clickable"
          disabled={deletingAccount}
          style={{ color: "var(--color-accent-issue)" }}
          onClick={() => void handleDeleteAccount()}
        >
          {deletingAccount ? "Deleting…" : "Delete account"}
        </button>
      </div>
    </div>
  );
}
