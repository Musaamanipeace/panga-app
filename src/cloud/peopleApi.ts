// src/cloud/peopleApi.ts
// Supabase API boundary for Stage F (profiles, avatar storage, publishing, delete account)
// and Stage G (Discover, search, public viewer, comments, reports).
// Always talks through src/cloud/client.ts.

import { getSupabaseClient, requireSupabaseClient } from "./client";
import { dataUrlToAvatarBlob } from "./publicSafety";
import {
  MAX_COMMENT_LEN,
  MAX_PROFILE_BIO_LEN,
  MAX_PROFILE_NAME_LEN,
  MAX_PUBLIC_BUNDLE_BYTES,
  MAX_PUBLIC_CAPTION_LEN,
  MAX_PUBLIC_TITLE_LEN,
  MAX_REPORT_REASON_LEN,
  type DiscoverPerson,
  type MyPublishedWorkspace,
  type PublicBundle,
  type PublicBundleCounts,
  type PublicCommentRow,
  type PublicPostSummary,
  type PublicProfileRow,
  type PublicVisibility,
  type SearchPerson,
} from "./publicTypes";
import { cloudSyncActions } from "./useCloudSync";

function randomUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

async function requireSignedInUserId(): Promise<string> {
  const client = requireSupabaseClient();
  const { data, error } = await client.auth.getUser();
  if (error || !data.user) {
    throw new Error("Please sign in to your Panga cloud account first.");
  }
  return data.user.id;
}

// ---------------------------------------------------------------------------
// Profiles & Avatar Storage (Stage F)
// ---------------------------------------------------------------------------

export async function fetchMyCloudProfile(): Promise<PublicProfileRow | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  const { data: userRes } = await client.auth.getUser();
  if (!userRes.user) return null;
  const { data, error } = await client
    .from("profiles")
    .select("id, display_name, bio, avatar_path, blocked, created_at, updated_at")
    .eq("id", userRes.user.id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as PublicProfileRow | null) ?? null;
}

export async function upsertMyCloudProfile(input: {
  displayName: string;
  bio?: string | null;
  avatarDataUrl?: string | null;
  removeAvatar?: boolean;
}): Promise<PublicProfileRow> {
  const client = requireSupabaseClient();
  const uid = await requireSignedInUserId();
  const cleanName = input.displayName.trim();
  if (!cleanName || cleanName.length > MAX_PROFILE_NAME_LEN) {
    throw new Error(`Display name must be between 1 and ${MAX_PROFILE_NAME_LEN} characters.`);
  }
  const cleanBio = (input.bio ?? "").trim();
  if (cleanBio.length > MAX_PROFILE_BIO_LEN) {
    throw new Error(`Bio must be ${MAX_PROFILE_BIO_LEN} characters or fewer.`);
  }

  let avatarPath: string | null | undefined = undefined;
  if (input.removeAvatar) {
    await client.storage.from("avatars").remove([`${uid}/avatar.webp`, `${uid}/avatar.jpg`]).catch(() => {});
    avatarPath = null;
  } else if (input.avatarDataUrl) {
    const blob = await dataUrlToAvatarBlob(input.avatarDataUrl);
    const ext = blob.type === "image/jpeg" ? "jpg" : blob.type === "image/png" ? "png" : "webp";
    const path = `${uid}/avatar.${ext}`;
    const { error: uploadErr } = await client.storage.from("avatars").upload(path, blob, {
      contentType: blob.type || "image/webp",
      upsert: true,
    });
    if (uploadErr) throw new Error(uploadErr.message);
    avatarPath = path;
  }

  const payload: Record<string, unknown> = {
    id: uid,
    display_name: cleanName,
    bio: cleanBio || null,
    updated_at: new Date().toISOString(),
  };
  if (avatarPath !== undefined) {
    payload.avatar_path = avatarPath;
  }

  const { data, error } = await client
    .from("profiles")
    .upsert(payload, { onConflict: "id" })
    .select("id, display_name, bio, avatar_path, blocked, created_at, updated_at")
    .single();
  if (error) throw new Error(error.message);
  return data as PublicProfileRow;
}

export async function fetchPublicProfile(profileId: string): Promise<PublicProfileRow | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  const { data, error } = await client
    .from("profiles")
    .select("id, display_name, bio, avatar_path, blocked, created_at")
    .eq("id", profileId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as PublicProfileRow | null) ?? null;
}

// ---------------------------------------------------------------------------
// Publishing & Managing Public Workspaces (Stage F & G)
// ---------------------------------------------------------------------------

