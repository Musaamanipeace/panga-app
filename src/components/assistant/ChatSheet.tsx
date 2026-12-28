import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";
import {
  listConversations,
  createConversation,
  listMessages,
  addMessage,
  deleteConversation,
  pruneExpiredConversations,
  type Message,
} from "../../data/conversations";
import { type ChatMessage } from "../../ai/chat";
import { ModelNotFoundError } from "../../ai/providers";
import { LocalModelError } from "../../ai/local/llmClient";
import { isLocalAiModeEnabled } from "../../ai/local/models";
import {
  executeAgentAction,
  isDestructiveAction,
  notifyWorkspaceUpdated,
  runAgentTurn,
} from "../../ai/agent";
import { withHistory } from "../../data/history";
import { getAssistantAutonomy } from "../../data/accountSettings";
import { reportUserError } from "../../utils/userMessages";
import {
  formatWorkspaceLabel,
  getActiveWorkspace,
  getActiveWorkspaceId,
} from "../../data/workspaces";
import {
  loadReferenceIndex,
  navigateToReference,
  type ReferenceIndex,
  type ReferenceRouteTarget,
} from "../../data/referenceRoutes";
import { newId } from "../../data/utils";
import { showToast, useAsync } from "../ui";
import Composer from "./Composer";
import { PANGA_REMOTE_APPLIED_EVENT } from "../../sync/remoteEvents";
import ConversationHistory from "./ConversationHistory";
import MessageList from "./MessageList";
import UndoSnackbar from "./UndoSnackbar";
import {
  isCreateAction,
  pruneExpiredUndo,
  UNDO_EXPIRY_MS,
  UNDO_SNACKBAR_MS,
  type PendingApproval,
  type UndoEntry,
} from "./types";
import {
  clearComposeTarget,
  focusComposerSync,
  publishComposeTarget,
  setOverlayOpen,
} from "../orb/orbCompose";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  restoreFocusTo?: HTMLElement | null;
  variant?: "sheet" | "tab";
}

