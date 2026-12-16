import Link from "next/link";
import { PackageX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatePanel, StatePanelPage } from "@/components/shared/state-panel";
import { NotFoundTitle } from "@/components/shared/not-found-title";

/** A missing Tourism & Events post (404), inside the section's own layout. */
export default function TourismEventNotFound() {
  return (
    <StatePanelPage withinLayoutMain>
      <NotFoundTitle />
      <StatePanel
        icon={<PackageX />}
        title="This post isn't available"
        description="It may have ended or been removed."
        actions={
          <Button asChild variant="trust-verified">
            <Link href="/tourism-events">Browse Tourism &amp; Events</Link>
          </Button>
        }
        showNextSteps
      />
    </StatePanelPage>
  );
}
