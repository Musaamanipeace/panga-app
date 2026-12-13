import { descriptorForHomeTabRoute, useRouteReference } from "../../data/routeLinkExtractor";
import { isTouchOnly } from "../../wheel/device";
import { openWheelWindow } from "../../wheel/openWindow";
import WheelTyperPanel from "../apps/WheelTyperPanel";
import { SectionShell, type SkeletonMenuItem } from "../skeleton";
import { showToast } from "../ui";

export default function HomeWheelTyperTab() {
  useRouteReference("page:wheel-typer", descriptorForHomeTabRoute("Wheel Typer"), 1);

  const pageActions: SkeletonMenuItem[] = [
    ...(!isTouchOnly()
      ? [
          {
            id: "open-wheel-window",
            label: "Open in own window",
            onSelect: () => {
              if (!openWheelWindow()) {
                showToast("Allow pop-ups to open the window.", "error");
              }
            },
          },
        ]
      : []),
    { id: "cancel", label: "Cancel", onSelect: () => {} },
  ];

  return (
    <SectionShell
      sectionName="Wheel Typer"
      showWorkspaceSwitcher={false}
      pageTitle="Wheel Typer"
      pageActions={pageActions}
      pencilAriaLabel="Wheel Typer actions"
    >
      <WheelTyperPanel slot="tab" />
    </SectionShell>
  );
}