export async function listMyPublishedWorkspaces(): Promise<MyPublishedWorkspace[]> {
  const client = getSupabaseClient();
  if (!client) return [];
  const { data: userRes } = await client.auth.getUser();
  if (!userRes.user) return [];
  const { data, error } = await client
    .from("public_workspaces")
    .select("id, owner_id, title, caption, visibility, counts, bundle_path, size_bytes, blocked, created_at, updated_at")
    .eq("owner_id", userRes.user.id)
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return (data as MyPublishedWorkspace[]) ?? [];
}

export async function publishWorkspaceToPeople(input: {
  title: string;
  caption: string;
  visibility: PublicVisibility;
  bundle: PublicBundle;
  counts: PublicBundleCounts;
}): Promise<MyPublishedWorkspace> {
  const client = requireSupabaseClient();
  const uid = await requireSignedInUserId();
  const cleanTitle = input.title.trim().slice(0, MAX_PUBLIC_TITLE_LEN);
  if (!cleanTitle) throw new Error("Workspace title is required.");
  const cleanCaption = input.caption.trim();
  if (cleanCaption.length > MAX_PUBLIC_CAPTION_LEN) {
    throw new Error(`Caption must be ${MAX_PUBLIC_CAPTION_LEN} characters or fewer.`);
  }

  // Ensure owner profile row exists before publishing (required by FK public_workspaces.owner_id -> profiles.id).
  const existingProfile = await fetchMyCloudProfile();
  if (!existingProfile) {
    const { data: authData } = await client.auth.getUser();
    const fallbackName =
      (authData.user?.user_metadata?.full_name as string | undefined) ||
      (authData.user?.email?.split("@")[0] ?? "Panga user");
    await upsertMyCloudProfile({
      displayName: fallbackName.slice(0, MAX_PROFILE_NAME_LEN) || "Panga user",
    });
  }

  const json = JSON.stringify(input.bundle);
  const blob = new Blob([json], { type: "application/json" });
  if (blob.size > MAX_PUBLIC_BUNDLE_BYTES) {
    throw new Error("Text bundle exceeds the 5 MB limit. Uncheck some categories and try again.");
  }

  const postId = randomUuid();
  const bundlePath = `${uid}/${postId}.json`;

  const { error: uploadErr } = await client.storage.from("public-bundles").upload(bundlePath, blob, {
    contentType: "application/json",
    upsert: true,
  });
  if (uploadErr) throw new Error(uploadErr.message);

  const { data, error } = await client
    .from("public_workspaces")
    .insert({
      id: postId,
      owner_id: uid,
      title: cleanTitle,
      caption: cleanCaption,
      visibility: input.visibility,
      counts: input.counts,
      bundle_path: bundlePath,
      size_bytes: blob.size,
    })
    .select("id, owner_id, title, caption, visibility, counts, bundle_path, size_bytes, blocked, created_at, updated_at")
    .single();
  if (error) {
    await client.storage.from("public-bundles").remove([bundlePath]).catch(() => {});
    throw new Error(error.message);
  }
  return data as MyPublishedWorkspace;
}

export async function updatePublishedWorkspace(
  postId: string,
  patch: { caption?: string; visibility?: PublicVisibility },
): Promise<MyPublishedWorkspace> {
  const client = requireSupabaseClient();
  await requireSignedInUserId();
  const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (patch.caption !== undefined) {
    const clean = patch.caption.trim();
    if (clean.length > MAX_PUBLIC_CAPTION_LEN) {
      throw new Error(`Caption must be ${MAX_PUBLIC_CAPTION_LEN} characters or fewer.`);
    }
    update.caption = clean;
  }
  if (patch.visibility !== undefined) {
    update.visibility = patch.visibility;
  }
  const { data, error } = await client
    .from("public_workspaces")
    .update(update)
    .eq("id", postId)
    .select("id, owner_id, title, caption, visibility, counts, bundle_path, size_bytes, blocked, created_at, updated_at")
    .single();
  if (error) throw new Error(error.message);
  return data as MyPublishedWorkspace;
}

export async function unpublishWorkspace(postId: string, bundlePath: string): Promise<void> {
  const client = requireSupabaseClient();
  await requireSignedInUserId();
  const { error } = await client.from("public_workspaces").delete().eq("id", postId);
  if (error) throw new Error(error.message);
  if (bundlePath) {
    await client.storage.from("public-bundles").remove([bundlePath]).catch(() => {});
  }
}

