import { descriptorForHomeTabRoute, useRouteReference } from "../../data/routeLinkExtractor";
import { SectionShell } from "../skeleton";
import ChatSheet from "../assistant/ChatSheet";

export default function HomeAssistantTab() {
  useRouteReference("page:assistant", descriptorForHomeTabRoute("Assistant"), 1);

  return (
    <SectionShell sectionName="Assistant" pageTitle="Assistant">
      <ChatSheet open variant="tab" onOpenChange={() => {}} />
    </SectionShell>
  );
}
