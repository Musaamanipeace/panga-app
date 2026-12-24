import { descriptorForHomeTabRoute, useRouteReference } from "../../data/routeLinkExtractor";
import { SectionShell } from "../skeleton";
import ThoughtTrain from "../ThoughtTrain";

interface Props {
  initialThoughtId?: string | null;
}

export default function HomeThoughtsTab({ initialThoughtId = null }: Props) {
  useRouteReference("page:thoughts", descriptorForHomeTabRoute("Thoughts"), 1);

  return (
    <SectionShell sectionName="Thoughts" pageTitle="Thoughts">
      <ThoughtTrain open variant="tab" initialThoughtId={initialThoughtId} onClose={() => {}} />
    </SectionShell>
  );
}