export async function deleteMyCloudAccountAndStorage(): Promise<void> {
  const client = requireSupabaseClient();
  const uid = await requireSignedInUserId();

  // Best-effort cleanup of owner storage folders before removing auth user.
  for (const bucket of ["avatars", "public-bundles"] as const) {
    try {
      const { data: files } = await client.storage.from(bucket).list(uid, { limit: 100 });
      if (files && files.length > 0) {
        await client.storage
          .from(bucket)
          .remove(files.map((f) => `${uid}/${f.name}`));
      }
    } catch {
      // Continue so delete_my_account() still removes rows and auth user.
    }
  }

  const { error } = await client.rpc("delete_my_account");
  if (error) throw new Error(error.message);

  await cloudSyncActions.signOutAndClear();
}

// ---------------------------------------------------------------------------
// Discover, Search & Viewer (Stage G)
// ---------------------------------------------------------------------------

export async function discoverPeople(limit = 20): Promise<DiscoverPerson[]> {
  const client = getSupabaseClient();
  if (!client) return [];
  const { data, error } = await client.rpc("discover_people", { limit_count: limit });
  if (error) throw new Error(error.message);
  return ((data as DiscoverPerson[]) ?? []).map((p) => ({
    ...p,
    workspace_count: Number(p.workspace_count ?? 0),
  }));
}

export async function searchPeople(queryText: string, limit = 20): Promise<SearchPerson[]> {
  const client = getSupabaseClient();
  if (!client) return [];
  const q = queryText.trim();
  if (!q) return [];
  const { data, error } = await client.rpc("search_people", {
    query_text: q,
    limit_count: limit,
  });
  if (error) throw new Error(error.message);
  return ((data as SearchPerson[]) ?? []).map((p) => ({
    ...p,
    workspace_count: Number(p.workspace_count ?? 0),
  }));
}

export async function searchPosts(options: {
  query?: string;
  beforeCreatedAt?: string | null;
  limit?: number;
}): Promise<PublicPostSummary[]> {
  const client = getSupabaseClient();
  if (!client) return [];
  const { data, error } = await client.rpc("search_posts", {
    query_text: (options.query ?? "").trim(),
    before_created_at: options.beforeCreatedAt ?? null,
    limit_count: options.limit ?? 20,
  });
  if (error) throw new Error(error.message);
  return ((data as PublicPostSummary[]) ?? []).map((p) => ({
    ...p,
    comment_count: Number(p.comment_count ?? 0),
    counts: (p.counts as PublicBundleCounts) ?? {},
  }));
}

export async function fetchPublicPostsByOwner(ownerId: string): Promise<PublicPostSummary[]> {
  const client = getSupabaseClient();
  if (!client) return [];
  const profile = await fetchPublicProfile(ownerId);
  const { data, error } = await client
    .from("public_workspaces")
    .select("id, owner_id, title, caption, visibility, counts, bundle_path, size_bytes, created_at")
    .eq("owner_id", ownerId)
    .eq("visibility", "public")
    .eq("blocked", false)
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return ((data as Array<Record<string, unknown>>) ?? []).map((row) => ({
    id: String(row.id),
    owner_id: String(row.owner_id),
    display_name: profile?.display_name ?? "Panga user",
    avatar_path: profile?.avatar_path ?? null,
    title: String(row.title ?? ""),
    caption: String(row.caption ?? ""),
    visibility: row.visibility as PublicVisibility,
    counts: (row.counts as PublicBundleCounts) ?? {},
    bundle_path: String(row.bundle_path ?? ""),
    size_bytes: Number(row.size_bytes ?? 0),
    comment_count: 0,
    created_at: String(row.created_at ?? ""),
  }));
}

export async function fetchPostDetail(postId: string): Promise<PublicPostSummary | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  const { data, error } = await client.rpc("get_workspace", { target_id: postId });
  if (error) throw new Error(error.message);
  const rows = (data as Array<Record<string, unknown>>) ?? [];
  const row = rows[0];
  if (!row) return null;
  return {
    id: String(row.id),
    owner_id: String(row.owner_id),
    display_name: String(row.display_name ?? "Panga user"),
    avatar_path: (row.avatar_path as string | null) ?? null,
    title: String(row.title ?? ""),
    caption: String(row.caption ?? ""),
    visibility: row.visibility as PublicVisibility,
    counts: (row.counts as PublicBundleCounts) ?? {},
    bundle_path: String(row.bundle_path ?? ""),
    size_bytes: Number(row.size_bytes ?? 0),
    comment_count: 0,
    created_at: String(row.created_at ?? ""),
  };
}

