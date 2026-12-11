import { useState, type FormEvent } from "react";
import { spellCheckInputProps, useSpellCheckEnabled } from "../../data/useSpellCheck";
import { publishComposeTarget } from "../orb/orbCompose";

export interface FolderLike {
  id: string;
  parentFolderId: string | null;
}

/** Collect every folder ID in `rootIds` plus all nested descendants to avoid parent cycles. */
export function collectDescendantFolderIds<F extends FolderLike>(
  folders: readonly F[],
  rootIds: readonly string[]
): Set<string> {
  const blocked = new Set(rootIds);
  const queue = [...rootIds];
  while (queue.length > 0) {
    const parentId = queue.shift()!;
    for (const f of folders) {
      if (f.parentFolderId === parentId && !blocked.has(f.id)) {
        blocked.add(f.id);
        queue.push(f.id);
      }
    }
  }
  return blocked;
}

interface MoveNewFolderFormProps {
  placeholder?: string;
  disabled?: boolean;
  onCreateAndMove: (folderTitle: string) => void | Promise<void>;
}

export function MoveNewFolderForm({
  placeholder = "New folder name…",
  disabled = false,
  onCreateAndMove,
}: MoveNewFolderFormProps) {
  const { enabled: spellCheckEnabled } = useSpellCheckEnabled();
  const spellInput = spellCheckInputProps(spellCheckEnabled);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    e.stopPropagation();
    const clean = title.trim();
    if (!clean || busy || disabled) return;
    setBusy(true);
    try {
      await onCreateAndMove(clean);
      setTitle("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="sk-move-new-folder-form" onSubmit={(e) => void handleSubmit(e)}>
      <input
        type="text"
        value={title}
        placeholder={placeholder}
        aria-label="New folder name"
        disabled={busy || disabled}
        onFocus={(e) => publishComposeTarget(e.currentTarget, "New folder")}
        onChange={(e) => setTitle(e.target.value)}
        {...spellInput}
      />
      <button
        type="submit"
        className="btn-primary btn-small clickable"
        disabled={busy || disabled || !title.trim()}
      >
        {busy ? "Creating…" : "Create & move"}
      </button>
    </form>
  );
}
