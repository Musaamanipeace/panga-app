// src/cloud/publicTypes.ts
// Types and constants for Stage F (Profiles) and Stage G (People tab & public workspaces).

export const MAX_PROFILE_NAME_LEN = 40;
export const MAX_PROFILE_BIO_LEN = 400; // Confirmed by owner decision Q10.
export const MAX_PUBLIC_TITLE_LEN = 120;
export const MAX_PUBLIC_CAPTION_LEN = 280;
export const MAX_COMMENT_LEN = 500;
export const MAX_REPORT_REASON_LEN = 500;
export const MAX_PUBLIC_BUNDLE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_AVATAR_UPLOAD_BYTES = 100 * 1024; // 100 KB
export const MAX_PUBLIC_WORKSPACES_PER_USER = 10;

export const PUBLIC_VISIBILITIES = ["public", "unlisted", "private"] as const;
export type PublicVisibility = (typeof PUBLIC_VISIBILITIES)[number];

export const BUNDLE_DEFAULT_CATEGORIES = [
  "tasks",
  "notes",
  "lists",
  "links",
  "clipboard",
  "vocabulary",
  "reminders",
] as const;

export const BUNDLE_OPT_IN_CATEGORIES = [
  "thoughts",
  "dailyInsights",
  "trackRecord",
] as const;

export const ALL_BUNDLE_CATEGORIES = [
  ...BUNDLE_DEFAULT_CATEGORIES,
  ...BUNDLE_OPT_IN_CATEGORIES,
] as const;

export type BundleCategory = (typeof ALL_BUNDLE_CATEGORIES)[number];

export const BUNDLE_CATEGORY_LABELS: Record<BundleCategory, string> = {
  tasks: "Tasks & lists",
  notes: "Notes & folders",
  lists: "Plain lists",
  links: "Links & folders",
  clipboard: "Clipboard items",
  vocabulary: "Vocabulary",
  reminders: "Reminders",
  thoughts: "Thoughts",
  dailyInsights: "Daily insights",
  trackRecord: "Track record",
};

export interface PublicBundleCounts {
  tasks?: number;
  notes?: number;
  lists?: number;
  links?: number;
  clipboard?: number;
  vocabulary?: number;
  reminders?: number;
  thoughts?: number;
  dailyInsights?: number;
  trackRecord?: number;
}

export interface PublicBundle {
  version: 1;
  title: string;
  exportedAt: string;
  categories: BundleCategory[];
  taskListFolders?: Array<Record<string, unknown>>;
  taskLists?: Array<Record<string, unknown>>;
  tasks?: Array<Record<string, unknown>>;
  noteFolders?: Array<Record<string, unknown>>;
  notes?: Array<Record<string, unknown>>;
  lists?: Array<Record<string, unknown>>;
  listItems?: Array<Record<string, unknown>>;
  linkFolders?: Array<Record<string, unknown>>;
  links?: Array<Record<string, unknown>>;
  clipboard?: Array<Record<string, unknown>>;
  vocabulary?: Array<Record<string, unknown>>;
  reminderFolders?: Array<Record<string, unknown>>;
  reminders?: Array<Record<string, unknown>>;
  thoughts?: Array<Record<string, unknown>>;
  dailyInsights?: Array<Record<string, unknown>>;
  trackRecord?: Array<Record<string, unknown>>;
}

export interface PublicProfileRow {
  id: string;
  display_name: string;
  bio: string | null;
  avatar_path: string | null;
  blocked: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface DiscoverPerson {
  id: string;
  display_name: string;
  bio: string | null;
  avatar_path: string | null;
  workspace_count: number;
  latest_published_at?: string | null;
}

export interface SearchPerson {
  id: string;
  display_name: string;
  bio: string | null;
  avatar_path: string | null;
  workspace_count: number;
}

export interface PublicPostSummary {
  id: string;
  owner_id: string;
  display_name: string;
  avatar_path: string | null;
  title: string;
  caption: string;
  visibility?: PublicVisibility;
  counts: PublicBundleCounts;
  bundle_path: string;
  size_bytes: number;
  comment_count: number;
  created_at: string;
}

export interface MyPublishedWorkspace {
  id: string;
  owner_id: string;
  title: string;
  caption: string;
  visibility: PublicVisibility;
  counts: PublicBundleCounts;
  bundle_path: string;
  size_bytes: number;
  blocked: boolean;
  created_at: string;
  updated_at: string;
}

export interface PublicCommentRow {
  id: string;
  workspace_id: string;
  author_id: string;
  body: string;
  blocked: boolean;
  created_at: string;
  author_name?: string;
  author_avatar_path?: string | null;
}

export interface SecretScanHit {
  category: string;
  location: string;
  preview: string;
}
