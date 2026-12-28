// src/ai/local/commonCommands.ts
// Assistant plan Stage 2: everyday commands work every time via deterministic rules
// (no model needed), and casual chat is separated from commands so "hello" never
// triggers a tool call. Every write still proposes an approval card + Undo.
//
// Registry rules honored:
// - ERR-PARSE-002: no JS regex lookbehinds (capturing groups only).
// - ERR-PARSE-001: clean plain-language output only; no raw code/markup.

import type { AgentAction, AgentTurnResult } from "../agent";
import { getActiveWorkspaceId } from "../../data/workspaces";
import { runFindCommand } from "./slashCommands";

function formatLocalDateKey(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function stripEndPunctuation(text: string): string {
  return text.trim().replace(/[.?!,;]+$/, "").trim();
}

function stripQuotes(text: string): string {
  return text.trim().replace(/^["“']+|["”']+$/g, "").trim();
}

function capitalizeFirst(text: string): string {
  if (!text) return text;
  return text[0].toUpperCase() + text.slice(1);
}

function parseDueDateSuffix(raw: string): { title: string; dueDate: string | null; dueLabel: string } {
  const clean = stripEndPunctuation(raw);

  const isoMatch = clean.match(/^(.*?)\s+(?:on|by|for)\s+(\d{4}-\d{2}-\d{2})$/i);
  if (isoMatch && isoMatch[1].trim()) {
    return { title: capitalizeFirst(stripQuotes(isoMatch[1])), dueDate: isoMatch[2], dueLabel: isoMatch[2] };
  }

  const tomorrowMatch = clean.match(/^(.*?)\s+(?:by\s+|on\s+|for\s+)?(?:tomorrow|kesho)$/i);
  if (tomorrowMatch && tomorrowMatch[1].trim()) {
    return {
      title: capitalizeFirst(stripQuotes(tomorrowMatch[1])),
      dueDate: formatLocalDateKey(1),
      dueLabel: "tomorrow",
    };
  }

  const todayMatch = clean.match(/^(.*?)\s+(?:by\s+|on\s+|for\s+)?(?:today|leo)$/i);
  if (todayMatch && todayMatch[1].trim()) {
    return {
      title: capitalizeFirst(stripQuotes(todayMatch[1])),
      dueDate: formatLocalDateKey(0),
      dueLabel: "today",
    };
  }

  return { title: capitalizeFirst(stripQuotes(clean)), dueDate: null, dueLabel: "" };
}

function parseClockTime(raw: string): { hours: number; minutes: number } | null {
  const m = raw.trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i);
  if (!m) return null;
  let hours = Number(m[1]);
  const minutes = m[2] ? Number(m[2]) : 0;
  const ampm = m[3]?.toLowerCase();
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || minutes < 0 || minutes > 59) return null;
  if (ampm === "pm" && hours < 12) hours += 12;
  if (ampm === "am" && hours === 12) hours = 0;
  if (hours < 0 || hours > 23) return null;
  return { hours, minutes };
}

function parseReminderText(rawBody: string): { message: string; triggerAt: number; whenLabel: string } {
  let text = stripEndPunctuation(rawBody);
  const now = new Date();

  // "in 30 minutes to call mum" / "in 2 hours call mum"
  const leadRel = text.match(/^in\s+(\d+)\s*(min(?:ute)?s?|hr?s?|hours?|days?)\s+(?:to\s+)?(.+)$/i);
  if (leadRel && leadRel[3].trim()) {
    const qty = Number(leadRel[1]);
    const unit = leadRel[2].toLowerCase();
    const mult = unit.startsWith("d") ? 86_400_000 : unit.startsWith("h") ? 3_600_000 : 60_000;
    const triggerAt = now.getTime() + qty * mult;
    return {
      message: stripQuotes(leadRel[3]),
      triggerAt,
      whenLabel: new Date(triggerAt).toLocaleString(),
    };
  }

  // "call mum in 30 minutes"
  const trailRel = text.match(/^(.+?)\s+in\s+(\d+)\s*(min(?:ute)?s?|hr?s?|hours?|days?)$/i);
  if (trailRel && trailRel[1].trim()) {
    const qty = Number(trailRel[2]);
    const unit = trailRel[3].toLowerCase();
    const mult = unit.startsWith("d") ? 86_400_000 : unit.startsWith("h") ? 3_600_000 : 60_000;
    const triggerAt = now.getTime() + qty * mult;
    return {
      message: stripQuotes(trailRel[1]),
      triggerAt,
      whenLabel: new Date(triggerAt).toLocaleString(),
    };
  }

  // "call mum tomorrow at 9am" / "call mum leo saa 14:30"
  const dayTime = text.match(
    /^(.+?)\s+(tomorrow|today|kesho|leo)\s+(?:at|saa)\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)$/i
  );
  if (dayTime && dayTime[1].trim()) {
    const clock = parseClockTime(dayTime[3]);
    if (clock) {
      const target = new Date(now);
      const dayWord = dayTime[2].toLowerCase();
      if (dayWord === "tomorrow" || dayWord === "kesho") target.setDate(target.getDate() + 1);
      target.setHours(clock.hours, clock.minutes, 0, 0);
      return {
        message: stripQuotes(dayTime[1]),
        triggerAt: target.getTime(),
        whenLabel: target.toLocaleString(),
      };
    }
  }

  // "call mum at 3:30pm" / "call mum saa 10"
  const atTime = text.match(/^(.+?)\s+(?:at|saa)\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)$/i);
  if (atTime && atTime[1].trim()) {
    const clock = parseClockTime(atTime[2]);
    if (clock) {
      const target = new Date(now);
      target.setHours(clock.hours, clock.minutes, 0, 0);
      if (target.getTime() <= now.getTime()) {
        target.setDate(target.getDate() + 1);
      }
      return {
        message: stripQuotes(atTime[1]),
        triggerAt: target.getTime(),
        whenLabel: target.toLocaleString(),
      };
    }
  }

  // "call mum tomorrow" / "call mum kesho" / "call mum today"
  const dayOnly = text.match(/^(.+?)\s+(tomorrow|today|kesho|leo)$/i);
  if (dayOnly && dayOnly[1].trim()) {
    const target = new Date(now);
    const dayWord = dayOnly[2].toLowerCase();
    if (dayWord === "tomorrow" || dayWord === "kesho") {
      target.setDate(target.getDate() + 1);
      target.setHours(9, 0, 0, 0);
    } else {
      target.setTime(now.getTime() + 3_600_000);
    }
    return {
      message: stripQuotes(dayOnly[1]),
      triggerAt: target.getTime(),
      whenLabel: target.toLocaleString(),
    };
  }

  // Default: 1 hour from now.
  text = text.replace(/^to\s+/i, "").trim();
  const fallbackAt = now.getTime() + 3_600_000;
  return {
    message: stripQuotes(text),
    triggerAt: fallbackAt,
    whenLabel: new Date(fallbackAt).toLocaleString(),
  };
}

