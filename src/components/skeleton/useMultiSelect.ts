import { useCallback, useMemo, useState } from "react";

const KEY_SEP = "::";

export function makeSelectKey(workspaceId: string, id: string): string {
  return `${workspaceId}${KEY_SEP}${id}`;
}

export function parseSelectKey(key: string): { workspaceId: string; id: string } {
  const idx = key.indexOf(KEY_SEP);
  if (idx === -1) {
    return { workspaceId: "", id: key };
  }
  return {
    workspaceId: key.slice(0, idx),
    id: key.slice(idx + KEY_SEP.length),
  };
}

export function useMultiSelect() {
  const [selectMode, setSelectMode] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());

  const enterSelectMode = useCallback((initialKey?: string) => {
    setSelectMode(true);
    setSelectedKeys(initialKey ? new Set([initialKey]) : new Set());
  }, []);

  const exitSelectMode = useCallback(() => {
    setSelectMode(false);
    setSelectedKeys(new Set());
  }, []);

  const toggleKey = useCallback((key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const selectAllKeys = useCallback((keys: string[]) => {
    setSelectedKeys(new Set(keys));
  }, []);

  const clearSelection = useCallback(() => {
    setSelectedKeys(new Set());
  }, []);

  const isSelected = useCallback((key: string) => selectedKeys.has(key), [selectedKeys]);

  const selectedArray = useMemo(() => Array.from(selectedKeys), [selectedKeys]);

  return {
    selectMode,
    selectedKeys,
    selectedArray,
    selectedCount: selectedKeys.size,
    enterSelectMode,
    exitSelectMode,
    toggleKey,
    selectAllKeys,
    clearSelection,
    isSelected,
  };
}