export async function downloadPublicBundle(bundlePath: string): Promise<PublicBundle> {
  const client = requireSupabaseClient();
  const { data, error } = await client.storage.from("public-bundles").download(bundlePath);
  if (error || !data) {
    throw new Error(error?.message || "Could not download this public workspace.");
  }
  const text = await data.text();
  const parsed = JSON.parse(text) as unknown;
  if (!parsed || typeof parsed !== "object") {
    throw new Error("This workspace bundle could not be read.");
  }
  return parsed as PublicBundle;
}

// ---------------------------------------------------------------------------
// Comments & Reports (Stage G)
// ---------------------------------------------------------------------------

export async function listComments(
  workspaceId: string,
  options?: { afterCreatedAt?: string | null; limit?: number },
): Promise<PublicCommentRow[]> {
  const client = getSupabaseClient();
  if (!client) return [];
  let query = client
    .from("comments")
    .select("id, workspace_id, author_id, body, blocked, created_at")
    .eq("workspace_id", workspaceId)
    .eq("blocked", false)
    .order("created_at", { ascending: true })
    .limit(options?.limit ?? 20);
  if (options?.afterCreatedAt) {
    query = query.gt("created_at", options.afterCreatedAt);
  }
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  const rows = (data as PublicCommentRow[]) ?? [];
  const authorIds = Array.from(new Set(rows.map((r) => r.author_id)));
  const profilesMap = new Map<string, { display_name: string; avatar_path: string | null }>();
  if (authorIds.length > 0) {
    const { data: profs } = await client
      .from("profiles")
      .select("id, display_name, avatar_path")
      .in("id", authorIds);
    for (const p of (profs as Array<{ id: string; display_name: string; avatar_path: string | null }>) ?? []) {
      profilesMap.set(p.id, { display_name: p.display_name, avatar_path: p.avatar_path });
    }
  }
  return rows.map((r) => {
    const prof = profilesMap.get(r.author_id);
    return {
      ...r,
      author_name: prof?.display_name ?? "Panga user",
      author_avatar_path: prof?.avatar_path ?? null,
    };
  });
}

export async function createComment(workspaceId: string, body: string): Promise<PublicCommentRow> {
  const client = requireSupabaseClient();
  const uid = await requireSignedInUserId();
  const clean = body.trim();
  if (!clean || clean.length > MAX_COMMENT_LEN) {
    throw new Error(`Comment must be between 1 and ${MAX_COMMENT_LEN} characters.`);
  }

  const existingProfile = await fetchMyCloudProfile();
  if (!existingProfile) {
    const { data: authData } = await client.auth.getUser();
    const fallbackName =
      (authData.user?.user_metadata?.full_name as string | undefined) ||
      (authData.user?.email?.split("@")[0] ?? "Panga user");
    await upsertMyCloudProfile({
      displayName: fallbackName.slice(0, MAX_PROFILE_NAME_LEN) || "Panga user",
    });
  }

  const { data, error } = await client
    .from("comments")
    .insert({
      workspace_id: workspaceId,
      author_id: uid,
      body: clean,
    })
    .select("id, workspace_id, author_id, body, blocked, created_at")
    .single();
  if (error) throw new Error(error.message);
  const prof = await fetchMyCloudProfile().catch(() => null);
  return {
    ...(data as PublicCommentRow),
    author_name: prof?.display_name ?? "You",
    author_avatar_path: prof?.avatar_path ?? null,
  };
}

export async function deleteComment(commentId: string): Promise<void> {
  const client = requireSupabaseClient();
  await requireSignedInUserId();
  const { error } = await client.from("comments").delete().eq("id", commentId);
  if (error) throw new Error(error.message);
}

export async function submitReport(input: {
  workspaceId?: string;
  commentId?: string;
  reason?: string;
}): Promise<void> {
  const client = requireSupabaseClient();
  const uid = await requireSignedInUserId();
  const hasWs = Boolean(input.workspaceId);
  const hasComment = Boolean(input.commentId);
  if (hasWs === hasComment) {
    throw new Error("Report must target either one workspace or one comment.");
  }
  const cleanReason = (input.reason ?? "").trim().slice(0, MAX_REPORT_REASON_LEN);
  const { error } = await client.from("reports").insert({
    workspace_id: input.workspaceId ?? null,
    comment_id: input.commentId ?? null,
    reporter_id: uid,
    reason: cleanReason || null,
  });
  if (error) throw new Error(error.message);
}