function makeActionResult(cleanText: string, action: AgentAction): AgentTurnResult {
  return {
    cleanText,
    uiSummaries: [],
    actions: [action],
    clarify: null,
  };
}

function makeTextResult(cleanText: string): AgentTurnResult {
  return {
    cleanText,
    uiSummaries: [],
    actions: [],
    clarify: null,
  };
}

// Verified routes from src/App.tsx and src/shortcuts.ts (HOME_TABS).
const SCREEN_ROUTE_ALIASES: Array<{ re: RegExp; route: string; label: string }> = [
  { re: /^(?:home|overview|main)$/i, route: "/home?tab=Home", label: "Home" },
  { re: /^(?:task\s*flow|task\s*lists?|tasks?|todo|to-?do|kazi)$/i, route: "/home?tab=TaskFlow", label: "TaskFlow" },
  { re: /^(?:notes?|madokezo|dokezo)$/i, route: "/home?tab=Notes", label: "Notes" },
  { re: /^(?:thoughts?|thought\s*train|train\s*of\s*thought|mawazo)$/i, route: "/home?tab=Thoughts", label: "Thoughts" },
  { re: /^(?:lists?|checklists?|orodha)$/i, route: "/home?tab=Lists", label: "Lists" },
  { re: /^(?:links?|bookmarks?|viungo)$/i, route: "/home?tab=Links", label: "Links" },
  { re: /^(?:reminders?|vikumbusho|ukumbusho)$/i, route: "/home?tab=TaskFlow&view=reminders", label: "Reminders" },
  { re: /^(?:clipboard|clips?)$/i, route: "/home?tab=Clipboard", label: "Clipboard" },
  { re: /^(?:media|files?|picha)$/i, route: "/home?tab=Media", label: "Media" },
  { re: /^(?:vocabulary|vocab|dictionary|kamusi|msamiati)$/i, route: "/home?tab=Vocabulary", label: "Vocabulary" },
  { re: /^(?:wheel\s*typer|wheel)$/i, route: "/home?tab=Wheel%20Typer", label: "Wheel Typer" },
  { re: /^(?:daily\s*insights?|insights?)$/i, route: "/home?tab=Daily%20insights", label: "Daily insights" },
  { re: /^(?:track\s*record|progress)$/i, route: "/home?tab=Track%20record", label: "Track record" },
  { re: /^(?:people|community|watu)$/i, route: "/home?tab=People", label: "People" },
  { re: /^(?:downloads?|offline\s*downloads?|pakua)$/i, route: "/downloads", label: "Downloads" },
  { re: /^(?:settings?|preferences?|mipangilio)$/i, route: "/settings", label: "Settings" },
  { re: /^(?:profile|account|wasifu)$/i, route: "/profile", label: "Profile" },
  { re: /^(?:customize\s*orb|orb\s*customize)$/i, route: "/customize", label: "Customize Orb" },
];

