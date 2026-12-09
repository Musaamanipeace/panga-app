import type { ReactNode } from "react";
import { BottomPanel } from "./AddFabAndPanel";

export interface AddChoice {
  id: string;
  label: string;
  icon?: ReactNode;
  onChoose: () => void;
}

/** Small bottom sheet opened by the + button: pick what to add (folder, note, link, ...). */
export default function AddChoicePanel({
  open,
  title = "Add",
  choices,
  onClose,
}: {
  open: boolean;
  title?: string;
  choices: AddChoice[];
  onClose: () => void;
}) {
  return (
    <BottomPanel open={open} title={title} ariaLabel={title} onClose={onClose}>
      <div className="sk-cards-stack">
        {choices.map((c) => (
          <button
            key={c.id}
            type="button"
            className="btn-secondary clickable sk-add-choice-btn"
            onClick={() => {
              onClose();
              c.onChoose();
            }}
          >
            {c.icon}
            <span>{c.label}</span>
          </button>
        ))}
        <button type="button" className="btn-secondary clickable" onClick={onClose}>
          Cancel
        </button>
      </div>
    </BottomPanel>
  );
}
