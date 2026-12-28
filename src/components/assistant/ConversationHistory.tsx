import type { UndoEntry } from "./types";

interface Props {
  historyTab: "conversations" | "activity";
  onChangeTab: (tab: "conversations" | "activity") => void;
  conversations: { id: string; title: string; updatedAt: number }[];
  onSelectConversation: (id: string) => void;
  onDeleteConversation: (id: string) => void;
  activityEntries: UndoEntry[];
  onUndoEntry: (entry: UndoEntry) => void;
  onClearActivity: () => void;
  onStartTyping: () => void;
}

export default function ConversationHistory({
  historyTab,
  onChangeTab,
  conversations,
  onSelectConversation,
  onDeleteConversation,
  activityEntries,
  onUndoEntry,
  onClearActivity,
  onStartTyping,
}: Props) {
  return (
    <div className="assistant-history-view">
      <div className="assistant-history-tabs" role="tablist" aria-label="History sections">
        <button
          type="button"
          role="tab"
          aria-selected={historyTab === "conversations"}
          className={`tab-btn clickable ${historyTab === "conversations" ? "tab-btn-active" : ""}`}
          onClick={() => onChangeTab("conversations")}
        >
          Conversations
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={historyTab === "activity"}
          className={`tab-btn clickable ${historyTab === "activity" ? "tab-btn-active" : ""}`}
          onClick={() => onChangeTab("activity")}
        >
          Activity{activityEntries.length > 0 ? ` (${activityEntries.length})` : ""}
        </button>
      </div>
      <div className="assistant-log">
        {historyTab === "conversations" ? (
          conversations.length === 0 ? (
            <div className="empty-state" style={{ textAlign: "center", padding: 24 }}>
              No conversations yet. Tap + to start one.
            </div>
          ) : (
            <ul className="activity-list" style={{ flex: 1, overflow: "auto" }}>
              {conversations.map((c) => (
                <li key={c.id} className="activity-item" style={{ flexDirection: "row", justifyContent: "space-between" }}>
                  <button
                    type="button"
                    className="editable-view clickable"
                    style={{ flex: 1, textAlign: "left", padding: 6, background: "none", border: "none" }}
                    onClick={() => onSelectConversation(c.id)}
                  >
                    <div className="activity-title" style={{ fontWeight: 600 }}>{c.title}</div>
                    <div className="activity-time text-tiny">{new Date(c.updatedAt).toLocaleString()}</div>
                  </button>
                  <button
                    type="button"
                    className="btn-secondary btn-small clickable"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteConversation(c.id);
                    }}
                    data-tip="Delete this conversation"
                    data-tip-edge="left"
                  >
                    Delete
                  </button>
                </li>
              ))}
            </ul>
          )
        ) : activityEntries.length === 0 ? (
          <div className="empty-state" style={{ textAlign: "center", padding: 24 }}>
            No recent undoable actions (kept for 24h).
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div className="assistant-activity-head">
              <span className="text-tiny" style={{ color: "var(--color-text-muted)" }}>
                Undoable actions (kept for 24h)
              </span>
              <button type="button" className="btn-secondary btn-small clickable" onClick={onClearActivity}>
                Clear
              </button>
            </div>
            <ul className="activity-list">
              {activityEntries.map((entry) => (
                <li
                  key={entry.id}
                  className="activity-item"
                  style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}
                >
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="activity-title" style={{ fontWeight: 600 }}>{entry.summary}</div>
                    <div className="activity-time text-tiny">{new Date(entry.createdAt).toLocaleString()}</div>
                  </div>
                  <button type="button" className="btn-secondary btn-small clickable" onClick={() => onUndoEntry(entry)}>
                    Undo
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {historyTab === "conversations" && (
          <button
            type="button"
            className="assistant-start-btn clickable"
            aria-label="Start typing a new message"
            onClick={onStartTyping}
          >
            +
          </button>
        )}
      </div>
    </div>
  );
}