// Casual chat phrases that must NEVER trigger tools or wait for the model.
const GREETING_RE =
  /^(?:hi+|hello+|hey+|hiya|yo|sup|good\s+(?:morning|afternoon|evening|night)|habari(?:\s+yako|\s+gani)?|hujambo|hamjambo|mambo(?:\s+vipi)?|salama|sasa|vipi|niaje|shikamoo)[.!?\s]*$/i;
const THANKS_RE =
  /^(?:thanks?|thank\s+you(?:\s+so\s+much|\s+very\s+much)?|ty|thx|cheers|asante(?:\s+sana)?|shukrani)[.!?\s]*$/i;
const BYE_RE = /^(?:bye+|goodbye|see\s+(?:ya|you)|later|goodnight|kwaheri(?:\s+baadaye)?|tutaonana)[.!?\s]*$/i;
const ACK_RE = /^(?:ok(?:ay)?|cool|nice|great|awesome|got\s+it|sawa|poa|nzuri|vizuri)[.!?\s]*$/i;
const HOW_ARE_YOU_RE = /^(?:how\s+are\s+you(?:\s+doing)?|how'?s\s+it\s+going|uko\s+je|unaendeleaje)\??$/i;
const WHO_RE = /^(?:who\s+are\s+you|what\s+are\s+you|what\s+can\s+you\s+do|help|wewe\s+ni\s+nani|unaweza\s+kufanya\s+nini)\??$/i;

// Action-oriented words that signal a user might want a Panga tool call.
const COMMAND_SIGNAL_RE =
  /\b(add|create|new|make|save|set|remind|reminder|task|todo|note|list|link|bookmark|url|http|search|find|look\s+for|where|open|go\s+to|switch|show|move|delete|remove|reorder|first|put|write|define|meaning|ongeza|weka|andika|hifadhi|kumbush|tafuta|fungua|nenda|futa|hamisha)\b/i;

/**
 * True when a message looks like casual conversation rather than a command.
 * Used so the local model runs in chat-only mode (no tool schemas) and won't
 * emit spurious tool calls on friendly questions.
 */
export function isConversationalPrompt(text: string): boolean {
  const clean = text.trim();
  if (!clean) return true;
  if (
    GREETING_RE.test(clean) ||
    THANKS_RE.test(clean) ||
    BYE_RE.test(clean) ||
    ACK_RE.test(clean) ||
    HOW_ARE_YOU_RE.test(clean) ||
    WHO_RE.test(clean)
  ) {
    return true;
  }
  return !COMMAND_SIGNAL_RE.test(clean);
}

/**
 * Stage 2 deterministic rule layer covering:
 * - Casual greetings / thanks / small-talk (zero tool calls)
 * - Open a screen (English + Kiswahili)
 * - Search offline across workspaces
 * - Add task / add note / set reminder / add to list / save link (always approval card)
 */
export async function tryCommonCommand(
  userText: string,
  navigate: (to: string) => void
): Promise<AgentTurnResult | null> {
  const clean = userText.trim();
  if (!clean) return null;

  // 1. Separate chatting from commands (never call the model or emit a tool call).
  if (GREETING_RE.test(clean)) {
    const isSw = /\b(habari|hujambo|hamjambo|mambo|salama|sasa|vipi|niaje|shikamoo)\b/i.test(clean);
    return makeTextResult(
      isSw
        ? "Habari! Naweza kukusaidia kuongeza kazi, dokezo, ukumbusho, kiungo, kutafuta, au kufungua skrini."
        : "Hello! I can add tasks, notes, reminders, list items, or links, search your workspace, or open a screen."
    );
  }
  if (HOW_ARE_YOU_RE.test(clean)) {
    const isSw = /\b(uko\s+je|unaendeleaje)\b/i.test(clean);
    return makeTextResult(
      isSw
        ? "Niko tayari kukusaidia! Ungependa nifanye nini?"
        : "Doing great and ready to help! What would you like to do?"
    );
  }
  if (THANKS_RE.test(clean)) {
    const isSw = /\b(asante|shukrani)\b/i.test(clean);
    return makeTextResult(isSw ? "Karibu! Niambie ukihitaji kitu kingine." : "You're welcome! Let me know if you need anything else.");
  }
  if (BYE_RE.test(clean)) {
    const isSw = /\b(kwaheri|tutaonana)\b/i.test(clean);
    return makeTextResult(isSw ? "Kwaheri! Tutaonana baadaye." : "Goodbye! Come back anytime.");
  }
  if (ACK_RE.test(clean)) {
    const isSw = /\b(sawa|poa|nzuri|vizuri)\b/i.test(clean);
    return makeTextResult(isSw ? "Sawa! Niko hapa ukihitaji msaada." : "Got it! I'm here whenever you need anything.");
  }
  if (WHO_RE.test(clean)) {
    return makeTextResult(
      'I\'m Panga\'s assistant. Try phrases like "add task Call mum tomorrow", "add note Meeting: review plan", "remind me to take medicine at 8pm", "add milk to groceries list", "save link https://example.com", "find budget", or "open Notes".'
    );
  }

  // 2. Open a screen (English + Kiswahili).
  const openMatch = clean.match(
    /^(?:open|go\s+to|switch\s+to|show(?:\s+me)?|take\s+me\s+to|fungua|nenda(?:\s+kwenye)?)\s+(?:the\s+|my\s+)?(.+?)(?:\s+tab|\s+page|\s+screen)?[.!?]*$/i
  );
  if (openMatch?.[1]) {
    const target = openMatch[1].trim();
    const matched = SCREEN_ROUTE_ALIASES.find((a) => a.re.test(target));
    if (matched) {
      navigate(matched.route);
      return {
        cleanText: `Opened ${matched.label}.`,
        uiSummaries: [`Opened ${matched.label}`],
        actions: [],
        clarify: null,
      };
    }
  }

  // 3. Offline search (English + Kiswahili).
  const searchMatch = clean.match(
    /^(?:search(?:\s+for)?|find|look\s+for|where(?:'s|\s+is|\s+are)|tafuta)\s+(.+?)[.!?]*$/i
  );
  if (searchMatch?.[1]) {
    const query = stripQuotes(searchMatch[1]).trim();
    if (query) {
      return await runFindCommand(query);
    }
  }

  const workspaceId = getActiveWorkspaceId() || "main";

  // 4. Save link (check before generic "add"/"save" note rules).
  const linkMatch = clean.match(
    /^(?:save|add|bookmark|hifadhi|ongeza)(?:\s+(?:this\s+|a\s+)?(?:link|bookmark|url|kiungo))?\s+(https?:\/\/\S+)(?:\s+(?:as|titled|called|name)\s+(.+))?[.!?]*$/i
  );
  if (linkMatch?.[1]) {
    const url = linkMatch[1].replace(/[.,;!]+$/, "");
    const title = linkMatch[2] ? stripQuotes(stripEndPunctuation(linkMatch[2])) : "";
    const label = title || url;
    return makeActionResult(`Ready to save link "${label}".`, {
      type: "create_link",
      description: `Save link "${label}"`,
      data: { url, ...(title ? { title } : {}), workspaceId },
    });
  }

  // 5. Add item to a list (check before generic "add task" / "add note").
  const listMatch =
    clean.match(
      /^(?:add|put|ongeza|weka)\s+(.+?)\s+(?:to|on|onto|kwenye)\s+(?:my\s+|the\s+)?(?:list\s+|orodha\s+(?:ya\s+)?)?(.+?)(?:\s+list)?[.!?]*$/i
    );
  if (listMatch?.[1] && listMatch[2]) {
    const rawListName = listMatch[2].trim();
    const hadListWord =
      /\blist\b/i.test(clean) || /\borodha\b/i.test(clean);
    // Avoid hijacking "add task X to Y" or "add note X to Y".
    const itemRaw = listMatch[1].trim();
    if (
      hadListWord &&
      !/^(?:a\s+)?(?:task|note|reminder|link)\b/i.test(itemRaw) &&
      rawListName.length >= 2
    ) {
      const text = stripQuotes(itemRaw);
      const listName = stripQuotes(rawListName.replace(/\s+list$/i, "").replace(/^(?:list|orodha\s+ya)\s+/i, ""));
      if (text && listName) {
        return makeActionResult(`Ready to add "${text}" to "${listName}".`, {
          type: "add_list_item",
          description: `Add "${text}" to ${listName}`,
          data: { text, listName, workspaceId },
        });
      }
    }
  }

  // 6. Set reminder (English + Kiswahili).
  const remMatch = clean.match(
    /^(?:remind\s+me(?:\s+to)?|set\s+(?:a\s+)?reminder(?:\s+to|\s+for)?|add\s+(?:a\s+)?reminder(?:\s+to|\s+for)?|reminder\s*:|nikumbushe(?:\s+kuwa)?|weka\s+ukumbusho(?:\s+wa)?)\s+(.+)$/i
  );
  if (remMatch?.[1]) {
    const parsed = parseReminderText(remMatch[1]);
    if (parsed.message) {
      return makeActionResult(`Ready to set reminder "${parsed.message}" (${parsed.whenLabel}).`, {
        type: "create_reminder",
        description: `Remind: "${parsed.message}" (${parsed.whenLabel})`,
        data: {
          message: parsed.message,
          triggerAt: parsed.triggerAt,
          workspaceId,
        },
      });
    }
  }

  // 7. Add note (English + Kiswahili).
  const noteMatch = clean.match(
    /^(?:(?:add|create|make|save|new)\s+(?:a\s+)?note(?:\s*:|\s+about|\s+saying|\s+titled)?|note\s*:|write\s+down|jot\s+down|(?:ongeza|andika|weka)\s+dokezo(?:\s*:)?)\s+(.+)$/i
  );
  if (noteMatch?.[1]) {
    const raw = stripEndPunctuation(noteMatch[1]);
    if (raw) {
      const colonIdx = raw.indexOf(":");
      let title = "";
      let body = raw;
      if (colonIdx > 0 && colonIdx <= 80) {
        const candidateTitle = stripQuotes(raw.slice(0, colonIdx));
        const candidateBody = raw.slice(colonIdx + 1).trim();
        if (candidateTitle && candidateBody) {
          title = candidateTitle;
          body = candidateBody;
        }
      }
      if (!title) {
        title = stripQuotes(raw.split(/\r?\n/)[0].trim().slice(0, 60)) || "Untitled note";
      }
      return makeActionResult(`Ready to create note "${title}".`, {
        type: "create_note",
        description: `Create note "${title}"`,
        data: { title, body, workspaceId },
      });
    }
  }

  // 8. Add task (English + Kiswahili).
  const taskMatch = clean.match(
    /^(?:(?:add|create|make|new)\s+(?:a\s+)?task(?:\s+to|\s*:)?|to-?do\s*:|i\s+need\s+to|(?:ongeza|weka|tengeneza)\s+kazi(?:\s+ya|\s*:)?)\s+(.+)$/i
  );
  if (taskMatch?.[1]) {
    const { title, dueDate, dueLabel } = parseDueDateSuffix(taskMatch[1]);
    if (title) {
      const description = dueLabel ? `Create task "${title}" (${dueLabel})` : `Create task "${title}"`;
      return makeActionResult(`Ready to add task "${title}"${dueLabel ? ` for ${dueLabel}` : ""}.`, {
        type: "create_task",
        description,
        data: {
          title,
          ...(dueDate ? { dueDate } : {}),
          workspaceId,
        },
      });
    }
  }

  return null;
}
