import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import {
  FoundationServerSessionError,
  readFoundationServerSession,
} from "@/lib/foundation/server-session";
import { readFoundationPackageOptions } from "@/lib/foundation/billing-runtime";
import { createLogger } from "@/lib/utils/logger";
import { logDegradedRead } from "@/lib/utils/request-failure";
import { SpreadsheetUpload } from "./spreadsheet-upload";

export const metadata = { title: "Upload from a spreadsheet", robots: { index: false } };
export const dynamic = "force-dynamic";

const log = createLogger("SpreadsheetUploadPage");

/** Whether the member posts in a running Multi-listing package (their own or
 * as part of a team); null when that cannot be read now. */
async function inPackage(): Promise<boolean | null> {
  try {
    const options = await readFoundationPackageOptions((await readFoundationServerSession()).api);
    return options.package !== null || options.member_of.length > 0;
  } catch (error) {
    if (error instanceof FoundationServerSessionError && error.status === 401)
      redirect("/login?returnUrl=%2Fdashboard%2Fslots%2Fupload");
    logDegradedRead(log, "Package options unavailable", error);
    return null;
  }
}

/**
 * Spreadsheet upload (plan B4, part 4): Mzansi Market drafts from a filled-in
 * template, then photos by file name, then Send for review. Reached from the
 * package card on My slots.
 */
export default async function SpreadsheetUploadPage() {
  const allowed = await inPackage();
  return (
    <div className="min-w-0 space-y-6">
      <PageHeader
        title="Upload from a spreadsheet"
        description="Make many Mzansi Market drafts at once, add their photos, then send them for review."
        breadcrumbs={[
          { label: "Dashboard", href: "/dashboard" },
          { label: "My slots", href: "/dashboard/slots" },
          { label: "Upload" },
        ]}
      />
      {allowed ? (
        <SpreadsheetUpload />
      ) : (
        <p
          role="status"
          className="rounded-2xl border border-border bg-card p-5 text-sm text-muted-foreground"
        >
          {allowed === null
            ? "This page cannot be shown right now. Please try again in a few minutes."
            : "Spreadsheet upload is for accounts with a running Multi-listing package."}{" "}
          <Link href="/dashboard/slots" className="font-medium text-link underline">
            Back to My slots
          </Link>
        </p>
      )}
    </div>
  );
}
