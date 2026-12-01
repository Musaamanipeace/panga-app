import type { ReactNode } from "react";

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = /(`[^`]+`|\*\*[^*]+\*\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith("`") && token.endsWith("`") && token.length >= 2) {
      nodes.push(
        <code key={`${keyPrefix}-c-${idx++}`} className="assistant-inline-code">
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith("**") && token.endsWith("**") && token.length >= 4) {
      nodes.push(
        <strong key={`${keyPrefix}-b-${idx++}`}>
          {token.slice(2, -2)}
        </strong>
      );
    } else {
      nodes.push(token);
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function renderLinesBlock(block: string, blockIdx: number): ReactNode {
  const lines = block.split("\n");
  const isUnordered = lines.every((l) => /^\s*[-*]\s+/.test(l));
  if (isUnordered) {
    return (
      <ul key={`ul-${blockIdx}`} className="assistant-rich-list">
        {lines.map((line, i) => (
          <li key={`li-${blockIdx}-${i}`}>
            {renderInline(line.replace(/^\s*[-*]\s+/, ""), `ul-${blockIdx}-${i}`)}
          </li>
        ))}
      </ul>
    );
  }

  const isOrdered = lines.every((l) => /^\s*\d+[.)]\s+/.test(l));
  if (isOrdered) {
    return (
      <ol key={`ol-${blockIdx}`} className="assistant-rich-list">
        {lines.map((line, i) => (
          <li key={`oli-${blockIdx}-${i}`}>
            {renderInline(line.replace(/^\s*\d+[.)]\s+/, ""), `ol-${blockIdx}-${i}`)}
          </li>
        ))}
      </ol>
    );
  }

  return (
    <p key={`p-${blockIdx}`} className="assistant-rich-p">
      {lines.map((line, i) => (
        <span key={`ln-${blockIdx}-${i}`}>
          {i > 0 && <br />}
          {renderInline(line, `p-${blockIdx}-${i}`)}
        </span>
      ))}
    </p>
  );
}

/**
 * Safe lightweight formatter producing React elements (paragraphs, lists, bold, inline & fenced code).
 * Zero HTML injection / zero extra dependencies.
 */
export function formatAssistantText(raw: string): ReactNode {
  const text = raw.replace(/\r\n?/g, "\n").trim();
  if (!text) return null;

  const segments: Array<{ kind: "text" | "code"; content: string; lang?: string }> = [];
  const fencePattern = /```([^\n`]*)\n([\s\S]*?)```/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = fencePattern.exec(text)) !== null) {
    if (match.index > lastIdx) {
      segments.push({ kind: "text", content: text.slice(lastIdx, match.index) });
    }
    segments.push({ kind: "code", lang: match[1].trim(), content: match[2].replace(/\n$/, "") });
    lastIdx = fencePattern.lastIndex;
  }
  if (lastIdx < text.length) {
    segments.push({ kind: "text", content: text.slice(lastIdx) });
  }

  let keyCounter = 0;
  return (
    <div className="assistant-rich-text">
      {segments.map((seg) => {
        if (seg.kind === "code") {
          return (
            <pre key={`pre-${keyCounter++}`} className="assistant-code-block" data-lang={seg.lang || undefined}>
              <code>{seg.content}</code>
            </pre>
          );
        }
        const blocks = seg.content
          .split(/\n{2,}/)
          .map((b) => b.trim())
          .filter(Boolean);
        return blocks.map((block) => renderLinesBlock(block, keyCounter++));
      })}
    </div>
  );
}