export default function ChatSheet({ open, onOpenChange, restoreFocusTo, variant = "sheet" }: Props) {
  const isTab = variant === "tab";
  const [conversationId, setConversationId] = useState<string | null>(null);
  // A blank chat opened with "+"; the conversation is saved on the first send.
  const [draft, setDraft] = useState(false);
  const [historyTab, setHistoryTab] = useState<"conversations" | "activity">("conversations");
  const [text, setText] = useState("");
  const [composing, setComposing] = useState(false);
  const [clarifying, setClarifying] = useState<{ question: string; options: string[] } | null>(null);
  const [approvals, setApprovals] = useState<PendingApproval[]>([]);
  const [undoEntries, setUndoEntries] = useState<UndoEntry[]>([]);
  const [activeSnackbar, setActiveSnackbar] = useState<UndoEntry | null>(null);
  const [failedMessages, setFailedMessages] = useState<Record<string, string>>({});
  const [toolStepsByMessage, setToolStepsByMessage] = useState<Record<string, string>>({});
  const [waitSeconds, setWaitSeconds] = useState<number | null>(null);
  const [streamingText, setStreamingText] = useState("");
  const [localMode, setLocalMode] = useState(() => isLocalAiModeEnabled());
  const [error, setError] = useState<string | null>(null);
  const [isModelError, setIsModelError] = useState(false);
  const [isLocalError, setIsLocalError] = useState(false);
  const [dragOffsetY, setDragOffsetY] = useState(0);
  const [viewportStyle, setViewportStyle] = useState<{ height?: string; top?: string }>({});
  const [refIndex, setRefIndex] = useState<ReferenceIndex | null>(null);
  const [activeWsId, setActiveWsId] = useState<string>(() => getActiveWorkspaceId());

  const sheetRef = useRef<HTMLDivElement>(null);
  const composerInputRef = useRef<HTMLTextAreaElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const dragStartYRef = useRef<number | null>(null);
  const lastFocusedBeforeOpenRef = useRef<HTMLElement | null>(null);

  const navigate = useNavigate();
  const location = useLocation();
  const workspaceLabel = formatWorkspaceLabel(getActiveWorkspace());

  const conversations = useAsync(listConversations, []);
  const messages = useAsync(
    () => (conversationId ? listMessages(conversationId) : Promise.resolve([] as Message[])),
    [conversationId]
  );

  useEffect(() => {
    pruneExpiredConversations();
  }, []);

  useEffect(() => {
    const syncLocalMode = () => setLocalMode(isLocalAiModeEnabled());
    window.addEventListener("panga-local-ai-mode-updated", syncLocalMode);
    window.addEventListener("panga-settings-updated", syncLocalMode);
    return () => {
      window.removeEventListener("panga-local-ai-mode-updated", syncLocalMode);
      window.removeEventListener("panga-settings-updated", syncLocalMode);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const refreshIndex = () => {
      setActiveWsId(getActiveWorkspaceId());
      void loadReferenceIndex().then((idx) => {
        if (!cancelled) setRefIndex(idx);
      });
    };
    refreshIndex();
    window.addEventListener("panga-data-updated", refreshIndex);
    window.addEventListener(PANGA_REMOTE_APPLIED_EVENT, refreshIndex);
    window.addEventListener("panga-workspace-switched", refreshIndex);
    return () => {
      cancelled = true;
      window.removeEventListener("panga-data-updated", refreshIndex);
      window.removeEventListener(PANGA_REMOTE_APPLIED_EVENT, refreshIndex);
      window.removeEventListener("panga-workspace-switched", refreshIndex);
    };
  }, [open, messages.data]);

  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent("panga-assistant-status", {
        detail: {
          thinking: composing,
          pendingCount: approvals.length,
          hasError: Boolean(error || Object.keys(failedMessages).length > 0),
        },
      })
    );
  }, [composing, approvals.length, error, failedMessages]);

  useEffect(() => {
    const onRetryEvent = () => {
      const failedIds = Object.keys(failedMessages);
      if (failedIds.length > 0) {
        const list = messages.data ?? [];
        const latestFailed = [...list].reverse().find((m) => failedMessages[m.id]);
        if (latestFailed) {
          void sendMessage(latestFailed.text, latestFailed.id);
          return;
        }
      }
      setError(null);
    };
    window.addEventListener("panga-assistant-retry", onRetryEvent);
    return () => window.removeEventListener("panga-assistant-retry", onRetryEvent);
  });

  useEffect(() => {
    if (!activeSnackbar) return;
    const timer = window.setTimeout(() => {
      setActiveSnackbar((cur) => (cur?.id === activeSnackbar.id ? null : cur));
    }, UNDO_SNACKBAR_MS);
    return () => window.clearTimeout(timer);
  }, [activeSnackbar]);

  // Keyboard-aware sizing via visualViewport (skip inline overrides for tab variant or when CSS --active-kb-height is managing the inset).
  useEffect(() => {
    if (!open || isTab) {
      setViewportStyle({});
      return;
    }
    const vv = window.visualViewport;
    if (!vv) return;
    const updateViewport = () => {
      const root = document.documentElement;
      if (root.hasAttribute("data-panga-kb-open") || root.hasAttribute("data-native-kb-open")) {
        setViewportStyle({});
        return;
      }
      if (vv.height < window.innerHeight - 80) {
        const targetH = Math.max(260, Math.floor(vv.height * 0.92));
        setViewportStyle({
          height: `${targetH}px`,
          top: `${Math.max(0, Math.floor(vv.offsetTop + vv.height - targetH))}px`,
        });
      } else {
        setViewportStyle({});
      }
    };
    updateViewport();
    vv.addEventListener("resize", updateViewport);
    vv.addEventListener("scroll", updateViewport);
    window.addEventListener("panga-kb-state", updateViewport);
    return () => {
      vv.removeEventListener("resize", updateViewport);
      vv.removeEventListener("scroll", updateViewport);
      window.removeEventListener("panga-kb-state", updateViewport);
    };
  }, [open, isTab]);

  const closeSheet = useCallback(() => {
    if (isTab) return;
    setDragOffsetY(0);
    onOpenChange(false);
  }, [isTab, onOpenChange]);

  const handleOpenReference = useCallback(
    async (target: ReferenceRouteTarget) => {
      if (target.missingItemLabel) {
        showToast(
          `"${target.missingItemLabel}" is no longer available — opening ${target.targetTab ?? "home"}.`,
          "info"
        );
      }
      await navigateToReference(target, navigate, {
        onBeforeNavigate: isTab ? undefined : closeSheet,
      });
    },
    [navigate, closeSheet, isTab]
  );

  // Focus trap + Escape + restore focus on close (modal sheet variant only).
  useEffect(() => {
    if (isTab) {
      if (!open) {
        clearComposeTarget(composerInputRef.current);
      }
      return;
    }
    setOverlayOpen("assistantChat", open);
    if (!open) {
      clearComposeTarget(composerInputRef.current);
      const target = restoreFocusTo ?? lastFocusedBeforeOpenRef.current;
      if (target && typeof target.focus === "function" && target.isConnected) {
        target.focus();
      }
      lastFocusedBeforeOpenRef.current = null;
      return () => setOverlayOpen("assistantChat", false);
    }

    lastFocusedBeforeOpenRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setUndoEntries((prev) => pruneExpiredUndo(prev));

    const focusTimer = window.setTimeout(() => {
      if (composerInputRef.current) {
        focusComposerSync(composerInputRef.current, { label: "Assistant" });
      } else {
        sheetRef.current?.focus();
      }
    }, 0);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeSheet();
        return;
      }
      if (e.key === "Tab" && sheetRef.current) {
        const focusables = [...sheetRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])'
        )].filter((el) => el.offsetParent !== null || document.activeElement === el);
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", onKeyDown);
      setOverlayOpen("assistantChat", false);
    };
  }, [open, isTab, closeSheet, restoreFocusTo]);

  function recordUndoEntry(entry: UndoEntry) {
    setUndoEntries((prev) => [entry, ...pruneExpiredUndo(prev)]);
    setActiveSnackbar(entry);
  }

  const startNew = useCallback(async () => {
    const c = await createConversation("New conversation");
    setConversationId(c.id);
    setHistoryTab("conversations");
    setApprovals([]);
    setClarifying(null);
    setError(null);
    onOpenChange(true);
    conversations.reload();
  }, [onOpenChange, conversations]);

  const showHistory = conversationId === null && !draft;

  function startTyping() {
    // Render the text box inside the tap so phones allow the keyboard to open.
    flushSync(() => {
      setDraft(true);
      setApprovals([]);
      setClarifying(null);
      setError(null);
    });
    focusComposerSync(composerInputRef.current, { label: "Assistant" });
  }

  const contextActionRef = useRef<(action: string) => void>(() => {});
  contextActionRef.current = (action: string) => {
    if (!open) return;
    if (action === "close") {
      closeSheet();
      return;
    }
    if (action === "new_conversation") {
      void startNew().then(() => {
        window.setTimeout(() => {
          focusComposerSync(composerInputRef.current, { label: "Assistant" });
        }, 0);
      });
      return;
    }
    if (action === "write_message" || action === "dictate_message") {
      const ensureComposer = conversationId === null ? startNew() : Promise.resolve();
      void ensureComposer.then(() => {
        window.setTimeout(() => {
          const el = composerInputRef.current;
          if (!el) return;
          focusComposerSync(el, { caretToEnd: true, label: "Assistant" });
          if (action === "dictate_message") {
            window.dispatchEvent(new CustomEvent("panga-voice-toggle", { detail: { target: el } }));
          }
        }, 0);
      });
    }
  };

  useEffect(() => {
    if (open && conversationId !== null && composerInputRef.current) {
      publishComposeTarget(composerInputRef.current, "Assistant");
    }
  }, [open, conversationId]);

  useEffect(() => {
    const onContextAction = (e: Event) => {
      const detail = (e as CustomEvent<{ domain?: string; action?: string }>).detail;
      if (detail?.domain !== "assistant" || !detail.action) return;
      contextActionRef.current(detail.action);
    };
    const onCloseOverlays = (e: Event) => {
      if (isTab) return;
      const except = (e as CustomEvent<{ except?: string }>).detail?.except;
      if (except === "chat" || except === "assistant" || except === "this_screen") return;
      if (open) closeSheet();
    };
    window.addEventListener("panga-context-action", onContextAction);
    window.addEventListener("panga-close-overlays", onCloseOverlays);
    return () => {
      window.removeEventListener("panga-context-action", onContextAction);
      window.removeEventListener("panga-close-overlays", onCloseOverlays);
    };
  }, [open, isTab, closeSheet]);

  async function runUndo(entry: UndoEntry) {
    if (Date.now() - entry.createdAt >= UNDO_EXPIRY_MS) {
      setUndoEntries((prev) => prev.filter((u) => u.id !== entry.id));
      setActiveSnackbar((cur) => (cur?.id === entry.id ? null : cur));
      showToast("That undo entry expired after 24 hours.", "info");
      return;
    }
    try {
      await entry.undo();
      notifyWorkspaceUpdated();
      setUndoEntries((prev) => prev.filter((u) => u.id !== entry.id));
      setActiveSnackbar((cur) => (cur?.id === entry.id ? null : cur));
      if (conversationId) {
        await addMessage(conversationId, "assistant", `Undid: ${entry.summary}`);
        messages.reload();
      }
      showToast(`Undid: ${entry.summary}`, "info");
    } catch (err) {
      setError(reportUserError(err, { action: "undo that action", area: "storage", scope: "ChatSheet.undo" }));
    }
  }

  async function executeBatchActions(
    items: PendingApproval[],
    targetConvId: string | null,
    labelPrefix = "Approved"
  ) {
    const completed: Array<{ id: string; summary: string; undo?: () => Promise<void> }> = [];
    for (const item of items) {
      try {
        const exec = await withHistory(`assistant: ${item.action.type}`, () =>
          executeAgentAction(item.action, { navigate })
        );
        completed.push({
          id: item.id,
          summary: exec.summary,
          undo: exec.undo,
        });
      } catch (err) {
        setError(reportUserError(err, { action: "run that action", area: "general", scope: "ChatSheet.action" }));
        break;
      }
    }

    if (completed.length > 0) {
      const doneIds = new Set(completed.map((c) => c.id));
      setApprovals((prev) => prev.filter((a) => !doneIds.has(a.id)));

      if (targetConvId) {
        const summaryLine =
          completed.length === 1
            ? `${labelPrefix}: ${completed[0].summary}`
            : `${labelPrefix} ${completed.length} changes: ${completed.map((c) => c.summary).join("; ")}`;
        await addMessage(targetConvId, "assistant", summaryLine);
        messages.reload();
      }

      const undoables = completed.filter(
        (c): c is { id: string; summary: string; undo: () => Promise<void> } => Boolean(c.undo)
      );
      if (undoables.length === 1) {
        recordUndoEntry({
          id: newId(),
          summary: undoables[0].summary,
          createdAt: Date.now(),
          undo: undoables[0].undo,
        });
      } else if (undoables.length > 1) {
        recordUndoEntry({
          id: newId(),
          summary: `Applied ${undoables.length} changes`,
          createdAt: Date.now(),
          undo: async () => {
            for (let i = undoables.length - 1; i >= 0; i--) {
              await undoables[i].undo();
            }
          },
        });
      } else {
        showToast(completed[0].summary, "success");
      }
    }
  }

  async function sendMessage(rawText: string, retryMessageId?: string) {
    const userText = rawText.trim();
    if (!userText || composing) return;

    setError(null);
    setIsModelError(false);
    setIsLocalError(false);
    setWaitSeconds(null);
    setStreamingText("");
    setClarifying(null);
    setComposing(true);

    const ac = new AbortController();
    abortControllerRef.current = ac;

    let convId = conversationId;
    let userMessageId = retryMessageId;

    try {
      if (!convId) {
        const c = await createConversation(userText.slice(0, 30));
        convId = c.id;
        setConversationId(c.id);
        conversations.reload();
      }

      if (!userMessageId) {
        const saved = await addMessage(convId, "user", userText);
        userMessageId = saved.id;
        // Input is cleared only after the message is safely persisted in IndexedDB.
        setText("");
        messages.reload();
      } else {
        setFailedMessages((prev) => {
          const next = { ...prev };
          delete next[userMessageId!];
          return next;
        });
      }

      const allMsgs = await listMessages(convId);
      const currentRoute = `${location.pathname}${location.search}`;
      const workingMessages: ChatMessage[] = allMsgs.map((m) => ({
        role: m.role === "user" ? "user" : "assistant",
        content: m.text,
      }));

      const turn = await runAgentTurn(workingMessages, currentRoute, navigate, {
        signal: ac.signal,
        onCountdown: (sec) => setWaitSeconds(sec),
        onToken: (_delta, fullText) => setStreamingText(fullText),
      });
      setWaitSeconds(null);
      setStreamingText("");

      if (turn.clarify) {
        setClarifying(turn.clarify);
        if (turn.needsRetry && userMessageId) {
          setFailedMessages((prev) => ({
            ...prev,
            [userMessageId!]: turn.retryMessage || "Couldn't get a usable reply. Please try again.",
          }));
        }
        return;
      }

      if (turn.needsRetry) {
        const msg = turn.retryMessage || "Couldn't get a usable reply. Please try again.";
        if (userMessageId) {
          setFailedMessages((prev) => ({ ...prev, [userMessageId!]: msg }));
        }
        setError(msg);
        return;
      }

      const displayReply = [turn.cleanText, turn.uiSummaries.length ? `(${turn.uiSummaries.join(" · ")})` : ""]
        .filter(Boolean)
        .join("\n\n");

      const stepParts: string[] = [];
      if (turn.readSummaries?.length) stepParts.push(turn.readSummaries.join(" · "));
      if (turn.uiSummaries?.length) stepParts.push(turn.uiSummaries.join(" · "));
      if (turn.actions.length > 0) stepParts.push(`Drafted ${turn.actions.length} change${turn.actions.length === 1 ? "" : "s"}`);
      const stepSummary = stepParts.join(" · ");

      if (displayReply) {
        const savedReply = await addMessage(convId, "assistant", displayReply);
        if (stepSummary) {
          setToolStepsByMessage((prev) => ({ ...prev, [savedReply.id]: stepSummary }));
        }
        messages.reload();
      }

      if (turn.actions.length > 0) {
        const queued: PendingApproval[] = turn.actions.map((act) => ({
          id: newId(),
          action: act,
          destructive: isDestructiveAction(act.type),
        }));

        const autonomy = getAssistantAutonomy();
        const forceAsk = isLocalAiModeEnabled();
        const autoRun: PendingApproval[] = [];
        const needAsk: PendingApproval[] = [];
        for (const item of queued) {
          if (forceAsk) {
            needAsk.push(item);
          } else if (autonomy === "auto_all_safe" && !item.destructive) {
            autoRun.push(item);
          } else if (autonomy === "auto_create" && !item.destructive && isCreateAction(item.action.type)) {
            autoRun.push(item);
          } else {
            needAsk.push(item);
          }
        }

        if (needAsk.length > 0) {
          setApprovals((prev) => [...prev, ...needAsk]);
        }
        if (autoRun.length > 0) {
          await executeBatchActions(autoRun, convId, "Auto-approved");
        }
      }
    } catch (err) {
      setWaitSeconds(null);
      setStreamingText("");
      if (err instanceof DOMException && err.name === "AbortError") {
        setError("Stopped.");
      } else if (err instanceof LocalModelError) {
        setIsLocalError(true);
        setError(err.message);
      } else {
        const msg = reportUserError(err, { action: "get an AI reply", area: "ai", scope: "ChatSheet.turn" });
        if (err instanceof ModelNotFoundError) {
          setIsModelError(true);
          setError(msg);
        } else if (userMessageId) {
          setFailedMessages((prev) => ({ ...prev, [userMessageId!]: msg }));
        } else {
          setError(msg);
        }
      }
    } finally {
      if (abortControllerRef.current === ac) {
        abortControllerRef.current = null;
      }
      setWaitSeconds(null);
      setStreamingText("");
      setComposing(false);
    }
  }

  function handleStop() {
    abortControllerRef.current?.abort();
  }

  function editFailedMessage(m: Message) {
    setText(m.text);
    setFailedMessages((prev) => {
      const next = { ...prev };
      delete next[m.id];
      return next;
    });
    setTimeout(() => composerInputRef.current?.focus(), 0);
  }

  function handleRegenerateFromMessage(assistantMsg: Message) {
    const list = messages.data ?? [];
    const idx = list.findIndex((m) => m.id === assistantMsg.id);
    if (idx <= 0) return;
    for (let i = idx - 1; i >= 0; i--) {
      if (list[i].role === "user") {
        void sendMessage(list[i].text, list[i].id);
        return;
      }
    }
  }

  async function handleApproveIds(ids: string[]) {
    const idSet = new Set(ids);
    const chosen = approvals.filter((a) => idSet.has(a.id));
    if (chosen.length === 0) return;
    await executeBatchActions(chosen, conversationId, "Approved");
  }

  function handleDismissIds(ids: string[]) {
    const idSet = new Set(ids);
    setApprovals((prev) => prev.filter((a) => !idSet.has(a.id)));
  }

  function handleEditApprovalTitle(id: string, nextTitle: string) {
    setApprovals((prev) => {
      const target = prev.find((a) => a.id === id);
      if (!target) return prev;
      const oldTitle = String(target.action.data?.title ?? "");
      const isParent = !target.action.data?.parentTaskTitle;
      return prev.map((a) => {
        if (a.id === id) {
          return {
            ...a,
            action: {
              ...a.action,
              description: isParent ? `Task: ${nextTitle}` : `Subtask: ${nextTitle}`,
              data: { ...a.action.data, title: nextTitle },
            },
          };
        }
        if (isParent && oldTitle && a.action.data?.parentTaskTitle === oldTitle) {
          return {
            ...a,
            action: {
              ...a.action,
              data: { ...a.action.data, parentTaskTitle: nextTitle },
            },
          };
        }
        return a;
      });
    });
  }

  if (!open) return null;

  const activeUndoEntries = pruneExpiredUndo(undoEntries);
  const routeKey = `${location.pathname}${location.search}`;

  const dragHandle = !isTab && (
    <div
      className="assistant-drag-handle"
      aria-hidden="true"
      onPointerDown={(e) => {
        dragStartYRef.current = e.clientY;
        e.currentTarget.setPointerCapture?.(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (dragStartYRef.current === null) return;
        const dy = Math.max(0, e.clientY - dragStartYRef.current);
        setDragOffsetY(dy);
      }}
      onPointerUp={(e) => {
        if (dragStartYRef.current !== null && e.clientY - dragStartYRef.current >= 64) {
          dragStartYRef.current = null;
          closeSheet();
          return;
        }
        dragStartYRef.current = null;
        setDragOffsetY(0);
      }}
      onPointerCancel={() => {
        dragStartYRef.current = null;
        setDragOffsetY(0);
      }}
    >
      <span className="assistant-drag-pill" />
    </div>
  );

  const innerContent = (
    <>
      <header className={`drawer-header assistant-header${isTab ? " assistant-tab-header" : ""}`}>
        <div className="assistant-header-left">
          {!isTab && <h2 className="assistant-header-title">Assistant</h2>}
          <span
            className="assistant-workspace-chip"
            title={`Reads all workspaces. New items save to Main unless you name another workspace (viewing: ${workspaceLabel})`}
          >
            {localMode ? "On-device · Main" : "All workspaces · Main"}
          </span>
        </div>
        <div className="btn-row assistant-header-actions">
          <button
            type="button"
            className={`btn-secondary btn-small clickable${showHistory ? " tab-btn-active" : ""}`}
            aria-pressed={showHistory}
            onClick={() => {
              setDraft(false);
              setConversationId(null);
              setError(null);
            }}
            data-tip="View conversation history & undo activity"
            data-tip-pos="bottom"
          >
            History
          </button>
          <button
            type="button"
            className="btn-secondary btn-small clickable"
            onClick={() => void startNew()}
            data-tip="Start a new conversation"
            data-tip-pos="bottom"
            data-tip-align="right"
          >
            New
          </button>
          {!isTab && (
            <button
              type="button"
              className="modal-close-x clickable"
              aria-label="Close assistant"
              onClick={closeSheet}
            >
              ×
            </button>
          )}
        </div>
      </header>

      <div className={`drawer-body assistant-body${isTab ? " assistant-tab-body" : ""}`}>
          {showHistory ? (
            <ConversationHistory
              onStartTyping={startTyping}
              historyTab={historyTab}
              onChangeTab={(nextTab) => {
                if (nextTab === "activity") {
                  setUndoEntries((prev) => pruneExpiredUndo(prev));
                }
                setHistoryTab(nextTab);
              }}
              conversations={conversations.data ?? []}
              onSelectConversation={(id) => {
                setConversationId(id);
                setError(null);
              }}
              onDeleteConversation={async (id) => {
                await deleteConversation(id);
                conversations.reload();
              }}
              activityEntries={activeUndoEntries}
              onUndoEntry={(entry) => void runUndo(entry)}
              onClearActivity={() => {
                setUndoEntries([]);
                setActiveSnackbar(null);
              }}
            />
          ) : (
            <>
              {error && (
                <div className="error-banner" style={{ margin: "8px 12px 0", padding: 8 }}>
                  <p style={{ margin: 0, fontSize: 13 }}>{error}</p>
                  <div style={{ display: "flex", gap: 8, marginTop: 6, flexWrap: "wrap" }}>
                    {isModelError && (
                      <button
                        type="button"
                        className="btn-primary btn-small clickable"
                        onClick={() => {
                          closeSheet();
                          navigate("/settings?section=ai");
                        }}
                      >
                        Choose model
                      </button>
                    )}
                    {isLocalError && (
                      <button
                        type="button"
                        className="btn-primary btn-small clickable"
                        onClick={() => {
                          closeSheet();
                          navigate("/settings?section=local-ai");
                        }}
                      >
                        Local AI settings
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-secondary btn-small clickable"
                      onClick={() => {
                        setError(null);
                        setIsModelError(false);
                        setIsLocalError(false);
                      }}
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              )}

              <MessageList
                messages={messages.data ?? []}
                routeKey={routeKey}
                failedMessages={failedMessages}
                toolStepsByMessage={toolStepsByMessage}
                approvals={approvals}
                composing={composing}
                localMode={localMode}
                onStop={handleStop}
                waitSeconds={waitSeconds}
                streamingText={streamingText}
                referenceIndex={refIndex}
                activeWorkspaceId={activeWsId}
                onOpenReference={handleOpenReference}
                onRetryMessage={(m) => void sendMessage(m.text, m.id)}
                onEditFailedMessage={editFailedMessage}
                onRegenerateFromMessage={handleRegenerateFromMessage}
                onPickSuggestion={(prompt) => void sendMessage(prompt)}
                onApproveIds={handleApproveIds}
                onDismissIds={handleDismissIds}
                onEditApprovalTitle={handleEditApprovalTitle}
              />

              <UndoSnackbar
                entry={activeSnackbar}
                onUndo={(entry) => void runUndo(entry)}
                onDismiss={() => setActiveSnackbar(null)}
              />

              <Composer
                text={text}
                onChangeText={setText}
                composing={composing}
                clarifying={clarifying}
                onResolveClarify={(opt) => {
                  setClarifying(null);
                  void sendMessage(`[Selected: ${opt}]`);
                }}
                onDismissClarify={() => setClarifying(null)}
                onSubmit={(e) => {
                  e.preventDefault();
                  void sendMessage(text);
                }}
                onRunCommand={(cmd) => void sendMessage(cmd)}
                onStop={handleStop}
                inputRef={composerInputRef}
              />
            </>
          )}
      </div>
      {!isTab && (
        <div className="panel-foot-row" style={{ padding: "8px 14px", marginTop: 0 }}>
          <button type="button" className="btn-secondary btn-small clickable" onClick={closeSheet}>
            Close
          </button>
        </div>
      )}
    </>
  );

  if (isTab) {
    return (
      <section className="pg-card assistant-tab-surface" aria-label="Assistant">
        {innerContent}
      </section>
    );
  }

  return (
    <div
      id="assistant-panel"
      className="drawer-backdrop assistant-sheet-backdrop"
      onClick={(e) => {
        if (e.target instanceof Element && e.target.closest("[data-orb-ui]")) return;
        closeSheet();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Assistant"
    >
      <div
        ref={sheetRef}
        tabIndex={-1}
        className="drawer-panel assistant-panel assistant-sheet"
        style={{
          ...viewportStyle,
          ...(dragOffsetY > 0 ? { transform: `translateY(${dragOffsetY}px)` } : {}),
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {dragHandle}
        {innerContent}
      </div>
    </div>
  );
}
