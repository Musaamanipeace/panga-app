import { descriptorForHomeTabRoute, useRouteReference } from "../../data/routeLinkExtractor";
import { SectionShell } from "../skeleton";
import ThoughtTrain from "../ThoughtTrain";

export default function HomeThoughtsTab() {
  useRouteReference("page:thoughts", descriptorForHomeTabRoute("Thoughts"), 1);

  return (
    <SectionShell sectionName="Thoughts" pageTitle="Thoughts">
      <ThoughtTrain open variant="tab" onClose={() => {}} />
    </SectionShell>
  );
}
