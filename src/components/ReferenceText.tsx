import { Fragment } from "react";
import {
  extractReferenceSegments,
  type ReferenceIndex,
  type ReferenceRouteTarget,
} from "../data/referenceRoutes";

interface Props {
  text: string;
  index: ReferenceIndex | null | undefined;
  activeWorkspaceId?: string;
  onOpenReference: (target: ReferenceRouteTarget) => void | Promise<void>;
}

/** Renders plain text with inline clickable deep-link buttons for recognized Panga items and tabs. */
export default function ReferenceText({
  text,
  index,
  activeWorkspaceId,
  onOpenReference,
}: Props) {
  const segments = extractReferenceSegments(text, index, activeWorkspaceId);
  return (
    <>
      {segments.map((seg, i) =>
        seg.kind === "text" ? (
          <Fragment key={i}>{seg.text}</Fragment>
        ) : (
          <button
            key={i}
            type="button"
            className="ref-inline-link clickable"
            title={
              seg.target.workspaceName
                ? `Open in ${seg.target.workspaceName}`
                : `Open ${seg.target.targetTab ?? "item"}`
            }
            onClick={(e) => {
              e.stopPropagation();
              void onOpenReference(seg.target);
            }}
          >
            {seg.label}
          </button>
        )
      )}
    </>
  );
}
