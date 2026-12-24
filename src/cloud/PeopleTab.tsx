// src/cloud/PeopleTab.tsx
// Stage G: People tab with Search (people + posts), Discover strip, Person profile page,
// newest public workspaces feed with cursor paging, Save toggle (synced via account settings),
// and lazy-loaded read-only PublicWorkspaceViewer.

import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { getProfileInitials } from "../utils/profileUtils";
import {
  getSavedPublicPostIds,
  toggleSavedPublicPost,
} from "../data/accountSettings";
import { isCloudConfigured } from "./client";
import { useLoadingBorderSignal } from "../components/ui";
import { reportUserError } from "../utils/userMessages";
import {
  discoverPeople,
  fetchPublicPostsByOwner,
  searchPeople,
  searchPosts,
} from "./peopleApi";
import {
  formatCountsSummary,
  formatShortRelativeDate,
  getAvatarPublicUrl,
} from "./publicSafety";
import type {
  DiscoverPerson,
  PublicPostSummary,
  SearchPerson,
} from "./publicTypes";
import { SectionShell } from "../components/skeleton";

const PublicWorkspaceViewer = lazy(() => import("./PublicWorkspaceViewer"));

function AvatarBadge({ name, path, size = 36 }: { name: string; path: string | null; size?: number }) {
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
        fontSize: Math.max(12, Math.floor(size * 0.4)),
        fontWeight: 700,
        flexShrink: 0,
      }}
    >
      {getProfileInitials(name)}
    </span>
  );
}

