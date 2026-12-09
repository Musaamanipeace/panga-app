// src/data/resources.ts
// Minimal helpers backing local clipboard clips stored in db.resources.
import { db, type Resource, type ResourceCategory } from "./db";
import { newId, now } from "./utils";

export type { Resource, ResourceCategory };

export interface CreateResourceInput {
  category: ResourceCategory;
  title: string;
  tags?: string[];
  url?: string | null;
  body?: string | null;
}

export async function createResource(input: CreateResourceInput): Promise<Resource> {
  if (!db.isOpen()) await db.open();
  const t = now();
  const resource: Resource = {
    id: newId(),
    projectId: null,
    category: input.category,
    title: input.title,
    tags: input.tags ?? [],
    url: input.url ?? null,
    provider: null,
    body: input.body ?? null,
    listItems: [],
    customFields: {},
    images: [],
    files: [],
    createdAt: t,
    updatedAt: t,
    syncStatus: "pending",
  };
  await db.resources.add(resource);
  return resource;
}

export interface UpdateResourceInput {
  title?: string;
  body?: string | null;
  url?: string | null;
  tags?: string[];
  customFields?: Record<string, string>;
}

export async function updateResource(id: string, changes: UpdateResourceInput): Promise<Resource | undefined> {
  if (!db.isOpen()) await db.open();
  const patch: Partial<Resource> = {
    updatedAt: now(),
    syncStatus: "pending",
  };
  if (changes.title !== undefined) patch.title = changes.title;
  if (changes.body !== undefined) patch.body = changes.body;
  if (changes.url !== undefined) patch.url = changes.url;
  if (changes.tags !== undefined) patch.tags = changes.tags;
  if (changes.customFields !== undefined) patch.customFields = changes.customFields;
  await db.resources.update(id, patch);
  return db.resources.get(id);
}

export async function deleteResource(id: string): Promise<void> {
  if (!db.isOpen()) await db.open();
  await db.resources.delete(id);
}