export default function PeopleTab() {
  const configured = isCloudConfigured();
  const [query, setQuery] = useState("");
  const [people, setPeople] = useState<DiscoverPerson[]>([]);
  const [matchedPeople, setMatchedPeople] = useState<SearchPerson[]>([]);
  const [posts, setPosts] = useState<PublicPostSummary[]>([]);
  const [hasMorePosts, setHasMorePosts] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedPerson, setSelectedPerson] = useState<(DiscoverPerson | SearchPerson) | null>(null);
  const [personPosts, setPersonPosts] = useState<PublicPostSummary[]>([]);
  const [loadingPerson, setLoadingPerson] = useState(false);
  useLoadingBorderSignal(loading || loadingPerson);
  const [viewerPost, setViewerPost] = useState<PublicPostSummary | null>(null);
  const [savedIds, setSavedIds] = useState<Set<string>>(() => new Set(getSavedPublicPostIds()));

  useEffect(() => {
    const syncSaved = () => setSavedIds(new Set(getSavedPublicPostIds()));
    window.addEventListener("panga-saved-posts-updated", syncSaved);
    window.addEventListener("panga-settings-updated", syncSaved);
    return () => {
      window.removeEventListener("panga-saved-posts-updated", syncSaved);
      window.removeEventListener("panga-settings-updated", syncSaved);
    };
  }, []);

  const loadFeed = useCallback(async (q: string, beforeCreatedAt?: string | null) => {
    if (!configured) return;
    setLoading(true);
    setError(null);
    try {
      const trimmed = q.trim();
      const [postRows, peopleRows] = await Promise.all([
        searchPosts({ query: trimmed, beforeCreatedAt, limit: 20 }),
        beforeCreatedAt
          ? Promise.resolve(null)
          : trimmed
            ? searchPeople(trimmed, 15)
            : discoverPeople(15),
      ]);
      setPosts((prev) => (beforeCreatedAt ? [...prev, ...postRows] : postRows));
      setHasMorePosts(postRows.length === 20);
      if (peopleRows !== null) {
        if (trimmed) {
          setMatchedPeople(peopleRows as SearchPerson[]);
        } else {
          setPeople(peopleRows as DiscoverPerson[]);
          setMatchedPeople([]);
        }
      }
    } catch (err) {
      setError(reportUserError(err, { action: "load People", area: "cloud", scope: "PeopleTab.loadFeed" }));
    } finally {
      setLoading(false);
    }
  }, [configured]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadFeed(query, null);
    }, query.trim() ? 220 : 0);
    return () => window.clearTimeout(timer);
  }, [query, loadFeed]);

  async function openPersonPage(person: DiscoverPerson | SearchPerson) {
    setSelectedPerson(person);
    setLoadingPerson(true);
    setError(null);
    try {
      const rows = await fetchPublicPostsByOwner(person.id);
      setPersonPosts(rows);
    } catch (err) {
      setError(reportUserError(err, { action: "load this profile", area: "cloud", scope: "PeopleTab.openPerson" }));
      setPersonPosts([]);
    } finally {
      setLoadingPerson(false);
    }
  }

  function renderPostCard(post: PublicPostSummary) {
    const isSaved = savedIds.has(post.id);
    const countsText = formatCountsSummary(post.counts);
    return (
      <article
        key={post.id}
        data-testid={`people-post-card-${post.id}`}
        onClick={() => setViewerPost(post)}
        style={{
          border: "1px solid var(--color-border)",
          borderRadius: 12,
          padding: 14,
          display: "flex",
          flexDirection: "column",
          gap: 8,
          cursor: "pointer",
          background: "var(--color-surface)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
            <AvatarBadge name={post.display_name} path={post.avatar_path} size={30} />
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {post.display_name}
              </div>
              <div style={{ fontSize: 11, color: "var(--color-text-muted)" }}>
                {formatShortRelativeDate(post.created_at)}
              </div>
            </div>
          </div>

          <button
            type="button"
            className={isSaved ? "btn-primary btn-small clickable" : "btn-secondary btn-small clickable"}
            aria-label={isSaved ? `Unsave ${post.title}` : `Save ${post.title}`}
            onClick={(e) => {
              e.stopPropagation();
              const next = toggleSavedPublicPost(post.id);
              setSavedIds((prev) => {
                const copy = new Set(prev);
                if (next) copy.add(post.id);
                else copy.delete(post.id);
                return copy;
              });
            }}
          >
            {isSaved ? "Saved" : "Save"}
          </button>
        </div>

        <h3 style={{ margin: 0, fontSize: 16 }}>{post.title}</h3>

        {post.caption && (
          <p style={{ margin: 0, fontSize: 14, whiteSpace: "pre-wrap" }}>{post.caption}</p>
        )}

        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", fontSize: 12, color: "var(--color-text-muted)" }}>
          {countsText && <span>{countsText}</span>}
          {post.comment_count > 0 && (
            <span>
              {post.comment_count} {post.comment_count === 1 ? "comment" : "comments"}
            </span>
          )}
        </div>
      </article>
    );
  }

  return (
    <SectionShell
      sectionName="People"
      pageTitle={selectedPerson ? selectedPerson.display_name : "People"}
      onPageBack={selectedPerson ? () => setSelectedPerson(null) : undefined}
      searchQuery={selectedPerson ? undefined : query}
      onSearchChange={selectedPerson ? undefined : setQuery}
      searchPlaceholder="Search people and public workspaces…"
      showWorkspaceSwitcher={false}
    >
      {!configured ? (
        <p style={{ margin: "12px 0", fontSize: 14, color: "var(--color-text-muted)" }}>
          People isn&apos;t set up in this build yet. Your work stays safe on this device.
        </p>
      ) : selectedPerson ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div
            style={{
              border: "1px solid var(--color-border)",
              borderRadius: 12,
              padding: 16,
              display: "flex",
              alignItems: "center",
              gap: 12,
            }}
          >
            <AvatarBadge name={selectedPerson.display_name} path={selectedPerson.avatar_path} size={52} />
            <div>
              <h2 style={{ margin: 0, fontSize: 18 }}>{selectedPerson.display_name}</h2>
              {selectedPerson.bio && (
                <p style={{ margin: "4px 0 0", fontSize: 13, color: "var(--color-text-muted)", whiteSpace: "pre-wrap" }}>
                  {selectedPerson.bio}
                </p>
              )}
              <div style={{ marginTop: 4, fontSize: 12, color: "var(--color-text-muted)" }}>
                {selectedPerson.workspace_count} public {selectedPerson.workspace_count === 1 ? "workspace" : "workspaces"}
              </div>
            </div>
          </div>

          {loadingPerson ? (
            <p style={{ margin: 0, fontSize: 13, color: "var(--color-text-muted)" }}>Loading workspaces…</p>
          ) : personPosts.length === 0 ? (
            <p style={{ margin: 0, fontSize: 13, color: "var(--color-text-muted)" }}>No public workspaces yet.</p>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {personPosts.map(renderPostCard)}
            </div>
          )}
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          {error && (
            <p style={{ margin: 0, fontSize: 13, color: "var(--color-accent-issue)" }} role="alert">
              {error}
            </p>
          )}

          {(query.trim() ? matchedPeople : people).length > 0 && (
            <section aria-label={query.trim() ? "Matching people" : "Discover people"}>
              <h3 style={{ margin: "0 0 8px", fontSize: 14 }}>
                {query.trim() ? "People" : "Discover"}
              </h3>
              <div
                style={{
                  display: "flex",
                  gap: 10,
                  overflowX: "auto",
                  paddingBottom: 6,
                }}
              >
                {(query.trim() ? matchedPeople : people).map((person) => (
                  <button
                    key={person.id}
                    type="button"
                    className="clickable"
                    onClick={() => void openPersonPage(person)}
                    style={{
                      flex: "0 0 auto",
                      minWidth: 124,
                      maxWidth: 160,
                      border: "1px solid var(--color-border)",
                      borderRadius: 12,
                      padding: 12,
                      background: "var(--color-surface)",
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      gap: 6,
                      textAlign: "center",
                    }}
                  >
                    <AvatarBadge name={person.display_name} path={person.avatar_path} size={44} />
                    <span style={{ fontSize: 13, fontWeight: 600, maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {person.display_name}
                    </span>
                    <span style={{ fontSize: 11, color: "var(--color-text-muted)" }}>
                      {person.workspace_count} {person.workspace_count === 1 ? "workspace" : "workspaces"}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}

          <section aria-label="Public workspaces">
            <h3 style={{ margin: "0 0 8px", fontSize: 14 }}>
              {query.trim() ? "Matching workspaces" : "Newest public workspaces"}
            </h3>

            {loading && posts.length === 0 ? (
              <p style={{ margin: 0, fontSize: 13, color: "var(--color-text-muted)" }}>Loading…</p>
            ) : posts.length === 0 ? (
              <p style={{ margin: 0, fontSize: 13, color: "var(--color-text-muted)" }}>
                {query.trim() ? "No matching people or workspaces." : "No public workspaces yet."}
              </p>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                {posts.map(renderPostCard)}
                {hasMorePosts && (
                  <button
                    type="button"
                    className="btn-secondary btn-small clickable"
                    disabled={loading}
                    onClick={() => {
                      const last = posts[posts.length - 1];
                      if (last) void loadFeed(query, last.created_at);
                    }}
                  >
                    {loading ? "Loading…" : "Load more"}
                  </button>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {viewerPost && (
        <Suspense fallback={null}>
          <PublicWorkspaceViewer
            open={Boolean(viewerPost)}
            post={viewerPost}
            onClose={() => setViewerPost(null)}
            onSavedStateChange={() => setSavedIds(new Set(getSavedPublicPostIds()))}
          />
        </Suspense>
      )}
    </SectionShell>
  );
}
